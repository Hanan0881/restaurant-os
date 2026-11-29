-- Cashiers can use the POS to create and send paid orders. Their Orders page
-- continues to allow payment updates only; kitchen status remains restricted.

CREATE POLICY menu_items_cashier_read
  ON public.menu_items FOR SELECT TO authenticated
  USING ((SELECT public.current_staff_role()) = 'cashier');

CREATE POLICY tables_cashier_read
  ON public.restaurant_tables FOR SELECT TO authenticated
  USING ((SELECT public.current_staff_role()) = 'cashier');
CREATE POLICY tables_cashier_update
  ON public.restaurant_tables FOR UPDATE TO authenticated
  USING ((SELECT public.current_staff_role()) = 'cashier')
  WITH CHECK ((SELECT public.current_staff_role()) = 'cashier');

DROP POLICY IF EXISTS orders_cashier_create_pos ON public.orders;
CREATE POLICY orders_cashier_create_pos ON public.orders
  FOR INSERT TO authenticated
  WITH CHECK (
    (SELECT public.current_staff_role()) = 'cashier'
    AND created_by = (SELECT auth.uid())
    AND order_type IN ('Dine In', 'Takeaway', 'Delivery')
    AND status = 'Preparing'
    AND payment_status = 'Paid'
    AND payment_method IN ('Cash', 'Card')
    AND customer_id IS NULL
    AND ((order_type = 'Dine In' AND restaurant_table_id IS NOT NULL)
      OR (order_type <> 'Dine In' AND restaurant_table_id IS NULL))
  );

DROP POLICY IF EXISTS orders_cashier_delete_own_pos ON public.orders;
CREATE POLICY orders_cashier_delete_own_pos ON public.orders
  FOR DELETE TO authenticated
  USING ((SELECT public.current_staff_role()) = 'cashier'
    AND created_by = (SELECT auth.uid())
    AND status = 'Preparing'
    AND payment_status = 'Paid');

CREATE POLICY order_items_cashier_insert_pos ON public.order_items
  FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.current_staff_role()) = 'cashier' AND EXISTS (
    SELECT 1 FROM public.orders AS restaurant_order
    WHERE restaurant_order.id = order_id
      AND restaurant_order.created_by = (SELECT auth.uid())
      AND restaurant_order.status = 'Preparing'
      AND restaurant_order.payment_status = 'Paid'
  ));
CREATE POLICY order_items_cashier_delete_own_pos ON public.order_items
  FOR DELETE TO authenticated
  USING ((SELECT public.current_staff_role()) = 'cashier' AND EXISTS (
    SELECT 1 FROM public.orders AS restaurant_order
    WHERE restaurant_order.id = order_id
      AND restaurant_order.created_by = (SELECT auth.uid())
      AND restaurant_order.status = 'Preparing'
      AND restaurant_order.payment_status = 'Paid'
  ));

CREATE OR REPLACE FUNCTION public.enforce_staff_order_permissions()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE v_role text := public.current_staff_role();
BEGIN
  IF v_role IS NULL THEN
    IF auth.role() IN ('anon', 'service_role') AND TG_OP = 'INSERT'
       AND NEW.order_type = 'Dine In' AND NEW.status = 'Pending'
       AND NEW.payment_status = 'Unpaid' AND NEW.payment_method IS NULL
       AND NEW.customer_id IS NULL AND NEW.restaurant_table_id IS NOT NULL
       AND NEW.created_by IS NULL THEN RETURN NEW; END IF;
    IF auth.role() = 'service_role' AND TG_OP = 'UPDATE'
       AND OLD.order_type = 'Dine In' AND OLD.status = 'Pending'
       AND OLD.payment_status = 'Unpaid' AND OLD.created_by IS NULL
       AND NEW.status = 'Cancelled'
       AND (to_jsonb(NEW) - ARRAY['status', 'updated_at']) IS NOT DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'updated_at']) THEN RETURN NEW; END IF;
    RAISE EXCEPTION 'This login has no restaurant role.';
  END IF;

  IF v_role = 'admin' THEN
    IF TG_OP = 'INSERT' AND NEW.created_by IS NULL THEN NEW.created_by := auth.uid(); END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' AND v_role = 'cashier' THEN
    IF NEW.order_type NOT IN ('Dine In', 'Takeaway', 'Delivery')
       OR NEW.status <> 'Preparing' OR NEW.payment_status <> 'Paid'
       OR NEW.payment_method NOT IN ('Cash', 'Card') OR NEW.customer_id IS NOT NULL
       OR (NEW.order_type = 'Dine In' AND NEW.restaurant_table_id IS NULL)
       OR (NEW.order_type <> 'Dine In' AND NEW.restaurant_table_id IS NOT NULL)
       OR (NEW.created_by IS NOT NULL AND NEW.created_by IS DISTINCT FROM auth.uid()) THEN
      RAISE EXCEPTION 'Cashiers can create only paid POS orders.';
    END IF;
    NEW.created_by := auth.uid();
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' AND v_role = 'cashier' THEN
    IF OLD.created_by = auth.uid() AND OLD.status = 'Preparing' AND OLD.payment_status = 'Paid' THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'Cashiers can delete only their own new POS order if its items could not be saved.';
  END IF;
  IF TG_OP = 'INSERT' AND v_role = 'waiter' THEN
    IF NEW.created_by IS DISTINCT FROM auth.uid() OR NEW.order_type <> 'Dine In'
       OR NEW.status <> 'Pending' OR NEW.payment_status <> 'Unpaid'
       OR NEW.payment_method IS NOT NULL OR NEW.customer_id IS NOT NULL
       OR NEW.restaurant_table_id IS NULL THEN RAISE EXCEPTION 'Waiters can create only unpaid dine-in POS orders for an available table.'; END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND v_role = 'waiter' THEN
    IF OLD.order_type = 'Dine In' AND OLD.status = 'Pending'
       AND (OLD.created_by IS NULL OR OLD.created_by = auth.uid())
       AND NEW.status = 'Preparing'
       AND (to_jsonb(NEW) - ARRAY['status', 'updated_at']) IS NOT DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'updated_at']) THEN RETURN NEW; END IF;
    RAISE EXCEPTION 'Waiters can only send their own POS order or a new QR order to the kitchen.';
  END IF;
  IF TG_OP = 'UPDATE' AND v_role = 'cashier' THEN
    IF NEW.payment_status IN ('Paid', 'Unpaid')
       AND (to_jsonb(NEW) - ARRAY['payment_status', 'updated_at']) IS NOT DISTINCT FROM (to_jsonb(OLD) - ARRAY['payment_status', 'updated_at']) THEN RETURN NEW; END IF;
    RAISE EXCEPTION 'Cashiers can only change payment status to Paid or Unpaid.';
  END IF;
  IF TG_OP = 'UPDATE' AND v_role = 'kitchen' THEN
    IF (to_jsonb(NEW) - ARRAY['status', 'updated_at']) IS NOT DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'updated_at'])
       AND NEW.status IN ('Preparing', 'Ready', 'Completed') THEN RETURN NEW; END IF;
    IF OLD.status = 'Preparing' AND NEW.status = 'Preparing'
       AND (to_jsonb(NEW) - ARRAY['estimated_minutes', 'ready_at', 'updated_at']) IS NOT DISTINCT FROM (to_jsonb(OLD) - ARRAY['estimated_minutes', 'ready_at', 'updated_at']) THEN RETURN NEW; END IF;
    RAISE EXCEPTION 'Kitchen staff can update order status or set a prep timer for an order being prepared.';
  END IF;
  RAISE EXCEPTION 'This staff role is not allowed to perform that order action.';
