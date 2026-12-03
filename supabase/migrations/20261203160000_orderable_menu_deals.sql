ALTER TABLE public.order_items
  ADD COLUMN IF NOT EXISTS deal_id bigint REFERENCES public.menu_deals(id) ON DELETE SET NULL;

CREATE OR REPLACE FUNCTION public.menu_deal_total(p_deal_id bigint, p_quantity integer)
RETURNS numeric
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_total numeric;
BEGIN
  IF p_quantity IS NULL OR p_quantity < 1 OR p_quantity > 20 THEN
    RAISE EXCEPTION 'Deal quantity must be from 1 to 20.';
  END IF;
  SELECT sum(round(menu_item.price * (100 - deal.discount_percentage) / 100, 2) * deal_item.quantity) * p_quantity
    INTO v_total
  FROM public.menu_deals AS deal
  JOIN public.menu_deal_items AS deal_item ON deal_item.deal_id = deal.id
  JOIN public.menu_items AS menu_item ON menu_item.id = deal_item.menu_item_id AND menu_item.is_available
  WHERE deal.id = p_deal_id AND deal.is_available
    AND (SELECT count(*) FROM public.menu_deal_items AS all_items WHERE all_items.deal_id = deal.id)
      = (SELECT count(*) FROM public.menu_deal_items AS available_items JOIN public.menu_items AS available_menu ON available_menu.id = available_items.menu_item_id AND available_menu.is_available WHERE available_items.deal_id = deal.id);
  IF v_total IS NULL THEN RAISE EXCEPTION 'This deal is unavailable or contains unavailable menu items.'; END IF;
  RETURN v_total;
