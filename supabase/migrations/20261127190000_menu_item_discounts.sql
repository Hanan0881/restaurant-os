ALTER TABLE public.menu_items
  ADD COLUMN IF NOT EXISTS discount_percentage numeric(5, 2) NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'menu_items_discount_percentage_check'
      AND conrelid = 'public.menu_items'::regclass
  ) THEN
    ALTER TABLE public.menu_items
      ADD CONSTRAINT menu_items_discount_percentage_check
      CHECK (discount_percentage >= 0 AND discount_percentage <= 100);
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.place_guest_qr_order(p_qr_token uuid, p_items jsonb)
RETURNS TABLE(order_id bigint, order_number text, total numeric)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_table public.restaurant_tables;
  v_entry jsonb;
  v_item public.menu_items;
  v_qty integer;
  v_size text;
  v_price numeric;
  v_item_name text;
  v_total numeric := 0;
  v_new_id bigint;
  v_new_number text;
BEGIN
  IF jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 OR jsonb_array_length(p_items) > 30 THEN
    RAISE EXCEPTION 'Add between 1 and 30 menu items.';
  END IF;
  SELECT * INTO v_table FROM public.restaurant_tables WHERE qr_token = p_qr_token;
  IF NOT FOUND THEN RAISE EXCEPTION 'This table QR code is not valid.'; END IF;

  FOR v_entry IN SELECT value FROM jsonb_array_elements(p_items) LOOP
    SELECT * INTO v_item FROM public.menu_items WHERE id = (v_entry->>'menu_item_id')::bigint AND is_available;
    IF NOT FOUND THEN RAISE EXCEPTION 'A selected dish is not available.'; END IF;
    v_qty := (v_entry->>'quantity')::integer;
    IF v_qty < 1 OR v_qty > 20 THEN RAISE EXCEPTION 'Quantity must be from 1 to 20.'; END IF;
    v_size := COALESCE(NULLIF(v_entry->>'size', ''), '');
    v_item_name := v_item.name;
    v_price := v_item.price;
    IF v_size = 'Medium' THEN v_price := v_item.price_medium; END IF;
    IF v_size = 'Large' THEN v_price := v_item.price_large; END IF;
    IF v_size = 'XL' THEN v_price := v_item.price_xl; END IF;
    IF v_size NOT IN ('', 'Small', 'Medium', 'Large', 'XL') OR v_price IS NULL OR v_price <= 0 THEN
      RAISE EXCEPTION 'The selected size is not available for %.', v_item.name;
    END IF;
    IF v_size <> '' THEN v_item_name := v_item.name || ' (' || v_size || ')'; END IF;
    v_price := round(v_price * (100 - v_item.discount_percentage) / 100, 2);
    v_total := v_total + v_price * v_qty;
  END LOOP;

  v_new_number := 'QR-' || to_char(clock_timestamp(), 'YYMMDDHH24MISS') || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 4);
  INSERT INTO public.orders (order_number, customer_name, order_type, status, payment_method, payment_status, subtotal, tax, discount, total_amount, restaurant_table_id)
  VALUES (v_new_number, 'Table ' || v_table.table_number, 'Dine In', 'Pending', NULL, 'Unpaid', v_total, 0, 0, v_total, v_table.id)
  RETURNING id, orders.order_number INTO v_new_id, v_new_number;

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
  RETURN QUERY SELECT v_new_id, v_new_number, v_total;
END;
$$;

CREATE OR REPLACE FUNCTION public.enforce_waiter_order_item_prices()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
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
  IF v_role IS DISTINCT FROM 'waiter' OR TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Only administrators can change saved order items.';
  END IF;
  SELECT * INTO v_order FROM public.orders WHERE id = NEW.order_id;
  IF v_order.created_by IS DISTINCT FROM auth.uid() OR v_order.status <> 'Pending' OR v_order.payment_status <> 'Unpaid' THEN
    RAISE EXCEPTION 'Waiters can add items only to their own unpaid pending order.';
  END IF;
  SELECT * INTO v_menu FROM public.menu_items WHERE id = NEW.menu_item_id;
  IF NOT FOUND OR NOT v_menu.is_available THEN RAISE EXCEPTION 'This menu item is not available.'; END IF;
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
    RAISE EXCEPTION 'Order item prices must match the current menu price.';
  END IF;
  RETURN NEW;
END;
$$;
