-- Keep repeated guest QR submissions on the same table visit in one order
-- while staff has not finished preparing that order. A fresh kitchen round
-- starts as a new order after the existing one is Ready or Completed.

CREATE OR REPLACE FUNCTION public.enforce_staff_order_permissions()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_role text := public.current_staff_role();
BEGIN
  IF v_role IS NULL THEN
    IF auth.role() IN ('anon', 'service_role') AND TG_OP = 'INSERT'
       AND NEW.order_type = 'Dine In' AND NEW.status = 'Pending'
       AND NEW.payment_status = 'Unpaid' AND NEW.payment_method IS NULL
       AND NEW.customer_id IS NULL AND NEW.restaurant_table_id IS NOT NULL
       AND NEW.created_by IS NULL THEN RETURN NEW; END IF;
    IF auth.role() = 'service_role' AND TG_OP = 'UPDATE'
       AND OLD.order_type = 'Dine In'
       AND OLD.status IN ('Pending', 'Preparing')
       AND OLD.payment_status = 'Unpaid'
       AND OLD.created_by IS NULL
       AND OLD.table_session_id IS NOT NULL
       AND EXISTS (
         SELECT 1 FROM public.table_sessions AS visit
         WHERE visit.id = OLD.table_session_id AND visit.status = 'active'
       )
       AND NEW.status = OLD.status
       AND NEW.payment_status = OLD.payment_status
       AND NEW.created_by IS NULL
       AND NEW.table_session_id = OLD.table_session_id
       AND (to_jsonb(NEW) - ARRAY['subtotal', 'total_amount', 'updated_at'])
         IS NOT DISTINCT FROM (to_jsonb(OLD) - ARRAY['subtotal', 'total_amount', 'updated_at'])
       THEN RETURN NEW; END IF;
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
    IF v_order.status IN ('Pending', 'Preparing')
       AND v_order.payment_status = 'Unpaid'
       AND v_order.order_type = 'Dine In'
       AND v_order.created_by IS NULL
       AND v_order.restaurant_table_id IS NOT NULL
       AND v_order.table_session_id IS NOT NULL
       AND EXISTS (
         SELECT 1 FROM public.table_sessions AS visit
         WHERE visit.id = v_order.table_session_id AND visit.status = 'active'
       )
       AND v_menu.is_available THEN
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
    END IF;
    RAISE EXCEPTION 'Invalid guest order item.';
  END IF;

  IF v_role = 'cashier' AND TG_OP = 'DELETE' THEN
    SELECT * INTO v_order FROM public.orders WHERE id = OLD.order_id;
    IF v_order.created_by = auth.uid() AND v_order.status = 'Preparing' AND v_order.payment_status = 'Paid' THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'Cashiers can remove items only while cleaning up their own new POS order.';
  END IF;
  IF v_role = 'waiter' AND TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Waiters cannot delete saved order items.'; END IF;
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