END;
$$;
REVOKE ALL ON FUNCTION public.menu_deal_total(bigint, integer) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.enforce_waiter_order_item_prices()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  v_role text := public.current_staff_role(); v_order public.orders; v_menu public.menu_items;
  v_deal public.menu_deals; v_bundle_quantity integer; v_variant text; v_expected_name text; v_expected_price numeric;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF v_role = 'admin' THEN RETURN OLD; END IF;
    IF v_role = 'cashier' THEN
      SELECT * INTO v_order FROM public.orders WHERE id = OLD.order_id;
      IF v_order.created_by = auth.uid() AND v_order.status = 'Preparing' AND v_order.payment_status = 'Paid' THEN RETURN OLD; END IF;
      RAISE EXCEPTION 'Cashiers can remove items only while cleaning up their own new POS order.';
    END IF;
    RAISE EXCEPTION 'Only administrators can change saved order items.';
  END IF;
  IF v_role = 'admin' THEN RETURN NEW; END IF;

  SELECT * INTO v_order FROM public.orders WHERE id = NEW.order_id;
  IF NEW.deal_id IS NOT NULL THEN
    SELECT * INTO v_deal FROM public.menu_deals WHERE id = NEW.deal_id AND is_available;
    SELECT * INTO v_menu FROM public.menu_items WHERE id = NEW.menu_item_id AND is_available;
    SELECT quantity INTO v_bundle_quantity FROM public.menu_deal_items WHERE deal_id = NEW.deal_id AND menu_item_id = NEW.menu_item_id;
    IF NOT FOUND OR v_deal.id IS NULL OR v_menu.id IS NULL OR v_bundle_quantity IS NULL
       OR NEW.quantity < v_bundle_quantity OR mod(NEW.quantity, v_bundle_quantity) <> 0
       OR NEW.item_name IS DISTINCT FROM v_deal.name || ' · ' || v_menu.name THEN
      RAISE EXCEPTION 'This deal or one of its items is no longer available.';
    END IF;
    v_expected_price := round(v_menu.price * (100 - v_deal.discount_percentage) / 100, 2);
    IF NEW.unit_price IS DISTINCT FROM v_expected_price OR NEW.total_price IS DISTINCT FROM v_expected_price * NEW.quantity THEN
      RAISE EXCEPTION 'Deal item prices must match the current deal price.';
    END IF;
    IF v_role IS NULL AND auth.role() IN ('anon', 'service_role') THEN
      IF v_order.status = 'Pending' AND v_order.payment_status = 'Unpaid' AND v_order.order_type = 'Dine In'
         AND v_order.created_by IS NULL AND v_order.restaurant_table_id IS NOT NULL AND v_order.table_session_id IS NOT NULL
         AND EXISTS (SELECT 1 FROM public.table_sessions AS visit WHERE visit.id = v_order.table_session_id AND visit.status = 'active') THEN RETURN NEW; END IF;
      RAISE EXCEPTION 'Invalid guest order item.';
    ELSIF v_role = 'waiter' THEN
      IF v_order.created_by = auth.uid() AND v_order.status = 'Pending' AND v_order.payment_status = 'Unpaid' THEN RETURN NEW; END IF;
      RAISE EXCEPTION 'Waiters can add items only to their own unpaid pending order.';
    ELSIF v_role = 'cashier' THEN
      IF v_order.created_by = auth.uid() AND v_order.status = 'Preparing' AND v_order.payment_status = 'Paid' THEN RETURN NEW; END IF;
      RAISE EXCEPTION 'Cashiers can add items only while creating their own POS order.';
    END IF;
    RAISE EXCEPTION 'This staff role is not allowed to add deal items.';
  END IF;

  IF v_role IS NULL AND auth.role() IN ('anon', 'service_role') AND TG_OP = 'INSERT' THEN
    SELECT * INTO v_menu FROM public.menu_items WHERE id = NEW.menu_item_id;
    IF v_order.status = 'Pending' AND v_order.payment_status = 'Unpaid' AND v_order.order_type = 'Dine In'
       AND v_order.created_by IS NULL AND v_order.restaurant_table_id IS NOT NULL AND v_order.table_session_id IS NOT NULL
       AND EXISTS (SELECT 1 FROM public.table_sessions AS visit WHERE visit.id = v_order.table_session_id AND visit.status = 'active') AND v_menu.is_available THEN
      v_variant := COALESCE(substring(NEW.item_name FROM '\((Small|Medium|Large|XL)\)$'), '');
      v_expected_name := v_menu.name; v_expected_price := v_menu.price;
      CASE v_variant
        WHEN '' THEN NULL;
        WHEN 'Small' THEN v_expected_name := v_menu.name || ' (Small)';
        WHEN 'Medium' THEN v_expected_price := v_menu.price_medium; v_expected_name := v_menu.name || ' (Medium)';
        WHEN 'Large' THEN v_expected_price := v_menu.price_large; v_expected_name := v_menu.name || ' (Large)';
        WHEN 'XL' THEN v_expected_price := v_menu.price_xl; v_expected_name := v_menu.name || ' (XL)';
      END CASE;
      v_expected_price := round(v_expected_price * (100 - v_menu.discount_percentage) / 100, 2);
      IF NEW.item_name IS DISTINCT FROM v_expected_name OR NEW.unit_price IS DISTINCT FROM v_expected_price OR NEW.total_price IS DISTINCT FROM v_expected_price * NEW.quantity THEN RAISE EXCEPTION 'Order item prices must match the current menu price after discount.'; END IF;
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Invalid guest order item.';
  END IF;
  IF v_role NOT IN ('waiter', 'cashier') THEN RAISE EXCEPTION 'Only administrators can change saved order items.'; END IF;
  SELECT * INTO v_menu FROM public.menu_items WHERE id = NEW.menu_item_id;
  IF NOT FOUND OR NOT v_menu.is_available THEN RAISE EXCEPTION 'This menu item is not available.'; END IF;
  IF v_role = 'waiter' THEN
    IF v_order.created_by IS DISTINCT FROM auth.uid() OR v_order.status <> 'Pending' OR v_order.payment_status <> 'Unpaid' THEN RAISE EXCEPTION 'Waiters can add items only to their own unpaid pending order.'; END IF;
  ELSIF v_order.created_by IS DISTINCT FROM auth.uid() OR v_order.status <> 'Preparing' OR v_order.payment_status <> 'Paid' THEN RAISE EXCEPTION 'Cashiers can add items only while creating their own POS order.';
  END IF;
  v_variant := COALESCE(substring(NEW.item_name FROM '\((Small|Medium|Large|XL)\)$'), '');
  v_expected_name := v_menu.name; v_expected_price := v_menu.price;
  CASE v_variant
    WHEN '' THEN NULL;
    WHEN 'Small' THEN v_expected_name := v_menu.name || ' (Small)';
    WHEN 'Medium' THEN v_expected_price := v_menu.price_medium; v_expected_name := v_menu.name || ' (Medium)';
    WHEN 'Large' THEN v_expected_price := v_menu.price_large; v_expected_name := v_menu.name || ' (Large)';
    WHEN 'XL' THEN v_expected_price := v_menu.price_xl; v_expected_name := v_menu.name || ' (XL)';
  END CASE;
  v_expected_price := round(v_expected_price * (100 - v_menu.discount_percentage) / 100, 2);
  IF NEW.item_name IS DISTINCT FROM v_expected_name OR NEW.unit_price IS DISTINCT FROM v_expected_price OR NEW.total_price IS DISTINCT FROM v_expected_price * NEW.quantity THEN RAISE EXCEPTION 'Order item prices must match the current menu price after discount.'; END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.create_waiter_dine_in_order(
  p_table_id bigint, p_customer_name text, p_customer_phone text, p_items jsonb
)
RETURNS TABLE (order_id bigint, order_number text, total_amount numeric)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_table_status text; v_line jsonb; v_menu_item_id bigint; v_deal_id bigint; v_size text; v_quantity integer;
  v_item_name text; v_base_name text; v_price numeric; v_menu_price numeric; v_medium numeric; v_large numeric;
  v_xl numeric; v_discount_percentage numeric; v_available boolean; v_component record;
  v_subtotal numeric := 0; v_new_order_id bigint; v_new_order_number text;