END;
$$;

CREATE OR REPLACE FUNCTION public.enforce_waiter_order_item_prices()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_role text := public.current_staff_role();
  v_order public.orders;
  v_menu public.menu_items;
  v_variant text;
  v_expected_name text;
  v_expected_price numeric;
BEGIN
  IF v_role = 'admin' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF v_role IS NULL AND auth.role() IN ('anon', 'service_role') AND TG_OP = 'INSERT' THEN
    SELECT * INTO v_order FROM public.orders WHERE id = NEW.order_id;
    SELECT * INTO v_menu FROM public.menu_items WHERE id = NEW.menu_item_id;
    IF v_order.status = 'Pending' AND v_order.payment_status = 'Unpaid'
       AND v_order.restaurant_table_id IS NOT NULL AND v_menu.is_available THEN RETURN NEW; END IF;
    RAISE EXCEPTION 'Invalid guest order item.';
  END IF;

  IF v_role = 'cashier' AND TG_OP = 'DELETE' THEN
    SELECT * INTO v_order FROM public.orders WHERE id = OLD.order_id;
    IF v_order.created_by = auth.uid() AND v_order.status = 'Preparing' AND v_order.payment_status = 'Paid' THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'Cashiers can remove items only while cleaning up their own new POS order.';
  END IF;
  IF v_role = 'waiter' AND TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Waiters cannot delete saved order items.';
  END IF;
  IF v_role NOT IN ('waiter', 'cashier') OR TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Only administrators can change saved order items.';
  END IF;

  SELECT * INTO v_order FROM public.orders WHERE id = NEW.order_id;
  SELECT * INTO v_menu FROM public.menu_items WHERE id = NEW.menu_item_id;
  IF NOT FOUND OR NOT v_menu.is_available THEN RAISE EXCEPTION 'This menu item is not available.'; END IF;
  IF v_role = 'waiter' THEN
    IF v_order.created_by IS DISTINCT FROM auth.uid() OR v_order.status <> 'Pending' OR v_order.payment_status <> 'Unpaid' THEN
      RAISE EXCEPTION 'Waiters can add items only to their own unpaid pending order.';
    END IF;
  ELSIF v_order.created_by IS DISTINCT FROM auth.uid() OR v_order.status <> 'Preparing' OR v_order.payment_status <> 'Paid' THEN
    RAISE EXCEPTION 'Cashiers can add items only while creating their own POS order.';
  END IF;

  v_variant := COALESCE(substring(NEW.item_name FROM '\((Small|Medium|Large|XL)\)$'), '');
  v_expected_name := v_menu.name;
  v_expected_price := v_menu.price;
  CASE v_variant
    WHEN '' THEN NULL;
    WHEN 'Small' THEN v_expected_name := v_menu.name || ' (Small)';
    WHEN 'Medium' THEN v_expected_price := v_menu.price_medium; v_expected_name := v_menu.name || ' (Medium)';
    WHEN 'Large' THEN v_expected_price := v_menu.price_large; v_expected_name := v_menu.name || ' (Large)';
    WHEN 'XL' THEN v_expected_price := v_menu.price_xl; v_expected_name := v_menu.name || ' (XL)';
  END CASE;
  v_expected_price := round(v_expected_price * (100 - v_menu.discount_percentage) / 100, 2);
  IF NEW.item_name IS DISTINCT FROM v_expected_name OR NEW.unit_price IS DISTINCT FROM v_expected_price
     OR NEW.total_price IS DISTINCT FROM v_expected_price * NEW.quantity THEN
    RAISE EXCEPTION 'Order item prices must match the current menu price after discount.';
  END IF;
  RETURN NEW;
END;
$$;

NOTIFY pgrst, 'reload schema';