DROP FUNCTION IF EXISTS public.place_guest_qr_order_for_session(uuid, uuid, jsonb, double precision, double precision);
CREATE FUNCTION public.place_guest_qr_order_for_session(
  p_qr_token uuid,
  p_session_token uuid,
  p_items jsonb,
  p_latitude double precision,
  p_longitude double precision
)
RETURNS TABLE(order_id bigint, order_number text, total numeric, status text, merged boolean, created_at timestamptz)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_table public.restaurant_tables;
  v_settings public.restaurant_settings;
  v_session_id uuid;
  v_order public.orders;
  v_entry jsonb;
  v_item public.menu_items;
  v_qty integer;
  v_size text;
  v_price numeric;
  v_item_name text;
  v_total numeric := 0;
  v_new_id bigint;
  v_new_number text;
  v_status text;
  v_merged boolean := false;
  v_created_at timestamptz;
  v_lat_delta double precision;
  v_lon_delta double precision;
  v_haversine double precision;
  v_distance_m double precision;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Guest orders must be processed by the restaurant server.'; END IF;

  SELECT * INTO v_settings FROM public.restaurant_settings WHERE id = 1;
  IF FOUND AND v_settings.latitude IS NOT NULL AND v_settings.longitude IS NOT NULL THEN
    IF p_latitude IS NULL OR p_longitude IS NULL
       OR p_latitude NOT BETWEEN -90 AND 90 OR p_longitude NOT BETWEEN -180 AND 180 THEN
      RAISE EXCEPTION 'Allow location access to place a QR order.';
    END IF;
    v_lat_delta := radians(p_latitude - v_settings.latitude);
    v_lon_delta := radians(p_longitude - v_settings.longitude);
    v_haversine := power(sin(v_lat_delta / 2), 2)
      + cos(radians(v_settings.latitude)) * cos(radians(p_latitude))
      * power(sin(v_lon_delta / 2), 2);
    v_distance_m := 6371000 * 2 * asin(least(1, sqrt(v_haversine)));
    IF v_distance_m > v_settings.order_radius_m THEN
      RAISE EXCEPTION 'You appear to be outside the restaurant area. Please ask a waiter to place your order.';
    END IF;
  END IF;

  IF jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 OR jsonb_array_length(p_items) > 30 THEN
    RAISE EXCEPTION 'Add between 1 and 30 menu items.';
  END IF;
  SELECT * INTO v_table FROM public.restaurant_tables WHERE qr_token = p_qr_token FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'This table QR code is not valid.'; END IF;
  SELECT visit.id INTO v_session_id FROM public.table_sessions AS visit
  WHERE visit.restaurant_table_id = v_table.id
    AND visit.session_token = p_session_token
    AND visit.status = 'active'
  FOR UPDATE;
  IF v_session_id IS NULL THEN RAISE EXCEPTION 'This table visit has ended. Scan the table QR again to start a new visit.'; END IF;

  FOR v_entry IN SELECT value FROM jsonb_array_elements(p_items) LOOP
    SELECT * INTO v_item FROM public.menu_items WHERE id = (v_entry->>'menu_item_id')::bigint AND is_available;
    IF NOT FOUND THEN RAISE EXCEPTION 'A selected dish is not available.'; END IF;
    v_qty := (v_entry->>'quantity')::integer;
    IF v_qty < 1 OR v_qty > 20 THEN RAISE EXCEPTION 'Quantity must be from 1 to 20.'; END IF;
    v_size := COALESCE(NULLIF(v_entry->>'size', ''), '');
    v_price := v_item.price;
    IF v_size = 'Medium' THEN v_price := v_item.price_medium; END IF;
    IF v_size = 'Large' THEN v_price := v_item.price_large; END IF;
    IF v_size = 'XL' THEN v_price := v_item.price_xl; END IF;
    IF v_size NOT IN ('', 'Small', 'Medium', 'Large', 'XL') OR v_price IS NULL OR v_price <= 0 THEN
      RAISE EXCEPTION 'The selected size is not available for %.', v_item.name;
    END IF;
    v_price := round(v_price * (100 - v_item.discount_percentage) / 100, 2);
    v_total := v_total + v_price * v_qty;
  END LOOP;

  -- Serialize submissions for this visit and append them to its current
  -- kitchen ticket while that ticket is still awaiting/preparing food.
  SELECT restaurant_order.* INTO v_order FROM public.orders AS restaurant_order
  WHERE restaurant_order.table_session_id = v_session_id
    AND restaurant_order.order_type = 'Dine In'
    AND restaurant_order.created_by IS NULL
    AND restaurant_order.payment_status = 'Unpaid'
    AND restaurant_order.status IN ('Pending', 'Preparing')
  ORDER BY restaurant_order.created_at DESC, restaurant_order.id DESC
  LIMIT 1 FOR UPDATE;

  IF FOUND THEN
    v_new_id := v_order.id;
    v_new_number := v_order.order_number;
    v_status := v_order.status;
    v_created_at := v_order.created_at;
    v_merged := true;
  ELSE
    v_new_number := 'QR-' || to_char(clock_timestamp(), 'YYMMDDHH24MISS') || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 4);
    INSERT INTO public.orders (order_number, customer_name, order_type, status, payment_method, payment_status, subtotal, tax, discount, total_amount, restaurant_table_id, table_session_id)
    VALUES (v_new_number, 'Table ' || v_table.table_number, 'Dine In', 'Pending', NULL, 'Unpaid', v_total, 0, 0, v_total, v_table.id, v_session_id)
    RETURNING id, orders.order_number, orders.status, orders.created_at INTO v_new_id, v_new_number, v_status, v_created_at;
  END IF;

  FOR v_entry IN SELECT value FROM jsonb_array_elements(p_items) LOOP
    SELECT * INTO v_item FROM public.menu_items WHERE id = (v_entry->>'menu_item_id')::bigint AND is_available;
    v_qty := (v_entry->>'quantity')::integer;
    v_size := COALESCE(NULLIF(v_entry->>'size', ''), '');
    v_item_name := v_item.name;
    v_price := v_item.price;
    IF v_size = 'Medium' THEN v_price := v_item.price_medium; END IF;
    IF v_size = 'Large' THEN v_price := v_item.price_large; END IF;
    IF v_size = 'XL' THEN v_price := v_item.price_xl; END IF;
    IF v_size <> '' THEN v_item_name := v_item.name || ' (' || v_size || ')'; END IF;
    v_price := round(v_price * (100 - v_item.discount_percentage) / 100, 2);
    INSERT INTO public.order_items (order_id, menu_item_id, item_name, quantity, unit_price, total_price)
    VALUES (v_new_id, v_item.id, v_item_name, v_qty, v_price, v_price * v_qty);
  END LOOP;

  IF v_merged THEN
    UPDATE public.orders SET subtotal = subtotal + v_total,
      total_amount = total_amount + v_total, updated_at = now()
    WHERE id = v_new_id;
  END IF;

  RETURN QUERY SELECT v_new_id, v_new_number,
    CASE WHEN v_merged THEN v_order.total_amount + v_total ELSE v_total END,
    v_status, v_merged, v_created_at;
END;
$$;

REVOKE ALL ON FUNCTION public.place_guest_qr_order_for_session(uuid, uuid, jsonb, double precision, double precision) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.place_guest_qr_order_for_session(uuid, uuid, jsonb, double precision, double precision) TO service_role;

NOTIFY pgrst, 'reload schema';