BEGIN
  IF public.current_staff_role() IS DISTINCT FROM 'waiter' THEN RAISE EXCEPTION 'Only a waiter can use waiter order entry.'; END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN RAISE EXCEPTION 'Add at least one menu item to the order.'; END IF;
  SELECT restaurant_table.status INTO v_table_status FROM public.restaurant_tables AS restaurant_table WHERE restaurant_table.id = p_table_id FOR UPDATE;
  IF NOT FOUND OR v_table_status <> 'Available' THEN RAISE EXCEPTION 'That table is no longer available. Refresh the table list and choose another.'; END IF;

  FOR v_line IN SELECT value FROM jsonb_array_elements(p_items) LOOP
    v_quantity := (v_line->>'quantity')::integer;
    IF v_quantity IS NULL OR v_quantity < 1 OR v_quantity > 20 THEN RAISE EXCEPTION 'Each order quantity must be from 1 to 20.'; END IF;
    IF NULLIF(v_line->>'deal_id', '') IS NOT NULL THEN
      v_deal_id := (v_line->>'deal_id')::bigint;
      v_subtotal := v_subtotal + public.menu_deal_total(v_deal_id, v_quantity);
    ELSE
      v_menu_item_id := (v_line->>'menu_item_id')::bigint; v_size := COALESCE(NULLIF(trim(v_line->>'size'), ''), '');
      SELECT menu_item.name, menu_item.price, menu_item.price_medium, menu_item.price_large, menu_item.price_xl, menu_item.discount_percentage, menu_item.is_available
      INTO v_base_name, v_menu_price, v_medium, v_large, v_xl, v_discount_percentage, v_available FROM public.menu_items AS menu_item WHERE menu_item.id = v_menu_item_id;
      IF NOT FOUND OR NOT v_available THEN RAISE EXCEPTION 'A selected menu item is unavailable.'; END IF;
      v_item_name := v_base_name;
      CASE v_size
        WHEN '' THEN v_price := v_menu_price;
        WHEN 'Small' THEN v_price := v_menu_price; v_item_name := v_base_name || ' (Small)';
        WHEN 'Medium' THEN v_price := v_medium; v_item_name := v_base_name || ' (Medium)';
        WHEN 'Large' THEN v_price := v_large; v_item_name := v_base_name || ' (Large)';
        WHEN 'XL' THEN v_price := v_xl; v_item_name := v_base_name || ' (XL)';
        ELSE RAISE EXCEPTION 'Choose a valid menu size.';
      END CASE;
      IF v_price IS NULL OR v_price <= 0 THEN RAISE EXCEPTION 'The selected size is not available for menu item "%".', v_base_name; END IF;
      v_price := round(v_price * (100 - COALESCE(v_discount_percentage, 0)) / 100, 2); v_subtotal := v_subtotal + v_price * v_quantity;
    END IF;
  END LOOP;

  INSERT INTO public.orders AS inserted_order (order_number, customer_name, customer_phone, customer_id, order_type, status, payment_method, payment_status, subtotal, tax, discount, total_amount, restaurant_table_id, created_by)
  VALUES ('POS-WAITER', COALESCE(NULLIF(trim(p_customer_name), ''), 'Walk-in Customer'), NULLIF(trim(p_customer_phone), ''), NULL, 'Dine In', 'Pending', NULL, 'Unpaid', v_subtotal, 0, 0, v_subtotal, p_table_id, auth.uid())
  RETURNING inserted_order.id, inserted_order.order_number INTO v_new_order_id, v_new_order_number;

  FOR v_line IN SELECT value FROM jsonb_array_elements(p_items) LOOP
    v_quantity := (v_line->>'quantity')::integer;
    IF NULLIF(v_line->>'deal_id', '') IS NOT NULL THEN
      v_deal_id := (v_line->>'deal_id')::bigint;
      PERFORM public.menu_deal_total(v_deal_id, v_quantity);
      FOR v_component IN SELECT deal.name AS deal_name, deal.discount_percentage, menu_item.id AS item_id, menu_item.name AS item_name, menu_item.price, deal_item.quantity AS bundle_quantity
        FROM public.menu_deals AS deal JOIN public.menu_deal_items AS deal_item ON deal_item.deal_id = deal.id JOIN public.menu_items AS menu_item ON menu_item.id = deal_item.menu_item_id AND menu_item.is_available
        WHERE deal.id = v_deal_id AND deal.is_available LOOP
        v_price := round(v_component.price * (100 - v_component.discount_percentage) / 100, 2);
        INSERT INTO public.order_items(order_id, menu_item_id, deal_id, item_name, quantity, unit_price, total_price)
        VALUES(v_new_order_id, v_component.item_id, v_deal_id, v_component.deal_name || ' · ' || v_component.item_name, v_component.bundle_quantity * v_quantity, v_price, v_price * v_component.bundle_quantity * v_quantity);
      END LOOP;
    ELSE
      v_menu_item_id := (v_line->>'menu_item_id')::bigint; v_size := COALESCE(NULLIF(trim(v_line->>'size'), ''), '');
      SELECT menu_item.name, menu_item.price, menu_item.price_medium, menu_item.price_large, menu_item.price_xl, menu_item.discount_percentage INTO v_base_name, v_menu_price, v_medium, v_large, v_xl, v_discount_percentage FROM public.menu_items AS menu_item WHERE menu_item.id = v_menu_item_id AND menu_item.is_available;
      IF NOT FOUND THEN RAISE EXCEPTION 'A selected menu item became unavailable while saving the order.'; END IF;
      v_item_name := v_base_name;
      CASE v_size
        WHEN '' THEN v_price := v_menu_price;
        WHEN 'Small' THEN v_price := v_menu_price; v_item_name := v_base_name || ' (Small)';
        WHEN 'Medium' THEN v_price := v_medium; v_item_name := v_base_name || ' (Medium)';
        WHEN 'Large' THEN v_price := v_large; v_item_name := v_base_name || ' (Large)';
        WHEN 'XL' THEN v_price := v_xl; v_item_name := v_base_name || ' (XL)';
        ELSE RAISE EXCEPTION 'Choose a valid menu size.';
      END CASE;
      IF v_price IS NULL OR v_price <= 0 THEN RAISE EXCEPTION 'The selected size is not available for menu item "%".', v_base_name; END IF;
      v_price := round(v_price * (100 - COALESCE(v_discount_percentage, 0)) / 100, 2);
      INSERT INTO public.order_items(order_id, menu_item_id, item_name, quantity, unit_price, total_price) VALUES(v_new_order_id, v_menu_item_id, v_item_name, v_quantity, v_price, v_price * v_quantity);
    END IF;
  END LOOP;
  UPDATE public.orders SET status = 'Preparing', updated_at = now() WHERE id = v_new_order_id;
  RETURN QUERY SELECT v_new_order_id, v_new_order_number, v_subtotal;
