-- Restrict anonymous guest QR orders to a configurable area around the restaurant.
-- GPS coordinates are checked when an order is placed and are not retained.

CREATE TABLE IF NOT EXISTS public.restaurant_settings (
  id smallint PRIMARY KEY CHECK (id = 1),
  latitude double precision,
  longitude double precision,
  order_radius_m integer NOT NULL DEFAULT 100,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT restaurant_settings_coordinates_check CHECK (
    (latitude IS NULL AND longitude IS NULL)
    OR (latitude BETWEEN -90 AND 90 AND longitude BETWEEN -180 AND 180)
  ),
  CONSTRAINT restaurant_settings_order_radius_check CHECK (order_radius_m BETWEEN 20 AND 1000)
);

INSERT INTO public.restaurant_settings (id)
VALUES (1)
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.restaurant_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.restaurant_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT, UPDATE ON TABLE public.restaurant_settings TO authenticated;

DROP POLICY IF EXISTS restaurant_settings_admin_read ON public.restaurant_settings;
CREATE POLICY restaurant_settings_admin_read ON public.restaurant_settings
  FOR SELECT TO authenticated
  USING ((SELECT public.current_staff_role()) = 'admin');

DROP POLICY IF EXISTS restaurant_settings_admin_update ON public.restaurant_settings;
CREATE POLICY restaurant_settings_admin_update ON public.restaurant_settings
  FOR UPDATE TO authenticated
  USING ((SELECT public.current_staff_role()) = 'admin')
  WITH CHECK ((SELECT public.current_staff_role()) = 'admin');

-- Replace the old RPC signature so every QR order must include a GPS reading.
DROP FUNCTION IF EXISTS public.place_guest_qr_order(uuid, jsonb);

CREATE FUNCTION public.place_guest_qr_order(
  p_qr_token uuid,
  p_items jsonb,
  p_latitude double precision,
  p_longitude double precision
)
RETURNS TABLE(order_id bigint, order_number text, total numeric)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_table public.restaurant_tables;
  v_settings public.restaurant_settings;
  v_entry jsonb;
  v_item public.menu_items;
  v_qty integer;
  v_size text;
  v_price numeric;
  v_item_name text;
  v_total numeric := 0;
  v_new_id bigint;
  v_new_number text;
  v_lat_delta double precision;
  v_lon_delta double precision;
  v_haversine double precision;
  v_distance_m double precision;
BEGIN
  IF p_latitude IS NULL OR p_longitude IS NULL
     OR p_latitude NOT BETWEEN -90 AND 90 OR p_longitude NOT BETWEEN -180 AND 180 THEN
    RAISE EXCEPTION 'Allow location access to place a QR order.';
  END IF;

  SELECT * INTO v_settings FROM public.restaurant_settings WHERE id = 1;
  IF NOT FOUND OR v_settings.latitude IS NULL OR v_settings.longitude IS NULL THEN
    RAISE EXCEPTION 'The restaurant has not set its QR order location yet. Please ask a waiter for help.';
  END IF;

  v_lat_delta := radians(p_latitude - v_settings.latitude);
  v_lon_delta := radians(p_longitude - v_settings.longitude);
  v_haversine := power(sin(v_lat_delta / 2), 2)
    + cos(radians(v_settings.latitude)) * cos(radians(p_latitude))
    * power(sin(v_lon_delta / 2), 2);
  v_distance_m := 6371000 * 2 * asin(least(1, sqrt(v_haversine)));
  IF v_distance_m > v_settings.order_radius_m THEN
    RAISE EXCEPTION 'You appear to be outside the restaurant area. Please connect to the restaurant Wi-Fi or ask a waiter to place your order.';
  END IF;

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

REVOKE ALL ON FUNCTION public.place_guest_qr_order(uuid, jsonb, double precision, double precision) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.place_guest_qr_order(uuid, jsonb, double precision, double precision) TO service_role;
