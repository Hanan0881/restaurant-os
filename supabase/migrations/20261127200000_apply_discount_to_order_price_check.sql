-- Validate waiter order lines against the active menu price after its discount.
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
       AND v_order.restaurant_table_id IS NOT NULL AND v_menu.is_available THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Invalid guest order item.';
  END IF;

  IF v_role IS DISTINCT FROM 'waiter' OR TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Only administrators can change saved order items.';
  END IF;

  SELECT * INTO v_order FROM public.orders WHERE id = NEW.order_id;
  IF v_order.created_by IS DISTINCT FROM auth.uid()
     OR v_order.status <> 'Pending'
     OR v_order.payment_status <> 'Unpaid' THEN
    RAISE EXCEPTION 'Waiters can add items only to their own unpaid pending order.';
  END IF;

  SELECT * INTO v_menu FROM public.menu_items WHERE id = NEW.menu_item_id;
  IF NOT FOUND OR NOT v_menu.is_available THEN
    RAISE EXCEPTION 'This menu item is not available.';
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

  IF NEW.item_name IS DISTINCT FROM v_expected_name
     OR NEW.unit_price IS DISTINCT FROM v_expected_price
     OR NEW.total_price IS DISTINCT FROM v_expected_price * NEW.quantity THEN
    RAISE EXCEPTION 'Order item prices must match the current menu price after discount.';
  END IF;
  RETURN NEW;
END;
$$;