END;
$$;

CREATE OR REPLACE FUNCTION public.place_guest_qr_order(
  p_qr_token uuid, p_items jsonb, p_latitude double precision, p_longitude double precision
)
RETURNS TABLE(order_id bigint, order_number text, total numeric)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_table public.restaurant_tables; v_settings public.restaurant_settings; v_entry jsonb; v_item public.menu_items;
  v_qty integer; v_deal_id bigint; v_size text; v_price numeric; v_item_name text; v_total numeric := 0;
  v_new_id bigint; v_new_number text; v_lat_delta double precision; v_lon_delta double precision;
  v_haversine double precision; v_distance_m double precision; v_component record;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Guest orders must be processed by the restaurant server.'; END IF;
  SELECT * INTO v_settings FROM public.restaurant_settings WHERE id = 1;
  IF FOUND AND v_settings.latitude IS NOT NULL AND v_settings.longitude IS NOT NULL THEN
    IF p_latitude IS NULL OR p_longitude IS NULL OR p_latitude NOT BETWEEN -90 AND 90 OR p_longitude NOT BETWEEN -180 AND 180 THEN RAISE EXCEPTION 'Allow location access to place a QR order.'; END IF;
    v_lat_delta := radians(p_latitude - v_settings.latitude); v_lon_delta := radians(p_longitude - v_settings.longitude);
    v_haversine := power(sin(v_lat_delta / 2), 2) + cos(radians(v_settings.latitude)) * cos(radians(p_latitude)) * power(sin(v_lon_delta / 2), 2);
    v_distance_m := 6371000 * 2 * asin(least(1, sqrt(v_haversine)));
    IF v_distance_m > v_settings.order_radius_m THEN RAISE EXCEPTION 'You appear to be outside the restaurant area. Please ask a waiter to place your order.'; END IF;
  END IF;
  IF jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 OR jsonb_array_length(p_items) > 30 THEN RAISE EXCEPTION 'Add between 1 and 30 menu items.'; END IF;
  SELECT * INTO v_table FROM public.restaurant_tables WHERE qr_token = p_qr_token;
  IF NOT FOUND THEN RAISE EXCEPTION 'This table QR code is not valid.'; END IF;
  FOR v_entry IN SELECT value FROM jsonb_array_elements(p_items) LOOP
    v_qty := (v_entry->>'quantity')::integer;
    IF v_qty < 1 OR v_qty > 20 THEN RAISE EXCEPTION 'Quantity must be from 1 to 20.'; END IF;
    IF NULLIF(v_entry->>'deal_id', '') IS NOT NULL THEN
      v_total := v_total + public.menu_deal_total((v_entry->>'deal_id')::bigint, v_qty);
    ELSE
      SELECT * INTO v_item FROM public.menu_items WHERE id = (v_entry->>'menu_item_id')::bigint AND is_available;
      IF NOT FOUND THEN RAISE EXCEPTION 'A selected dish is not available.'; END IF;
      v_size := COALESCE(NULLIF(v_entry->>'size', ''), ''); v_price := v_item.price;
      IF v_size = 'Medium' THEN v_price := v_item.price_medium; ELSIF v_size = 'Large' THEN v_price := v_item.price_large; ELSIF v_size = 'XL' THEN v_price := v_item.price_xl; END IF;
      IF v_size NOT IN ('', 'Small', 'Medium', 'Large', 'XL') OR v_price IS NULL OR v_price <= 0 THEN RAISE EXCEPTION 'The selected size is not available for %.', v_item.name; END IF;
      v_price := round(v_price * (100 - v_item.discount_percentage) / 100, 2); v_total := v_total + v_price * v_qty;
    END IF;
  END LOOP;
  v_new_number := 'QR-' || to_char(clock_timestamp(), 'YYMMDDHH24MISS') || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 4);
  INSERT INTO public.orders(order_number, customer_name, order_type, status, payment_method, payment_status, subtotal, tax, discount, total_amount, restaurant_table_id)
  VALUES(v_new_number, 'Table ' || v_table.table_number, 'Dine In', 'Pending', NULL, 'Unpaid', v_total, 0, 0, v_total, v_table.id)
  RETURNING id, orders.order_number INTO v_new_id, v_new_number;
  FOR v_entry IN SELECT value FROM jsonb_array_elements(p_items) LOOP
    v_qty := (v_entry->>'quantity')::integer;
    IF NULLIF(v_entry->>'deal_id', '') IS NOT NULL THEN
      v_deal_id := (v_entry->>'deal_id')::bigint; PERFORM public.menu_deal_total(v_deal_id, v_qty);
      FOR v_component IN SELECT deal.name AS deal_name, deal.discount_percentage, menu_item.id AS item_id, menu_item.name AS item_name, menu_item.price, deal_item.quantity AS bundle_quantity
        FROM public.menu_deals AS deal JOIN public.menu_deal_items AS deal_item ON deal_item.deal_id = deal.id JOIN public.menu_items AS menu_item ON menu_item.id = deal_item.menu_item_id AND menu_item.is_available
        WHERE deal.id = v_deal_id AND deal.is_available LOOP
        v_price := round(v_component.price * (100 - v_component.discount_percentage) / 100, 2);
        INSERT INTO public.order_items(order_id, menu_item_id, deal_id, item_name, quantity, unit_price, total_price)
        VALUES(v_new_id, v_component.item_id, v_deal_id, v_component.deal_name || ' · ' || v_component.item_name, v_component.bundle_quantity * v_qty, v_price, v_price * v_component.bundle_quantity * v_qty);
      END LOOP;
    ELSE
      SELECT * INTO v_item FROM public.menu_items WHERE id = (v_entry->>'menu_item_id')::bigint AND is_available;
      v_size := COALESCE(NULLIF(v_entry->>'size', ''), ''); v_item_name := v_item.name; v_price := v_item.price;
      IF v_size = 'Medium' THEN v_price := v_item.price_medium; ELSIF v_size = 'Large' THEN v_price := v_item.price_large; ELSIF v_size = 'XL' THEN v_price := v_item.price_xl; END IF;
      IF v_size <> '' THEN v_item_name := v_item.name || ' (' || v_size || ')'; END IF;
      v_price := round(v_price * (100 - v_item.discount_percentage) / 100, 2);
      INSERT INTO public.order_items(order_id, menu_item_id, item_name, quantity, unit_price, total_price) VALUES(v_new_id, v_item.id, v_item_name, v_qty, v_price, v_price * v_qty);
    END IF;
  END LOOP;
  RETURN QUERY SELECT v_new_id, v_new_number, v_total;
END;
$$;

-- Keep the guest visit locking and append-to-current-ticket behavior while
-- accepting deals as a bundle instead of treating them as a fake menu item.
CREATE OR REPLACE FUNCTION public.place_guest_qr_order_for_session(
  p_qr_token uuid, p_session_token uuid, p_items jsonb,
  p_latitude double precision, p_longitude double precision
)
RETURNS TABLE(order_id bigint, order_number text, total numeric, status text, merged boolean, created_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_table public.restaurant_tables; v_settings public.restaurant_settings; v_session_id uuid; v_order public.orders;
  v_entry jsonb; v_item public.menu_items; v_qty integer; v_deal_id bigint; v_size text; v_price numeric;
  v_item_name text; v_total numeric := 0; v_new_id bigint; v_new_number text; v_status text;
  v_merged boolean := false; v_created_at timestamptz; v_lat_delta double precision; v_lon_delta double precision;
  v_haversine double precision; v_distance_m double precision; v_component record;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Guest orders must be processed by the restaurant server.'; END IF;
  SELECT * INTO v_settings FROM public.restaurant_settings WHERE id = 1;
  IF FOUND AND v_settings.latitude IS NOT NULL AND v_settings.longitude IS NOT NULL THEN
    IF p_latitude IS NULL OR p_longitude IS NULL OR p_latitude NOT BETWEEN -90 AND 90 OR p_longitude NOT BETWEEN -180 AND 180 THEN RAISE EXCEPTION 'Allow location access to place a QR order.'; END IF;
    v_lat_delta := radians(p_latitude - v_settings.latitude); v_lon_delta := radians(p_longitude - v_settings.longitude);
    v_haversine := power(sin(v_lat_delta / 2), 2) + cos(radians(v_settings.latitude)) * cos(radians(p_latitude)) * power(sin(v_lon_delta / 2), 2);
    v_distance_m := 6371000 * 2 * asin(least(1, sqrt(v_haversine)));
    IF v_distance_m > v_settings.order_radius_m THEN RAISE EXCEPTION 'You appear to be outside the restaurant area. Please ask a waiter to place your order.'; END IF;
  END IF;
  IF jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 OR jsonb_array_length(p_items) > 30 THEN RAISE EXCEPTION 'Add between 1 and 30 menu items.'; END IF;
  SELECT * INTO v_table FROM public.restaurant_tables WHERE qr_token = p_qr_token FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'This table QR code is not valid.'; END IF;
  SELECT visit.id INTO v_session_id FROM public.table_sessions AS visit WHERE visit.restaurant_table_id = v_table.id AND visit.session_token = p_session_token AND visit.status = 'active' FOR UPDATE;
  IF v_session_id IS NULL THEN RAISE EXCEPTION 'This table visit has ended. Scan the table QR again to start a new visit.'; END IF;

  FOR v_entry IN SELECT value FROM jsonb_array_elements(p_items) LOOP
    v_qty := (v_entry->>'quantity')::integer;
    IF v_qty < 1 OR v_qty > 20 THEN RAISE EXCEPTION 'Quantity must be from 1 to 20.'; END IF;
    IF NULLIF(v_entry->>'deal_id', '') IS NOT NULL THEN
      v_total := v_total + public.menu_deal_total((v_entry->>'deal_id')::bigint, v_qty);
    ELSE
      SELECT * INTO v_item FROM public.menu_items WHERE id = (v_entry->>'menu_item_id')::bigint AND is_available;
      IF NOT FOUND THEN RAISE EXCEPTION 'A selected dish is not available.'; END IF;
      v_size := COALESCE(NULLIF(v_entry->>'size', ''), ''); v_price := v_item.price;
      IF v_size = 'Medium' THEN v_price := v_item.price_medium; ELSIF v_size = 'Large' THEN v_price := v_item.price_large; ELSIF v_size = 'XL' THEN v_price := v_item.price_xl; END IF;
      IF v_size NOT IN ('', 'Small', 'Medium', 'Large', 'XL') OR v_price IS NULL OR v_price <= 0 THEN RAISE EXCEPTION 'The selected size is not available for %.', v_item.name; END IF;
      v_price := round(v_price * (100 - v_item.discount_percentage) / 100, 2); v_total := v_total + v_price * v_qty;
    END IF;
  END LOOP;

  SELECT restaurant_order.* INTO v_order FROM public.orders AS restaurant_order
  WHERE restaurant_order.table_session_id = v_session_id AND restaurant_order.order_type = 'Dine In'
    AND restaurant_order.created_by IS NULL AND restaurant_order.payment_status = 'Unpaid'
    AND restaurant_order.status IN ('Pending', 'Preparing')
  ORDER BY restaurant_order.created_at DESC, restaurant_order.id DESC LIMIT 1 FOR UPDATE;
  IF FOUND THEN
    v_new_id := v_order.id; v_new_number := v_order.order_number; v_status := v_order.status; v_created_at := v_order.created_at; v_merged := true;
  ELSE
    v_new_number := 'QR-' || to_char(clock_timestamp(), 'YYMMDDHH24MISS') || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 4);
    INSERT INTO public.orders(order_number, customer_name, order_type, status, payment_method, payment_status, subtotal, tax, discount, total_amount, restaurant_table_id, table_session_id)
    VALUES(v_new_number, 'Table ' || v_table.table_number, 'Dine In', 'Pending', NULL, 'Unpaid', v_total, 0, 0, v_total, v_table.id, v_session_id)
    RETURNING id, orders.order_number, orders.status, orders.created_at INTO v_new_id, v_new_number, v_status, v_created_at;
  END IF;

  FOR v_entry IN SELECT value FROM jsonb_array_elements(p_items) LOOP
    v_qty := (v_entry->>'quantity')::integer;
    IF NULLIF(v_entry->>'deal_id', '') IS NOT NULL THEN
      v_deal_id := (v_entry->>'deal_id')::bigint; PERFORM public.menu_deal_total(v_deal_id, v_qty);
      FOR v_component IN SELECT deal.name AS deal_name, deal.discount_percentage, menu_item.id AS item_id, menu_item.name AS item_name, menu_item.price, deal_item.quantity AS bundle_quantity
        FROM public.menu_deals AS deal JOIN public.menu_deal_items AS deal_item ON deal_item.deal_id = deal.id JOIN public.menu_items AS menu_item ON menu_item.id = deal_item.menu_item_id AND menu_item.is_available
        WHERE deal.id = v_deal_id AND deal.is_available LOOP
        v_price := round(v_component.price * (100 - v_component.discount_percentage) / 100, 2);
        INSERT INTO public.order_items(order_id, menu_item_id, deal_id, item_name, quantity, unit_price, total_price)
        VALUES(v_new_id, v_component.item_id, v_deal_id, v_component.deal_name || ' · ' || v_component.item_name, v_component.bundle_quantity * v_qty, v_price, v_price * v_component.bundle_quantity * v_qty);
      END LOOP;
    ELSE
      SELECT * INTO v_item FROM public.menu_items WHERE id = (v_entry->>'menu_item_id')::bigint AND is_available;
      v_size := COALESCE(NULLIF(v_entry->>'size', ''), ''); v_item_name := v_item.name; v_price := v_item.price;
      IF v_size = 'Medium' THEN v_price := v_item.price_medium; ELSIF v_size = 'Large' THEN v_price := v_item.price_large; ELSIF v_size = 'XL' THEN v_price := v_item.price_xl; END IF;
      IF v_size <> '' THEN v_item_name := v_item.name || ' (' || v_size || ')'; END IF;
      v_price := round(v_price * (100 - v_item.discount_percentage) / 100, 2);
      INSERT INTO public.order_items(order_id, menu_item_id, item_name, quantity, unit_price, total_price) VALUES(v_new_id, v_item.id, v_item_name, v_qty, v_price, v_price * v_qty);
    END IF;
  END LOOP;
  IF v_merged THEN
    UPDATE public.orders SET subtotal = subtotal + v_total, total_amount = total_amount + v_total, updated_at = now() WHERE id = v_new_id;
  END IF;
  RETURN QUERY SELECT v_new_id, v_new_number, CASE WHEN v_merged THEN v_order.total_amount + v_total ELSE v_total END, v_status, v_merged, v_created_at;
END;
$$;

REVOKE ALL ON FUNCTION public.place_guest_qr_order(uuid, jsonb, double precision, double precision) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.place_guest_qr_order(uuid, jsonb, double precision, double precision) TO service_role;
REVOKE ALL ON FUNCTION public.place_guest_qr_order_for_session(uuid, uuid, jsonb, double precision, double precision) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.place_guest_qr_order_for_session(uuid, uuid, jsonb, double precision, double precision) TO service_role;
REVOKE ALL ON FUNCTION public.create_waiter_dine_in_order(bigint, text, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_waiter_dine_in_order(bigint, text, text, jsonb) TO authenticated;
NOTIFY pgrst, 'reload schema';
