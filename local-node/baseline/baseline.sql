-- Restaurant OS LOCAL NODE baseline (structure only) - live Supabase schema se banaya gaya.
-- YE FILE SIRF LOCAL NODE KE LIYE HAI. Isko supabase/migrations mein mat rakhna aur live DB par mat chalana.
-- Pehle shim.sql chalao, phir ye.
set client_encoding='UTF8';
set check_function_bodies=off;

-- ===== functions =====
CREATE OR REPLACE FUNCTION public.append_guest_item_description()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE v_note text;
BEGIN
  IF auth.role() = 'service_role' THEN
    v_note := nullif(btrim(current_setting('restaurant_os.guest_item_description', true)), '');
    IF v_note IS NOT NULL THEN
      NEW.item_name := NEW.item_name || ' · Description: ' || left(v_note, 250);
    END IF;
  END IF;
  RETURN NEW;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.assign_short_order_number()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_source text; v_order_date date; v_counter bigint; v_tenant uuid;
BEGIN
  v_source := CASE WHEN NEW.order_number LIKE 'POS-%' THEN 'POS' ELSE 'ORD' END;
  v_order_date := (now() AT TIME ZONE 'Asia/Karachi')::date;
  SELECT restaurant_id INTO v_tenant FROM public.restaurant_tables WHERE id = NEW.restaurant_table_id;
  v_tenant := COALESCE(
    v_tenant,
    (SELECT s.restaurant_id FROM public.staff_members s
     WHERE s.user_id = COALESCE(NEW.created_by, (SELECT auth.uid())) LIMIT 1),
    public.current_restaurant_id()
  );
  IF v_tenant IS NULL THEN RAISE EXCEPTION 'A restaurant is required before creating an order.'; END IF;
  NEW.restaurant_id := v_tenant;
  PERFORM pg_advisory_xact_lock(hashtext(v_order_date::text || ':' || v_source));
  SELECT COALESCE(max(last_number), 0) + 1 INTO v_counter
  FROM public.order_number_counters
  WHERE restaurant_id = v_tenant
    AND order_date = v_order_date
    AND source = v_source;
  INSERT INTO public.order_number_counters(restaurant_id, order_date, source, last_number)
  VALUES(v_tenant, v_order_date, v_source, v_counter)
  ON CONFLICT (restaurant_id, order_date, source) DO UPDATE SET last_number = excluded.last_number;
  NEW.order_number := v_source || '-' || to_char(v_order_date, 'YYMMDD') || '-' || lpad(v_counter::text, 3, '0');
  RETURN NEW;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.assign_staff_role(p_email text, p_role text, p_display_name text DEFAULT NULL::text, p_can_manage_admins boolean DEFAULT false)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_user_id uuid; v_email text; v_name text; v_old_role text; v_old_manage boolean;
BEGIN
  IF public.current_staff_role() IS DISTINCT FROM 'admin' OR public.current_restaurant_id() IS NULL THEN
    RAISE EXCEPTION 'Only a restaurant administrator can assign staff roles.';
  END IF;
  IF p_role NOT IN ('admin', 'owner', 'kitchen', 'waiter', 'cashier') THEN
    RAISE EXCEPTION 'Choose Restaurant Owner, Kitchen Staff, Waiter, or Cashier.';
  END IF;
  SELECT u.id, u.email,
    COALESCE(NULLIF(trim(p_display_name), ''), NULLIF(u.raw_user_meta_data ->> 'full_name', ''), split_part(u.email, '@', 1))
  INTO v_user_id, v_email, v_name
  FROM auth.users u WHERE lower(u.email) = lower(trim(p_email)) LIMIT 1;
  IF v_user_id IS NULL THEN RAISE EXCEPTION 'No Supabase login exists for that email.'; END IF;
  SELECT role, can_manage_admins INTO v_old_role, v_old_manage FROM public.staff_members WHERE user_id = v_user_id;
  IF FOUND AND (SELECT restaurant_id FROM public.staff_members WHERE user_id = v_user_id) IS DISTINCT FROM public.current_restaurant_id() THEN
    RAISE EXCEPTION 'This login is already assigned to another restaurant.';
  END IF;
  IF (p_role IN ('admin', 'owner') OR v_old_role IN ('admin', 'owner'))
     AND NOT public.current_staff_can_manage_admins() THEN
    RAISE EXCEPTION 'Only the First Administrator can manage Administrator and Restaurant Owner access.';
  END IF;
  IF p_role = 'admin' AND v_old_role IS DISTINCT FROM 'admin' THEN RAISE EXCEPTION 'Additional Administrator logins are disabled.'; END IF;
  IF v_old_role = 'admin' AND COALESCE(v_old_manage, false) AND p_role <> 'admin' THEN RAISE EXCEPTION 'The First Administrator role cannot be changed.'; END IF;
  IF v_user_id = (SELECT auth.uid()) AND p_role NOT IN ('admin', 'owner')
     AND (SELECT count(*) FROM public.staff_members WHERE restaurant_id = public.current_restaurant_id() AND role = 'admin') <= 1 THEN
    RAISE EXCEPTION 'The restaurant must keep its First Administrator.';
  END IF;
  INSERT INTO public.staff_members(user_id, email, display_name, role, assigned_by, can_manage_admins, restaurant_id)
  VALUES(v_user_id, v_email, v_name, p_role, (SELECT auth.uid()),
    CASE WHEN p_role = 'admin' AND v_old_role = 'admin' THEN COALESCE(v_old_manage, p_can_manage_admins) ELSE false END,
    public.current_restaurant_id())
  ON CONFLICT (user_id) DO UPDATE SET email = excluded.email, display_name = excluded.display_name,
    role = excluded.role, can_manage_admins = excluded.can_manage_admins,
    assigned_by = (SELECT auth.uid()), assigned_at = now();
END;
$function$
;

CREATE OR REPLACE FUNCTION public.cancel_guest_order_for_session(p_qr_token uuid, p_session_token uuid, p_order_number text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_session_id uuid; v_table_id bigint;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Cancellation must be processed by the restaurant server.'; END IF;
  -- Match the table-then-session lock order used when a visit ends.
  SELECT id INTO v_table_id FROM public.restaurant_tables
  WHERE qr_token = p_qr_token FOR UPDATE;
  IF v_table_id IS NULL THEN RAISE EXCEPTION 'This table QR code is not valid.'; END IF;
  SELECT id INTO v_session_id FROM public.table_sessions
  WHERE restaurant_table_id = v_table_id
    AND session_token = p_session_token
    AND status = 'active'
  FOR UPDATE;
  IF v_session_id IS NULL THEN RAISE EXCEPTION 'This table visit has ended. Scan the table QR again to start a new visit.'; END IF;
  UPDATE public.orders SET status = 'Cancelled', updated_at = now()
  WHERE table_session_id = v_session_id AND order_number = p_order_number
    AND order_type = 'Dine In' AND created_by IS NULL AND payment_status = 'Unpaid' AND status = 'Pending';
  IF NOT FOUND THEN RAISE EXCEPTION 'This order has already been approved or cannot be cancelled.'; END IF;
  RETURN true;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.cancel_guest_qr_order(p_qr_token uuid, p_order_number text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_table_id bigint; v_order_id bigint;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Cancellation must be processed by the restaurant server.'; END IF;
  SELECT id INTO v_table_id FROM public.restaurant_tables WHERE qr_token = p_qr_token;
  IF v_table_id IS NULL THEN RAISE EXCEPTION 'This table QR code is not valid.'; END IF;
  UPDATE public.orders SET status = 'Cancelled', updated_at = now()
  WHERE restaurant_table_id = v_table_id AND order_number = p_order_number
    AND order_type = 'Dine In' AND created_by IS NULL AND payment_status = 'Unpaid' AND status = 'Pending'
  RETURNING id INTO v_order_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'This order has already been approved or cannot be cancelled.'; END IF;
  RETURN true;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.claim_order_archive_period(p_restaurant_id uuid, p_period_start date, p_period_end date, p_cutoff_at timestamp with time zone, p_storage_path text, p_lock_token uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_id uuid; v_claimed uuid;
BEGIN
  IF (SELECT auth.role()) <> 'service_role' THEN
    RAISE EXCEPTION 'Archive workers require the server service role.';
  END IF;
  INSERT INTO public.order_archive_period_locks (
    restaurant_id, period_start, period_end, lock_token, lock_expires_at, updated_at
  ) VALUES (
    p_restaurant_id, p_period_start, p_period_end, p_lock_token, now() + interval '10 minutes', now()
  )
  ON CONFLICT (restaurant_id, period_start, period_end) DO UPDATE SET
    lock_token = excluded.lock_token,
    lock_expires_at = excluded.lock_expires_at,
    updated_at = now()
  WHERE public.order_archive_period_locks.lock_token IS NULL
     OR public.order_archive_period_locks.lock_expires_at < now()
  RETURNING lock_token INTO v_claimed;
  IF v_claimed IS NULL THEN RETURN NULL; END IF;
  INSERT INTO public.order_archive_runs (
    restaurant_id, period_start, period_end, cutoff_at, storage_path,
    status, lock_token, lock_expires_at
  ) VALUES (
    p_restaurant_id, p_period_start, p_period_end, p_cutoff_at, p_storage_path,
    'running', p_lock_token, now() + interval '10 minutes'
  ) RETURNING id INTO v_id;
  IF v_id IS NOT NULL THEN
    INSERT INTO public.order_archive_events(archive_id, restaurant_id, action, details)
    VALUES (v_id, p_restaurant_id, 'archive_started', jsonb_build_object(
      'period_start', p_period_start, 'period_end', p_period_end, 'cutoff_at', p_cutoff_at
    ));
  END IF;
  RETURN v_id;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.complete_my_first_password_change()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  UPDATE public.staff_members
  SET must_change_password = false
  WHERE user_id = (SELECT auth.uid());

  IF NOT FOUND THEN
    RAISE EXCEPTION 'No restaurant staff account was found for this login.';
  END IF;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.count_waiter_assignment_history(p_ids uuid[] DEFAULT NULL::uuid[], p_action text DEFAULT NULL::text, p_waiter_id uuid DEFAULT NULL::uuid, p_table_id bigint DEFAULT NULL::bigint, p_from timestamp with time zone DEFAULT NULL::timestamp with time zone, p_to timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS bigint
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select count(*) from public.waiter_assignment_history h
  where (p_ids is null or h.id = any(p_ids))
    and (p_action is null or h.action = p_action)
    and (p_waiter_id is null or h.waiter_id = p_waiter_id)
    and (p_table_id is null or h.table_id = p_table_id)
    and (p_from is null or h.occurred_at >= p_from)
    and (p_to is null or h.occurred_at <= p_to);
$function$
;

CREATE OR REPLACE FUNCTION public.create_guest_request(p_qr_token uuid, p_request_type text)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_table_id bigint; v_request_id bigint;
BEGIN
  IF p_request_type NOT IN ('waiter', 'water', 'napkins', 'bill') THEN RAISE EXCEPTION 'Invalid request.'; END IF;
  SELECT id INTO v_table_id FROM public.restaurant_tables WHERE qr_token = p_qr_token;
  IF v_table_id IS NULL THEN RAISE EXCEPTION 'This table QR code is not valid.'; END IF;
  INSERT INTO public.guest_requests (restaurant_table_id, request_type) VALUES (v_table_id, p_request_type) RETURNING id INTO v_request_id;
  RETURN v_request_id;
END; $function$
;

CREATE OR REPLACE FUNCTION public.create_guest_request_for_session(p_qr_token uuid, p_session_token uuid, p_request_type text)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_table_id bigint; v_session_id uuid; v_request_id bigint;
BEGIN
  IF p_request_type NOT IN ('waiter', 'water', 'napkins', 'bill') THEN RAISE EXCEPTION 'Invalid request.'; END IF;
  SELECT restaurant_table.id, table_session.id INTO v_table_id, v_session_id
  FROM public.restaurant_tables AS restaurant_table
  JOIN public.table_sessions AS table_session ON table_session.restaurant_table_id = restaurant_table.id
  WHERE restaurant_table.qr_token = p_qr_token
    AND table_session.session_token = p_session_token
    AND table_session.status = 'active'
  FOR UPDATE OF table_session;
  IF v_session_id IS NULL THEN RAISE EXCEPTION 'This table visit has ended. Scan the table QR again to start a new visit.'; END IF;
  INSERT INTO public.guest_requests (restaurant_table_id, table_session_id, request_type)
  VALUES (v_table_id, v_session_id, p_request_type)
  RETURNING id INTO v_request_id;
  RETURN v_request_id;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.create_waiter_dine_in_order(p_table_id bigint, p_customer_name text, p_customer_phone text, p_items jsonb)
 RETURNS TABLE(order_id bigint, order_number text, total_amount numeric)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_table_status text; v_line jsonb; v_menu_item_id bigint; v_deal_id bigint; v_size text; v_quantity integer;
  v_item_name text; v_base_name text; v_price numeric; v_menu_price numeric; v_medium numeric; v_large numeric;
  v_xl numeric; v_discount_percentage numeric; v_available boolean; v_component record;
  v_option_ids bigint[]; v_addon numeric; v_mod_summary text;
  v_subtotal numeric := 0; v_new_order_id bigint; v_new_order_number text;
BEGIN
  IF public.current_staff_role() IS DISTINCT FROM 'waiter' THEN RAISE EXCEPTION 'Only a waiter can use waiter order entry.'; END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN RAISE EXCEPTION 'Add at least one menu item to the order.'; END IF;
  SELECT restaurant_table.status INTO v_table_status FROM public.restaurant_tables AS restaurant_table WHERE restaurant_table.id = p_table_id FOR UPDATE;
  IF NOT FOUND OR v_table_status NOT IN ('Available', 'Occupied') THEN RAISE EXCEPTION 'That table is not available for a new order. Refresh the table list and choose an available or occupied table.'; END IF;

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
      v_price := round(v_price * (100 - COALESCE(v_discount_percentage, 0)) / 100, 2);
      SELECT COALESCE(array_agg(value::bigint), '{}'::bigint[]) INTO v_option_ids FROM jsonb_array_elements_text(COALESCE(v_line->'modifier_option_ids', '[]'::jsonb));
      SELECT additional_price, option_summary INTO v_addon, v_mod_summary FROM public.resolve_menu_item_modifiers(v_menu_item_id, v_option_ids);
      v_price := v_price + v_addon; v_subtotal := v_subtotal + v_price * v_quantity;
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
        INSERT INTO public.order_items(is_takeaway, order_id, menu_item_id, deal_id, item_name, quantity, unit_price, total_price)
        VALUES(COALESCE((v_line->>'is_takeaway')::boolean, false), v_new_order_id, v_component.item_id, v_deal_id, v_component.deal_name || ' · ' || v_component.item_name, v_component.bundle_quantity * v_quantity, v_price, v_price * v_component.bundle_quantity * v_quantity);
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
      SELECT COALESCE(array_agg(value::bigint), '{}'::bigint[]) INTO v_option_ids FROM jsonb_array_elements_text(COALESCE(v_line->'modifier_option_ids', '[]'::jsonb));
      SELECT additional_price, option_summary INTO v_addon, v_mod_summary FROM public.resolve_menu_item_modifiers(v_menu_item_id, v_option_ids);
      v_price := v_price + v_addon;
      IF v_mod_summary IS NOT NULL THEN v_item_name := v_base_name || ' · ' || v_mod_summary || CASE WHEN v_size = '' THEN '' ELSE ' (' || v_size || ')' END; END IF;
      INSERT INTO public.order_items(is_takeaway, order_id, menu_item_id, modifier_option_ids, item_name, quantity, unit_price, total_price) VALUES(COALESCE((v_line->>'is_takeaway')::boolean, false), v_new_order_id, v_menu_item_id, v_option_ids, v_item_name, v_quantity, v_price, v_price * v_quantity);
    END IF;
  END LOOP;
  UPDATE public.orders SET status = 'Preparing', updated_at = now() WHERE id = v_new_order_id;
  RETURN QUERY SELECT v_new_order_id, v_new_order_number, v_subtotal;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.current_restaurant_id()
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT CASE
    WHEN public.current_staff_is_super_admin() THEN (
      SELECT workspace.restaurant_id
      FROM public.platform_workspace_sessions AS workspace
      WHERE workspace.user_id = (SELECT auth.uid())
        AND workspace.auth_session_id = NULLIF(auth.jwt() ->> 'session_id', '')::uuid
        AND workspace.expires_at > now()
      LIMIT 1
    )
    ELSE (
      SELECT staff.restaurant_id
      FROM public.staff_members AS staff
      JOIN public.restaurants AS restaurant
        ON restaurant.id = staff.restaurant_id AND restaurant.is_active
      WHERE staff.user_id = (SELECT auth.uid())
      LIMIT 1
    )
  END
$function$
;

CREATE OR REPLACE FUNCTION public.current_staff_can_manage_admins()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT COALESCE((
    SELECT (staff.is_super_admin AND public.current_restaurant_id() IS NOT NULL)
      OR (staff.can_manage_admins AND staff.role = 'admin')
    FROM public.staff_members AS staff
    WHERE staff.user_id = (SELECT auth.uid())
  ), false)
$function$
;

CREATE OR REPLACE FUNCTION public.current_staff_is_super_admin()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT COALESCE((
    SELECT staff.is_super_admin
    FROM public.staff_members AS staff
    WHERE staff.user_id = (SELECT auth.uid())
  ), false)
$function$
;

CREATE OR REPLACE FUNCTION public.current_staff_role()
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT CASE
    WHEN staff.is_super_admin AND public.current_restaurant_id() IS NOT NULL THEN 'admin'
    WHEN staff.is_super_admin THEN 'super_admin'
    WHEN staff.role = 'owner' THEN 'admin'
    ELSE staff.role
  END
  FROM public.staff_members AS staff
  WHERE staff.user_id = (SELECT auth.uid())
  LIMIT 1
$function$
;

CREATE OR REPLACE FUNCTION public.deduct_inventory_after_order_items_insert()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_order_id bigint;
BEGIN
  IF current_setting('app.order_archive_restore', true) = 'true'
     AND (SELECT auth.role()) = 'service_role' THEN RETURN NULL; END IF;
  FOR v_order_id IN
    SELECT DISTINCT inserted_order_item.order_id FROM new_order_items AS inserted_order_item
    WHERE inserted_order_item.order_id IS NOT NULL
  LOOP
    PERFORM public.deduct_inventory_for_order(v_order_id, false);
  END LOOP;
  RETURN NULL;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.deduct_inventory_for_order(p_order_id bigint, p_require_recipe boolean DEFAULT false)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_order_number text;
  v_order_status text;
  v_line record;
  v_requested_variant text;
  v_effective_variant text;
  v_has_recipe boolean;
  v_any_recipe boolean := false;
  v_missing_recipe boolean := false;
  v_requirement record;
  v_quantity_before numeric;
  v_quantity_after numeric;
  v_cost_per_unit numeric;
  v_inventory_name text;
  v_inventory_unit text;
BEGIN
  SELECT restaurant_order.order_number, restaurant_order.status
    INTO v_order_number, v_order_status
  FROM public.orders AS restaurant_order
  WHERE restaurant_order.id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order % was not found.', p_order_id;
  END IF;

  IF v_order_status = 'Cancelled' THEN
    RAISE EXCEPTION 'Cancelled orders cannot deduct inventory.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.inventory_transactions AS transaction_row
    WHERE transaction_row.order_id = p_order_id
      AND transaction_row.transaction_type = 'order_deduction'
  ) THEN
    RETURN 'already_deducted';
  END IF;

  -- If a menu item has at least one recipe, require a matching portion recipe.
  -- Items with no recipes remain valid and simply do not change inventory yet.
  FOR v_line IN
    SELECT order_item.menu_item_id, order_item.item_name
    FROM public.order_items AS order_item
    WHERE order_item.order_id = p_order_id
      AND order_item.menu_item_id IS NOT NULL
    ORDER BY order_item.id
  LOOP
    SELECT EXISTS (
      SELECT 1
      FROM public.recipe_items AS recipe
      WHERE recipe.menu_item_id = v_line.menu_item_id
    ) INTO v_has_recipe;

    IF NOT v_has_recipe THEN
      v_missing_recipe := true;
      CONTINUE;
    END IF;

    v_any_recipe := true;
    v_requested_variant := COALESCE(
      substring(v_line.item_name FROM '\((Small|Medium|Large|XL)\)$'),
      ''
    );

    IF v_requested_variant <> '' AND EXISTS (
      SELECT 1
      FROM public.recipe_items AS recipe
      WHERE recipe.menu_item_id = v_line.menu_item_id
        AND recipe.variant_size = v_requested_variant
    ) THEN
      v_effective_variant := v_requested_variant;
    ELSE
      v_effective_variant := '';
    END IF;

    IF NOT EXISTS (
      SELECT 1
      FROM public.recipe_items AS recipe
      WHERE recipe.menu_item_id = v_line.menu_item_id
        AND recipe.variant_size = v_effective_variant
    ) THEN
      v_missing_recipe := true;
      CONTINUE;
    END IF;
  END LOOP;

  IF p_require_recipe AND v_missing_recipe THEN
    RAISE EXCEPTION 'Inventory was not changed because at least one ordered menu item has no recipe yet.';
  END IF;


  IF p_require_recipe AND NOT v_any_recipe THEN
    RAISE EXCEPTION 'This order has no recipe ingredients configured yet.';
  END IF;

  IF NOT v_any_recipe THEN
    RETURN 'no_recipe';
  END IF;

  FOR v_requirement IN
    WITH order_lines AS (
      SELECT
        order_item.menu_item_id,
        order_item.quantity,
        COALESCE(
          substring(order_item.item_name FROM '\((Small|Medium|Large|XL)\)$'),
          ''
        ) AS requested_variant
      FROM public.order_items AS order_item
      WHERE order_item.order_id = p_order_id
        AND order_item.menu_item_id IS NOT NULL
    ),
    effective_lines AS (
      SELECT
        order_line.menu_item_id,
        order_line.quantity,
        CASE
          WHEN order_line.requested_variant <> '' AND EXISTS (
            SELECT 1
            FROM public.recipe_items AS exact_recipe
            WHERE exact_recipe.menu_item_id = order_line.menu_item_id
              AND exact_recipe.variant_size = order_line.requested_variant
          ) THEN order_line.requested_variant
          ELSE ''
        END AS variant_size
      FROM order_lines AS order_line
    )
    SELECT
      recipe.inventory_item_id,
      sum(recipe.quantity * effective_line.quantity)::numeric AS quantity_to_deduct
    FROM effective_lines AS effective_line
    JOIN public.recipe_items AS recipe
      ON recipe.menu_item_id = effective_line.menu_item_id
     AND recipe.variant_size = effective_line.variant_size
    GROUP BY recipe.inventory_item_id
    ORDER BY recipe.inventory_item_id
  LOOP
    SELECT
      inventory_item.item_name,
      inventory_item.unit,
      inventory_item.quantity,
      inventory_item.cost_per_unit
    INTO
      v_inventory_name,
      v_inventory_unit,
      v_quantity_before,
      v_cost_per_unit
    FROM public.inventory AS inventory_item
    WHERE inventory_item.id = v_requirement.inventory_item_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'An ingredient in the recipe no longer exists in inventory.';
    END IF;

    IF v_quantity_before < v_requirement.quantity_to_deduct THEN
      RAISE EXCEPTION 'Not enough stock for "%": need % %, but only % % is available.',
        v_inventory_name,
        v_requirement.quantity_to_deduct,
        v_inventory_unit,
        v_quantity_before,
        v_inventory_unit;
    END IF;

    v_quantity_after := v_quantity_before - v_requirement.quantity_to_deduct;

    UPDATE public.inventory
    SET quantity = v_quantity_after,
        updated_at = now()
    WHERE id = v_requirement.inventory_item_id;

    INSERT INTO public.inventory_transactions (
      inventory_item_id,
      order_id,
      order_number,
      transaction_type,
      quantity_change,
      quantity_before,
      quantity_after,
      unit_cost,
      reason
    ) VALUES (
      v_requirement.inventory_item_id,
      p_order_id,
      v_order_number,
      'order_deduction',
      -v_requirement.quantity_to_deduct,
      v_quantity_before,
      v_quantity_after,
      v_cost_per_unit,
      'Recipe ingredients used for order ' || v_order_number
    );
  END LOOP;

  IF v_missing_recipe THEN
    RETURN 'recipes_incomplete';
  END IF;

  RETURN 'deducted';
END;
$function$
;

CREATE OR REPLACE FUNCTION public.deduct_inventory_for_ready_or_completed_order(p_order_id bigint, p_require_recipe boolean DEFAULT false)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_order_status text;
BEGIN
  IF public.current_staff_role() NOT IN ('admin', 'kitchen') OR public.current_restaurant_id() IS NULL THEN
    RAISE EXCEPTION 'Only restaurant administrators or kitchen staff can apply recipe deductions.';
  END IF;
  SELECT restaurant_order.status INTO v_order_status
  FROM public.orders AS restaurant_order
  WHERE restaurant_order.id = p_order_id AND restaurant_order.restaurant_id = public.current_restaurant_id()
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Order was not found in this restaurant.'; END IF;
  IF v_order_status NOT IN ('Ready', 'Completed') THEN
    RAISE EXCEPTION 'Inventory can only be deducted when an order is Ready or Completed.';
  END IF;
  RETURN public.deduct_inventory_for_order(p_order_id, p_require_recipe);
END;
$function$
;

CREATE OR REPLACE FUNCTION public.deduct_inventory_for_ready_order(p_order_id bigint, p_require_recipe boolean DEFAULT false)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_order_status text;
BEGIN
  IF public.current_staff_role() NOT IN ('admin', 'kitchen') OR public.current_restaurant_id() IS NULL THEN
    RAISE EXCEPTION 'Only restaurant administrators or kitchen staff can apply recipe deductions.';
  END IF;
  SELECT restaurant_order.status INTO v_order_status
  FROM public.orders AS restaurant_order
  WHERE restaurant_order.id = p_order_id AND restaurant_order.restaurant_id = public.current_restaurant_id()
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Order was not found in this restaurant.'; END IF;
  IF v_order_status <> 'Ready' THEN RAISE EXCEPTION 'Inventory can only be deducted when an order is Ready.'; END IF;
  RETURN public.deduct_inventory_for_order(p_order_id, p_require_recipe);
END;
$function$
;

CREATE OR REPLACE FUNCTION public.deduct_inventory_when_order_ready()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF current_setting('app.order_archive_restore', true) = 'true'
     AND (SELECT auth.role()) = 'service_role' THEN RETURN NEW; END IF;
  PERFORM public.deduct_inventory_for_ready_or_completed_order(NEW.id, false);
  RETURN NEW;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.delete_restaurant_menu_category(p_name text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_restaurant uuid := public.current_restaurant_id();
BEGIN
  IF v_restaurant IS NULL OR public.current_staff_role() IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'Restaurant admin access required';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_restaurant::text, 0));
  IF EXISTS (SELECT 1 FROM public.menu_items WHERE restaurant_id = v_restaurant AND lower(btrim(category)) = lower(btrim(p_name))) THEN
    RAISE EXCEPTION 'Move the items to another category before deleting this category';
  END IF;
  DELETE FROM public.menu_categories WHERE restaurant_id = v_restaurant AND lower(name) = lower(btrim(p_name));
END;
$function$
;

CREATE OR REPLACE FUNCTION public.delete_waiter_assignment_history(p_ids uuid[] DEFAULT NULL::uuid[], p_action text DEFAULT NULL::text, p_waiter_id uuid DEFAULT NULL::uuid, p_table_id bigint DEFAULT NULL::bigint, p_from timestamp with time zone DEFAULT NULL::timestamp with time zone, p_to timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS bigint
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare n bigint;
begin
  with d as (
    delete from public.waiter_assignment_history h
    where (p_ids is null or h.id = any(p_ids))
      and (p_action is null or h.action = p_action)
      and (p_waiter_id is null or h.waiter_id = p_waiter_id)
      and (p_table_id is null or h.table_id = p_table_id)
      and (p_from is null or h.occurred_at >= p_from)
      and (p_to is null or h.occurred_at <= p_to)
    returning 1)
  select count(*) into n from d;
  return n;
end $function$
;

CREATE OR REPLACE FUNCTION public.enforce_inventory_staff_permissions()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
BEGIN
  IF current_setting('app.order_inventory_restoration', true) IS DISTINCT FROM 'on'
     AND public.current_staff_role() IS DISTINCT FROM 'admin'
     AND public.current_staff_role() IS DISTINCT FROM 'kitchen' THEN
    RAISE EXCEPTION 'Only administrators and kitchen/inventory staff can change stock.';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.enforce_inventory_transaction_staff_permissions()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
BEGIN
  IF current_setting('app.order_inventory_restoration', true) IS DISTINCT FROM 'on'
     AND public.current_staff_role() IS DISTINCT FROM 'admin'
     AND public.current_staff_role() IS DISTINCT FROM 'kitchen' THEN
    RAISE EXCEPTION 'Only administrators and kitchen/inventory staff can record stock transactions.';
  END IF;
  NEW.created_by := auth.uid();
  RETURN NEW;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.enforce_purchase_tenant_and_role()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE v_restaurant uuid; v_role text;
BEGIN
  v_restaurant := public.current_restaurant_id();
  v_role := COALESCE(public.current_staff_role(),'');
  IF v_restaurant IS NULL OR v_role NOT IN ('admin','kitchen') THEN
    RAISE EXCEPTION 'Restaurant inventory access is required.';
  END IF;
  IF TG_TABLE_NAME IN ('supplier_payments','purchase_receipt_reversals','purchase_receipt_reversal_items') AND v_role <> 'admin' THEN
    RAISE EXCEPTION 'Only restaurant administrators can manage purchasing finances.';
  END IF;
  IF TG_TABLE_NAME='purchase_orders' AND v_role<>'admin' AND TG_OP='DELETE' THEN
    RAISE EXCEPTION 'Only restaurant administrators can delete purchase orders.';
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF TG_TABLE_NAME = 'suppliers' AND EXISTS (SELECT 1 FROM public.purchase_orders WHERE supplier_id=OLD.id AND restaurant_id=OLD.restaurant_id) THEN
      RAISE EXCEPTION 'Suppliers with purchase history cannot be deleted; deactivate the supplier instead.';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'INSERT' THEN NEW.restaurant_id := v_restaurant;
  ELSIF NEW.restaurant_id IS DISTINCT FROM OLD.restaurant_id OR OLD.restaurant_id IS DISTINCT FROM v_restaurant THEN
    RAISE EXCEPTION 'Records cannot be moved between restaurant workspaces.';
  END IF;
  IF TG_TABLE_NAME='purchase_orders' AND v_role<>'admin' THEN
    IF TG_OP<>'UPDATE' THEN RAISE EXCEPTION 'Kitchen staff may only apply receipt-driven status changes to purchase orders.'; END IF;
    IF v_role<>'kitchen' OR OLD.status NOT IN ('Sent','Partially Received') OR NEW.status NOT IN ('Partially Received','Received')
       OR ROW(NEW.id,NEW.restaurant_id,NEW.supplier_id,NEW.purchase_number,NEW.order_date,NEW.expected_delivery_date,NEW.subtotal,NEW.discount_amount,NEW.tax_amount,NEW.additional_charges,NEW.grand_total,NEW.notes,NEW.created_by,NEW.created_at,NEW.sent_at)
          IS DISTINCT FROM ROW(OLD.id,OLD.restaurant_id,OLD.supplier_id,OLD.purchase_number,OLD.order_date,OLD.expected_delivery_date,OLD.subtotal,OLD.discount_amount,OLD.tax_amount,OLD.additional_charges,OLD.grand_total,OLD.notes,OLD.created_by,OLD.created_at,OLD.sent_at)
       OR NOT EXISTS(SELECT 1 FROM public.purchase_receipts r WHERE r.purchase_order_id=OLD.id AND r.restaurant_id=OLD.restaurant_id AND r.status='Posted') THEN
      RAISE EXCEPTION 'Kitchen staff may only apply receipt-driven status changes to purchase orders.';
    END IF;
  END IF;
  RETURN NEW;
END $function$
;

CREATE OR REPLACE FUNCTION public.enforce_recipe_staff_permissions()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
BEGIN
  IF public.current_staff_role() IS DISTINCT FROM 'admin'
     AND public.current_staff_role() IS DISTINCT FROM 'kitchen' THEN
    RAISE EXCEPTION 'Only administrators and kitchen/inventory staff can edit recipes.';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.enforce_staff_order_permissions()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE v_role text := public.current_staff_role();
BEGIN
  IF v_role IS NULL THEN
    IF auth.role() IN ('anon', 'service_role') AND TG_OP = 'INSERT'
       AND NEW.order_type = 'Dine In' AND NEW.status = 'Pending'
       AND NEW.payment_status = 'Unpaid' AND NEW.payment_method IS NULL
       AND NEW.customer_id IS NULL AND NEW.restaurant_table_id IS NOT NULL
       AND NEW.created_by IS NULL THEN RETURN NEW; END IF;
    IF auth.role() = 'service_role' AND TG_OP = 'UPDATE'
       AND OLD.order_type = 'Dine In'
       AND OLD.status IN ('Pending', 'Preparing', 'Ready', 'Completed')
       AND OLD.payment_status = 'Unpaid'
       AND OLD.created_by IS NULL
       AND OLD.table_session_id IS NOT NULL
       AND EXISTS (SELECT 1 FROM public.table_sessions AS visit WHERE visit.id = OLD.table_session_id AND visit.status = 'active')
       AND (NEW.status = OLD.status OR (OLD.status IN ('Ready', 'Completed') AND NEW.status = 'Pending'))
       AND NEW.payment_status = OLD.payment_status
       AND NEW.created_by IS NULL
       AND NEW.table_session_id = OLD.table_session_id
       AND (to_jsonb(NEW) - ARRAY['subtotal', 'total_amount', 'updated_at', 'status', 'estimated_minutes', 'ready_at'])
         IS NOT DISTINCT FROM (to_jsonb(OLD) - ARRAY['subtotal', 'total_amount', 'updated_at', 'status', 'estimated_minutes', 'ready_at'])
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
       OR NEW.payment_method NOT IN ('Cash', 'Card', 'Online') OR NEW.customer_id IS NOT NULL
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
       AND OLD.payment_status = 'Unpaid' AND OLD.created_by IS NULL AND OLD.restaurant_table_id IS NOT NULL
       AND NEW.status = 'Cancelled'
       AND (to_jsonb(NEW) - ARRAY['status', 'updated_at']) IS NOT DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'updated_at']) THEN RETURN NEW; END IF;
    IF OLD.order_type = 'Dine In' AND OLD.status = 'Pending'
       AND (OLD.created_by IS NULL OR OLD.created_by = auth.uid())
       AND NEW.status = 'Preparing'
       AND (to_jsonb(NEW) - ARRAY['status', 'updated_at']) IS NOT DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'updated_at']) THEN RETURN NEW; END IF;
    RAISE EXCEPTION 'Waiters can only approve or cancel a pending guest QR order.';
  END IF;
  IF TG_OP = 'UPDATE' AND v_role = 'cashier' AND OLD.status = 'Preparing' AND NEW.status = 'Completed' THEN
    IF OLD.created_by = auth.uid()
       AND (to_jsonb(NEW) - ARRAY['status', 'updated_at']) IS NOT DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'updated_at'])
       AND EXISTS (SELECT 1 FROM public.offline_bill_sync AS s WHERE s.order_id = OLD.id) THEN RETURN NEW; END IF;
  END IF;
  IF TG_OP = 'UPDATE' AND v_role = 'cashier' AND OLD.payment_status = 'Unpaid' THEN -- cashier-method
    IF NEW.payment_status IN ('Paid', 'Unpaid') AND NEW.payment_method IN ('Cash', 'Card', 'Online')
       AND (to_jsonb(NEW) - ARRAY['payment_method', 'payment_status', 'updated_at'])
         IS NOT DISTINCT FROM (to_jsonb(OLD) - ARRAY['payment_method', 'payment_status', 'updated_at'])
       THEN RETURN NEW; END IF;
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
$function$
;

CREATE OR REPLACE FUNCTION public.enforce_waiter_order_item_prices()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
DECLARE
  v_role text := public.current_staff_role(); v_order public.orders; v_menu public.menu_items;
  v_deal public.menu_deals; v_bundle_quantity integer; v_variant text; v_expected_name text; v_expected_price numeric;
  v_modifier_price numeric; v_modifier_summary text;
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
    IF v_role IS NULL AND auth.role() IN ('anon', 'service_role') AND TG_OP = 'INSERT' THEN
      IF v_order.status IN ('Pending', 'Preparing') AND v_order.payment_status = 'Unpaid' AND v_order.order_type = 'Dine In'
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
    IF v_order.status IN ('Pending', 'Preparing') AND v_order.payment_status = 'Unpaid' AND v_order.order_type = 'Dine In'
       AND v_order.created_by IS NULL AND v_order.restaurant_table_id IS NOT NULL AND v_order.table_session_id IS NOT NULL
       AND EXISTS (SELECT 1 FROM public.table_sessions AS visit WHERE visit.id = v_order.table_session_id AND visit.status = 'active') AND v_menu.is_available THEN
      v_variant := COALESCE(substring(NEW.item_name FROM '\((Small|Medium|Large|XL)\)'), '');
      v_expected_name := v_menu.name; v_expected_price := v_menu.price;
      CASE v_variant
        WHEN '' THEN NULL;
        WHEN 'Small' THEN v_expected_name := v_menu.name || ' (Small)';
        WHEN 'Medium' THEN v_expected_price := v_menu.price_medium; v_expected_name := v_menu.name || ' (Medium)';
        WHEN 'Large' THEN v_expected_price := v_menu.price_large; v_expected_name := v_menu.name || ' (Large)';
        WHEN 'XL' THEN v_expected_price := v_menu.price_xl; v_expected_name := v_menu.name || ' (XL)';
      END CASE;
      v_expected_price := round(v_expected_price * (100 - v_menu.discount_percentage) / 100, 2);
      SELECT additional_price, option_summary INTO v_modifier_price, v_modifier_summary FROM public.resolve_menu_item_modifiers(v_menu.id, NEW.modifier_option_ids);
      v_expected_price := v_expected_price + v_modifier_price;
      IF v_modifier_summary IS NOT NULL THEN v_expected_name := v_menu.name || ' · ' || v_modifier_summary || CASE WHEN v_variant = '' THEN '' ELSE ' (' || v_variant || ')' END; END IF;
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
  v_variant := COALESCE(substring(NEW.item_name FROM '\((Small|Medium|Large|XL)\)'), '');
  v_expected_name := v_menu.name; v_expected_price := v_menu.price;
  CASE v_variant
    WHEN '' THEN NULL;
    WHEN 'Small' THEN v_expected_name := v_menu.name || ' (Small)';
    WHEN 'Medium' THEN v_expected_price := v_menu.price_medium; v_expected_name := v_menu.name || ' (Medium)';
    WHEN 'Large' THEN v_expected_price := v_menu.price_large; v_expected_name := v_menu.name || ' (Large)';
    WHEN 'XL' THEN v_expected_price := v_menu.price_xl; v_expected_name := v_menu.name || ' (XL)';
  END CASE;
  v_expected_price := round(v_expected_price * (100 - v_menu.discount_percentage) / 100, 2);
  SELECT additional_price, option_summary INTO v_modifier_price, v_modifier_summary FROM public.resolve_menu_item_modifiers(v_menu.id, NEW.modifier_option_ids);
  v_expected_price := v_expected_price + v_modifier_price;
  IF v_modifier_summary IS NOT NULL THEN v_expected_name := v_menu.name || ' · ' || v_modifier_summary || CASE WHEN v_variant = '' THEN '' ELSE ' (' || v_variant || ')' END; END IF;
  IF NEW.item_name IS DISTINCT FROM v_expected_name OR NEW.unit_price IS DISTINCT FROM v_expected_price OR NEW.total_price IS DISTINCT FROM v_expected_price * NEW.quantity THEN RAISE EXCEPTION 'Order item prices must match the current menu price after discount.'; END IF;
  RETURN NEW;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.ensure_table_session_for_order()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_session_id uuid;
BEGIN
  IF current_setting('app.order_archive_restore', true) = 'true'
     AND (SELECT auth.role()) = 'service_role' THEN RETURN NEW; END IF;
  IF NEW.order_type <> 'Dine In' OR NEW.restaurant_table_id IS NULL THEN RETURN NEW; END IF;
  PERFORM 1 FROM public.restaurant_tables WHERE id = NEW.restaurant_table_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'That table no longer exists.'; END IF;
  SELECT id INTO v_session_id FROM public.table_sessions
  WHERE restaurant_table_id = NEW.restaurant_table_id AND status = 'active' FOR UPDATE;
  IF v_session_id IS NULL THEN
    INSERT INTO public.table_sessions (restaurant_table_id) VALUES (NEW.restaurant_table_id)
    ON CONFLICT (restaurant_table_id) WHERE status = 'active' DO NOTHING RETURNING id INTO v_session_id;
    IF v_session_id IS NULL THEN
      SELECT id INTO v_session_id FROM public.table_sessions
      WHERE restaurant_table_id = NEW.restaurant_table_id AND status = 'active' FOR UPDATE;
    END IF;
  END IF;
  NEW.table_session_id := v_session_id;
  RETURN NEW;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.fail_order_archive_run(p_archive_id uuid, p_lock_token uuid, p_message text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF (SELECT auth.role()) <> 'service_role' THEN RAISE EXCEPTION 'Archive worker access required.'; END IF;
  UPDATE public.order_archive_runs
  SET status = 'failed', failure_message = left(p_message, 4000),
      lock_token = NULL, lock_expires_at = NULL, updated_at = now()
  WHERE id = p_archive_id AND lock_token = p_lock_token;
  IF FOUND THEN
    INSERT INTO public.order_archive_events(archive_id, restaurant_id, action, details)
    SELECT id, restaurant_id, 'archive_failed', jsonb_build_object('message', left(p_message, 4000))
    FROM public.order_archive_runs WHERE id = p_archive_id;
    UPDATE public.order_archive_period_locks lock_row
    SET lock_token = NULL, lock_expires_at = NULL, updated_at = now()
    FROM public.order_archive_runs run
    WHERE run.id = p_archive_id AND lock_row.restaurant_id = run.restaurant_id
      AND lock_row.period_start = run.period_start AND lock_row.period_end = run.period_end
      AND lock_row.lock_token = p_lock_token;
  END IF;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.finalize_order_archive(p_archive_id uuid, p_lock_token uuid, p_order_ids bigint[])
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_run public.order_archive_runs;
  v_order_id bigint;
  v_archive public.archived_orders;
  v_order public.orders;
  v_item_count integer;
  v_deleted integer := 0;
BEGIN
  IF (SELECT auth.role()) <> 'service_role' THEN RAISE EXCEPTION 'Archive worker access required.'; END IF;
  SELECT * INTO v_run FROM public.order_archive_runs
  WHERE id = p_archive_id AND lock_token = p_lock_token FOR UPDATE;
  IF NOT FOUND OR v_run.status <> 'verified' OR v_run.verified_at IS NULL
     OR v_run.zip_sha256 IS NULL OR v_run.zip_bytes <= 0 THEN
    RAISE EXCEPTION 'Only a verified archive with the active lock may remove source orders.';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.order_archive_period_locks AS period_lock
    WHERE period_lock.restaurant_id = v_run.restaurant_id
      AND period_lock.period_start = v_run.period_start
      AND period_lock.period_end = v_run.period_end
      AND period_lock.lock_token = p_lock_token AND period_lock.lock_expires_at > now()
  ) THEN RAISE EXCEPTION 'Archive period lock expired before source deletion.'; END IF;
  IF COALESCE(array_length(p_order_ids, 1), 0) = 0 THEN
    RAISE EXCEPTION 'No source orders were provided for deletion.';
  END IF;
  IF (SELECT count(DISTINCT x) FROM unnest(p_order_ids) AS ids(x)) <> array_length(p_order_ids, 1) THEN
    RAISE EXCEPTION 'Duplicate source order IDs were provided.';
  END IF;

  FOREACH v_order_id IN ARRAY p_order_ids LOOP
    SELECT * INTO v_archive FROM public.archived_orders
    WHERE archive_id = p_archive_id AND restaurant_id = v_run.restaurant_id AND order_id = v_order_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Verified archive is missing order %.', v_order_id; END IF;
    SELECT * INTO v_order FROM public.orders WHERE id = v_order_id FOR UPDATE;
    IF NOT FOUND OR v_order.restaurant_id IS DISTINCT FROM v_run.restaurant_id
       OR v_order.status NOT IN ('Completed', 'Cancelled')
       OR v_order.created_at >= v_run.cutoff_at
       OR to_jsonb(v_order) IS DISTINCT FROM v_archive.order_snapshot THEN
      RAISE EXCEPTION 'Order % changed or is no longer eligible; nothing was deleted.', v_order_id;
    END IF;
    SELECT count(*)::integer INTO v_item_count FROM public.order_items WHERE order_id = v_order_id;
    IF v_item_count <> jsonb_array_length(v_archive.order_items_snapshot)
       OR COALESCE((SELECT jsonb_agg(to_jsonb(i) ORDER BY i.id)
                    FROM public.order_items AS i WHERE i.order_id = v_order_id), '[]'::jsonb)
          IS DISTINCT FROM v_archive.order_items_snapshot THEN
      RAISE EXCEPTION 'Order items for order % do not match the verified snapshot.', v_order_id;
    END IF;
  END LOOP;

  -- This trusted server-only flag is additionally guarded by auth.role() in the
  -- trigger functions, so authenticated restaurant users cannot suppress effects.
  PERFORM set_config('app.order_archive_operation', 'true', true);
  DELETE FROM public.order_items WHERE order_id = ANY(p_order_ids);
  DELETE FROM public.orders WHERE id = ANY(p_order_ids) AND restaurant_id = v_run.restaurant_id;
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  IF v_deleted <> array_length(p_order_ids, 1) THEN
    RAISE EXCEPTION 'Only % of % source orders were removed.', v_deleted, array_length(p_order_ids, 1);
  END IF;
  UPDATE public.archived_orders SET source_removed_at = now()
  WHERE archive_id = p_archive_id AND restaurant_id = v_run.restaurant_id AND order_id = ANY(p_order_ids);

  UPDATE public.order_archive_runs AS run
  SET status = 'complete', lock_token = NULL, lock_expires_at = NULL,
      completed_at = now(), updated_at = now(), failure_message = NULL,
      order_count = (SELECT count(*)::integer FROM public.archived_orders WHERE archive_id = p_archive_id),
      order_item_count = (SELECT COALESCE(sum(jsonb_array_length(order_items_snapshot)), 0)::integer
                          FROM public.archived_orders WHERE archive_id = p_archive_id)
  WHERE run.id = p_archive_id;
  INSERT INTO public.order_archive_events(archive_id, restaurant_id, action, details)
  VALUES (p_archive_id, v_run.restaurant_id, 'source_orders_archived',
          jsonb_build_object('deleted_orders', v_deleted, 'order_ids', p_order_ids));
  UPDATE public.order_archive_period_locks
  SET lock_token = NULL, lock_expires_at = NULL, updated_at = now()
  WHERE restaurant_id = v_run.restaurant_id AND period_start = v_run.period_start
    AND period_end = v_run.period_end AND lock_token = p_lock_token;
  RETURN v_deleted;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.guest_active_order_for_session(p_qr_token uuid, p_session_token uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_table_id bigint; v_session_id uuid; v_order public.orders;
BEGIN
  SELECT restaurant_table.id, table_session.id INTO v_table_id, v_session_id
  FROM public.restaurant_tables AS restaurant_table
  JOIN public.table_sessions AS table_session ON table_session.restaurant_table_id = restaurant_table.id
  WHERE restaurant_table.qr_token = p_qr_token
    AND table_session.session_token = p_session_token
    AND table_session.status = 'active';
  IF v_session_id IS NULL THEN RAISE EXCEPTION 'This table visit has ended. Scan the table QR again to start a new visit.'; END IF;
  SELECT * INTO v_order FROM public.orders
  WHERE table_session_id = v_session_id AND status IN ('Pending', 'Preparing', 'Ready')
  ORDER BY created_at DESC, id DESC LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN jsonb_build_object(
    'order_number', v_order.order_number, 'status', v_order.status,
    'created_at', v_order.created_at, 'estimated_minutes', v_order.estimated_minutes,
    'ready_at', v_order.ready_at,
    'can_cancel', v_order.created_by IS NULL AND v_order.status = 'Pending' AND v_order.payment_status = 'Unpaid'
  );
END;
$function$
;

CREATE OR REPLACE FUNCTION public.guest_active_table_order(p_qr_token uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_table_id bigint; v_order public.orders;
BEGIN
  SELECT id INTO v_table_id FROM public.restaurant_tables WHERE qr_token = p_qr_token;
  IF v_table_id IS NULL THEN RAISE EXCEPTION 'This table QR code is not valid.'; END IF;
  SELECT * INTO v_order FROM public.orders
  WHERE restaurant_table_id = v_table_id AND status IN ('Pending', 'Preparing', 'Ready')
  ORDER BY created_at DESC, id DESC LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN jsonb_build_object(
    'order_number', v_order.order_number, 'status', v_order.status,
    'created_at', v_order.created_at, 'estimated_minutes', v_order.estimated_minutes,
    'ready_at', v_order.ready_at,
    'can_cancel', v_order.created_by IS NULL AND v_order.status = 'Pending' AND v_order.payment_status = 'Unpaid'
  );
END;
$function$
;

CREATE OR REPLACE FUNCTION public.guest_menu_for_qr(p_qr_token uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_table public.restaurant_tables; v_items jsonb;
BEGIN
  SELECT * INTO v_table FROM public.restaurant_tables WHERE qr_token = p_qr_token;
  IF NOT FOUND THEN RAISE EXCEPTION 'This table QR code is not valid.'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.restaurants WHERE id = v_table.restaurant_id AND is_active) THEN
    RAISE EXCEPTION 'This restaurant is currently unavailable.';
  END IF;
  SELECT COALESCE(jsonb_agg(to_jsonb(m) - 'restaurant_id' ORDER BY m.category, m.name), '[]'::jsonb)
  INTO v_items FROM public.menu_items m
  WHERE m.restaurant_id = v_table.restaurant_id;
  RETURN jsonb_build_object('table', jsonb_build_object('id', v_table.id, 'name', v_table.table_number), 'items', v_items);
END;
$function$
;

CREATE OR REPLACE FUNCTION public.guest_menu_for_session(p_qr_token uuid, p_session_token uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_session_id uuid;
BEGIN
  SELECT table_session.id INTO v_session_id
  FROM public.table_sessions AS table_session
  JOIN public.restaurant_tables AS restaurant_table ON restaurant_table.id = table_session.restaurant_table_id
  WHERE restaurant_table.qr_token = p_qr_token
    AND table_session.session_token = p_session_token
    AND table_session.status = 'active';
  IF v_session_id IS NULL THEN RAISE EXCEPTION 'This table visit has ended. Scan the table QR again to start a new visit.'; END IF;
  RETURN public.guest_menu_for_qr(p_qr_token);
END;
$function$
;

CREATE OR REPLACE FUNCTION public.guest_order_status(p_qr_token uuid, p_order_number text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_table_id bigint; v_order public.orders;
BEGIN
  SELECT id INTO v_table_id FROM public.restaurant_tables WHERE qr_token = p_qr_token;
  IF v_table_id IS NULL THEN RAISE EXCEPTION 'This table QR code is not valid.'; END IF;
  SELECT * INTO v_order FROM public.orders WHERE restaurant_table_id = v_table_id AND order_number = p_order_number;
  IF NOT FOUND THEN RAISE EXCEPTION 'Order not found for this table.'; END IF;
  RETURN jsonb_build_object(
    'order_number', v_order.order_number, 'status', v_order.status,
    'created_at', v_order.created_at, 'estimated_minutes', v_order.estimated_minutes,
    'ready_at', v_order.ready_at,
    'can_cancel', v_order.created_by IS NULL AND v_order.status = 'Pending' AND v_order.payment_status = 'Unpaid'
  );
END;
$function$
;

CREATE OR REPLACE FUNCTION public.guest_order_status_for_session(p_qr_token uuid, p_session_token uuid, p_order_number text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_session_id uuid; v_order public.orders;
BEGIN
  SELECT table_session.id INTO v_session_id
  FROM public.table_sessions AS table_session
  JOIN public.restaurant_tables AS restaurant_table ON restaurant_table.id = table_session.restaurant_table_id
  WHERE restaurant_table.qr_token = p_qr_token
    AND table_session.session_token = p_session_token
    AND table_session.status = 'active';
  IF v_session_id IS NULL THEN RAISE EXCEPTION 'This table visit has ended. Scan the table QR again to start a new visit.'; END IF;
  SELECT * INTO v_order FROM public.orders
  WHERE table_session_id = v_session_id AND order_number = p_order_number;
  IF NOT FOUND THEN RAISE EXCEPTION 'Order not found for this table visit.'; END IF;
  RETURN jsonb_build_object(
    'order_number', v_order.order_number, 'status', v_order.status,
    'created_at', v_order.created_at, 'estimated_minutes', v_order.estimated_minutes,
    'ready_at', v_order.ready_at,
    'can_cancel', v_order.created_by IS NULL AND v_order.status = 'Pending' AND v_order.payment_status = 'Unpaid'
  );
END;
$function$
;

CREATE OR REPLACE FUNCTION public.guest_table_pin_for_session(p_qr_token uuid, p_session_token uuid, p_visitor_token uuid)
 RETURNS TABLE(join_pin text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  RETURN QUERY
  SELECT ts.join_pin
  FROM public.table_sessions AS ts
  JOIN public.restaurant_tables AS rt ON rt.id = ts.restaurant_table_id
  JOIN public.table_session_visitors AS v ON v.session_id = ts.id
  WHERE rt.qr_token = p_qr_token
    AND ts.session_token = p_session_token
    AND ts.status = 'active'
    AND v.visitor_token = p_visitor_token
    AND ts.join_pin IS NOT NULL;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.join_guest_table_session(p_qr_token uuid, p_visitor_token uuid, p_pin text)
 RETURNS TABLE(status text, session_token uuid, table_name text, attempts_left integer, retry_after_seconds integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_table public.restaurant_tables;
  v_session public.table_sessions;
  v_attempts integer;
BEGIN
  IF p_visitor_token IS NULL THEN RAISE EXCEPTION 'Missing visitor id.'; END IF;

  SELECT * INTO v_table
  FROM public.restaurant_tables
  WHERE qr_token = p_qr_token
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'This table QR code is not valid.'; END IF;

  SELECT * INTO v_session
  FROM public.table_sessions AS ts
  WHERE ts.restaurant_table_id = v_table.id AND ts.status = 'active'
  FOR UPDATE;

  IF v_session.id IS NULL THEN
    RETURN QUERY SELECT 'no_visit'::text, NULL::uuid, v_table.table_number, 0, 0;
    RETURN;
  END IF;

  -- A device that already belongs to the visit never needs the PIN.
  IF EXISTS (
    SELECT 1 FROM public.table_session_visitors AS v
    WHERE v.session_id = v_session.id AND v.visitor_token = p_visitor_token
  ) THEN
    RETURN QUERY SELECT 'joined'::text, v_session.session_token, v_table.table_number, 5, 0;
    RETURN;
  END IF;

  IF v_session.pin_locked_until IS NOT NULL AND v_session.pin_locked_until > now() THEN
    RETURN QUERY SELECT 'locked'::text, NULL::uuid, v_table.table_number, 0,
      GREATEST(1, CEIL(EXTRACT(EPOCH FROM (v_session.pin_locked_until - now()))))::integer;
    RETURN;
  END IF;

  IF v_session.join_pin IS NOT NULL
     AND p_pin IS NOT NULL
     AND p_pin ~ '^[0-9]{4}$'
     AND encode(sha256(convert_to(p_pin, 'UTF8')), 'hex') = encode(sha256(convert_to(v_session.join_pin, 'UTF8')), 'hex') THEN
    INSERT INTO public.table_session_visitors (session_id, visitor_token)
    VALUES (v_session.id, p_visitor_token)
    ON CONFLICT DO NOTHING;
    UPDATE public.table_sessions AS ts
    SET pin_failed_attempts = 0, pin_locked_until = NULL
    WHERE ts.id = v_session.id;
    RETURN QUERY SELECT 'joined'::text, v_session.session_token, v_table.table_number, 5, 0;
    RETURN;
  END IF;

  v_attempts := COALESCE(v_session.pin_failed_attempts, 0) + 1;
  IF v_attempts >= 5 THEN
    UPDATE public.table_sessions AS ts
    SET pin_failed_attempts = 0, pin_locked_until = now() + interval '10 minutes'
    WHERE ts.id = v_session.id;
    RETURN QUERY SELECT 'locked'::text, NULL::uuid, v_table.table_number, 0, 600;
  ELSE
    UPDATE public.table_sessions AS ts
    SET pin_failed_attempts = v_attempts
    WHERE ts.id = v_session.id;
    RETURN QUERY SELECT 'wrong_pin'::text, NULL::uuid, v_table.table_number, 5 - v_attempts, 0;
  END IF;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.kitchen_order_item_times_for_app()
 RETURNS TABLE(id bigint, order_id bigint, created_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF public.current_staff_role() IS DISTINCT FROM 'kitchen' THEN
    RAISE EXCEPTION 'This view is only available to kitchen staff.';
  END IF;
  RETURN QUERY
  SELECT item.id, item.order_id, item.created_at
  FROM public.order_items AS item
  JOIN public.orders AS o
    ON o.id = item.order_id
   AND o.restaurant_id = public.current_restaurant_id()
  WHERE item.restaurant_id = public.current_restaurant_id()
    AND (o.status::text NOT IN ('Completed', 'Cancelled')
      OR EXISTS (SELECT 1 FROM public.order_items AS recent
                 WHERE recent.order_id = o.id
                   AND recent.created_at > now() - interval '48 hours'))
  ORDER BY item.order_id DESC, item.id;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.kitchen_order_items_for_app()
 RETURNS TABLE(id bigint, order_id bigint, menu_item_id bigint, item_name text, quantity integer, is_takeaway boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF public.current_staff_role() IS DISTINCT FROM 'kitchen' THEN RAISE EXCEPTION 'This view is only available to kitchen staff.'; END IF;
  RETURN QUERY SELECT item.id, item.order_id, item.menu_item_id, item.item_name, item.quantity, item.is_takeaway
  FROM public.order_items item
  JOIN public.orders o ON o.id = item.order_id AND o.restaurant_id = public.current_restaurant_id()
  WHERE item.restaurant_id = public.current_restaurant_id()
  ORDER BY item.order_id, item.id;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.kitchen_order_ready_marks_for_app()
 RETURNS TABLE(order_id bigint, marked_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF public.current_staff_role() IS DISTINCT FROM 'kitchen' THEN
    RAISE EXCEPTION 'This view is only available to kitchen staff.';
  END IF;
  RETURN QUERY
  SELECT mark.order_id, max(mark.marked_at)
  FROM public.order_ready_marks AS mark
  JOIN public.orders AS o
    ON o.id = mark.order_id
   AND o.restaurant_id = public.current_restaurant_id()
  WHERE mark.restaurant_id = public.current_restaurant_id()
    AND (o.status::text NOT IN ('Completed', 'Cancelled')
      OR mark.marked_at > now() - interval '48 hours')
  GROUP BY mark.order_id
  ORDER BY mark.order_id DESC;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.kitchen_orders_for_app()
 RETURNS TABLE(id bigint, order_number text, order_type text, status text, restaurant_table_id bigint, created_at timestamp with time zone, updated_at timestamp with time zone, notes text, estimated_minutes integer, ready_at timestamp with time zone, table_session_id uuid)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF public.current_staff_role() IS DISTINCT FROM 'kitchen' THEN RAISE EXCEPTION 'This view is only available to kitchen staff.'; END IF;
  RETURN QUERY SELECT o.id, o.order_number, o.order_type, o.status, o.restaurant_table_id,
    o.created_at, o.updated_at, o.notes, o.estimated_minutes, o.ready_at, o.table_session_id
  FROM public.orders o WHERE o.restaurant_id = public.current_restaurant_id()
  ORDER BY o.created_at DESC;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.mark_order_archive_verified(p_archive_id uuid, p_lock_token uuid, p_manifest jsonb, p_order_count integer, p_item_count integer, p_zip_bytes bigint, p_zip_sha256 text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF (SELECT auth.role()) <> 'service_role' THEN RAISE EXCEPTION 'Archive worker access required.'; END IF;
  IF p_order_count < 0 OR p_item_count < 0 OR p_zip_bytes <= 0
     OR p_zip_sha256 !~ '^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'Archive verification metadata is invalid.'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.order_archive_runs AS run
    JOIN public.order_archive_period_locks AS period_lock
      ON period_lock.restaurant_id = run.restaurant_id
     AND period_lock.period_start = run.period_start
     AND period_lock.period_end = run.period_end
    WHERE run.id = p_archive_id AND run.lock_token = p_lock_token
      AND period_lock.lock_token = p_lock_token AND period_lock.lock_expires_at > now()
  ) THEN RAISE EXCEPTION 'Archive period lock expired before ZIP verification.'; END IF;
  UPDATE public.order_archive_runs
  SET status = 'verified', manifest = p_manifest, order_count = p_order_count,
      order_item_count = p_item_count, zip_bytes = p_zip_bytes,
      zip_sha256 = p_zip_sha256, verified_at = now(), updated_at = now()
  WHERE id = p_archive_id AND lock_token = p_lock_token;
  IF NOT FOUND THEN RAISE EXCEPTION 'Archive run lock was lost before verification.'; END IF;
  INSERT INTO public.order_archive_events(archive_id, restaurant_id, action, details)
  SELECT id, restaurant_id, 'archive_verified', jsonb_build_object(
    'order_count', p_order_count, 'order_item_count', p_item_count,
    'zip_bytes', p_zip_bytes, 'sha256', p_zip_sha256
  ) FROM public.order_archive_runs WHERE id = p_archive_id;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.menu_deal_total(p_deal_id bigint, p_quantity integer)
 RETURNS numeric
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_total numeric; v_deal_restaurant uuid;
BEGIN
  IF p_quantity IS NULL OR p_quantity < 1 OR p_quantity > 20 THEN
    RAISE EXCEPTION 'Deal quantity must be from 1 to 20.';
  END IF;
  SELECT restaurant_id INTO v_deal_restaurant
  FROM public.menu_deals WHERE id = p_deal_id AND is_available;
  IF v_deal_restaurant IS NULL THEN RAISE EXCEPTION 'This deal is unavailable.'; END IF;
  IF auth.role() = 'authenticated'
     AND v_deal_restaurant IS DISTINCT FROM public.current_restaurant_id() THEN
    RAISE EXCEPTION 'This deal is not available in this restaurant.';
  END IF;
  SELECT sum(round(menu_item.price * (100 - deal.discount_percentage) / 100, 2) * deal_item.quantity) * p_quantity
    INTO v_total
  FROM public.menu_deals AS deal
  JOIN public.menu_deal_items AS deal_item ON deal_item.deal_id = deal.id
  JOIN public.menu_items AS menu_item ON menu_item.id = deal_item.menu_item_id AND menu_item.is_available
  WHERE deal.id = p_deal_id AND deal.restaurant_id = v_deal_restaurant AND deal.is_available
    AND (SELECT count(*) FROM public.menu_deal_items AS all_items WHERE all_items.deal_id = deal.id)
      = (SELECT count(*) FROM public.menu_deal_items AS available_items JOIN public.menu_items AS available_menu ON available_menu.id = available_items.menu_item_id AND available_menu.is_available WHERE available_items.deal_id = deal.id);
  IF v_total IS NULL THEN RAISE EXCEPTION 'This deal is unavailable or contains unavailable menu items.'; END IF;
  RETURN v_total;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.next_purchase_number(p_restaurant_id uuid, p_order_date date)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_number bigint;
BEGIN
  IF p_restaurant_id IS DISTINCT FROM public.current_restaurant_id()
     OR public.current_staff_role() IS DISTINCT FROM 'admin' THEN RAISE EXCEPTION 'Administrator access for the selected restaurant is required.'; END IF;
  INSERT INTO public.purchase_number_counters(restaurant_id,purchase_date,last_number)
  VALUES(p_restaurant_id,p_order_date,1)
  ON CONFLICT (restaurant_id,purchase_date) DO UPDATE SET last_number=public.purchase_number_counters.last_number+1
  RETURNING last_number INTO v_number;
  RETURN 'PO-' || to_char(p_order_date,'YYYYMMDD') || '-' || lpad(v_number::text,4,'0');
END $function$
;

CREATE OR REPLACE FUNCTION public.occupy_table_for_dine_in_order()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_role text := public.current_staff_role();
BEGIN
  IF NEW.order_type = 'Dine In' AND NEW.restaurant_table_id IS NOT NULL THEN
    IF v_role = 'waiter' THEN
      UPDATE public.restaurant_tables
      SET status = 'Occupied', updated_at = now()
      WHERE id = NEW.restaurant_table_id AND status IN ('Available', 'Occupied');
    ELSE
      UPDATE public.restaurant_tables
      SET status = 'Occupied', updated_at = now()
      WHERE id = NEW.restaurant_table_id;
    END IF;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'That table is no longer available. Refresh the table list and choose another.';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.place_guest_qr_order(p_qr_token uuid, p_items jsonb, p_latitude double precision, p_longitude double precision)
 RETURNS TABLE(order_id bigint, order_number text, total numeric)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_table public.restaurant_tables; v_settings public.restaurant_settings; v_entry jsonb; v_item public.menu_items;
  v_qty integer; v_deal_id bigint; v_size text; v_price numeric; v_item_name text; v_total numeric := 0;
  v_new_id bigint; v_new_number text; v_lat_delta double precision; v_lon_delta double precision;
  v_haversine double precision; v_distance_m double precision; v_component record;
  v_option_ids bigint[]; v_addon numeric; v_mod_summary text;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Guest orders must be processed by the restaurant server.'; END IF;
  SELECT * INTO v_table FROM public.restaurant_tables WHERE qr_token = p_qr_token FOR UPDATE; IF NOT FOUND THEN RAISE EXCEPTION 'This table QR code is not valid.'; END IF; IF NOT EXISTS (SELECT 1 FROM public.restaurants WHERE id = v_table.restaurant_id AND is_active) THEN RAISE EXCEPTION 'This restaurant is currently unavailable.'; END IF; SELECT * INTO v_settings FROM public.restaurant_settings WHERE restaurant_id = v_table.restaurant_id;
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
    IF NULLIF(v_entry->>'deal_id', '') IS NOT NULL THEN IF NOT EXISTS (SELECT 1 FROM public.menu_deals d WHERE d.id = (v_entry->>'deal_id')::bigint AND d.restaurant_id = v_table.restaurant_id AND d.is_available) THEN RAISE EXCEPTION 'This deal is unavailable.'; END IF;
      v_total := v_total + public.menu_deal_total((v_entry->>'deal_id')::bigint, v_qty);
    ELSE
      SELECT * INTO v_item FROM public.menu_items WHERE id = (v_entry->>'menu_item_id')::bigint AND restaurant_id = v_table.restaurant_id AND is_available;
      IF NOT FOUND THEN RAISE EXCEPTION 'A selected dish is not available.'; END IF;
      v_size := COALESCE(NULLIF(v_entry->>'size', ''), ''); v_price := v_item.price;
      IF v_size = 'Medium' THEN v_price := v_item.price_medium; ELSIF v_size = 'Large' THEN v_price := v_item.price_large; ELSIF v_size = 'XL' THEN v_price := v_item.price_xl; END IF;
      IF v_size NOT IN ('', 'Small', 'Medium', 'Large', 'XL') OR v_price IS NULL OR v_price <= 0 THEN RAISE EXCEPTION 'The selected size is not available for %.', v_item.name; END IF;
      v_price := round(v_price * (100 - v_item.discount_percentage) / 100, 2);
      SELECT COALESCE(array_agg(value::bigint),'{}'::bigint[]) INTO v_option_ids FROM jsonb_array_elements_text(COALESCE(v_entry->'modifier_option_ids','[]'::jsonb));
      SELECT additional_price, option_summary INTO v_addon, v_mod_summary FROM public.resolve_menu_item_modifiers(v_item.id,v_option_ids);
      v_total := v_total + (v_price + v_addon) * v_qty;
    END IF;
  END LOOP;
  v_new_number := 'QR-' || to_char(clock_timestamp(), 'YYMMDDHH24MISS') || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 4);
  INSERT INTO public.orders(order_number, customer_name, order_type, status, payment_method, payment_status, subtotal, tax, discount, total_amount, restaurant_table_id)
  VALUES(v_new_number, 'Table ' || v_table.table_number, 'Dine In', 'Pending', NULL, 'Unpaid', v_total, 0, 0, v_total, v_table.id)
  RETURNING id, orders.order_number INTO v_new_id, v_new_number;
  FOR v_entry IN SELECT value FROM jsonb_array_elements(p_items) LOOP
    v_qty := (v_entry->>'quantity')::integer;
    IF NULLIF(v_entry->>'deal_id', '') IS NOT NULL THEN IF NOT EXISTS (SELECT 1 FROM public.menu_deals d WHERE d.id = (v_entry->>'deal_id')::bigint AND d.restaurant_id = v_table.restaurant_id AND d.is_available) THEN RAISE EXCEPTION 'This deal is unavailable.'; END IF;
      v_deal_id := (v_entry->>'deal_id')::bigint; PERFORM public.menu_deal_total(v_deal_id, v_qty);
      FOR v_component IN SELECT deal.name AS deal_name, deal.discount_percentage, menu_item.id AS item_id, menu_item.name AS item_name, menu_item.price, deal_item.quantity AS bundle_quantity
        FROM public.menu_deals AS deal JOIN public.menu_deal_items AS deal_item ON deal_item.deal_id = deal.id JOIN public.menu_items AS menu_item ON menu_item.id = deal_item.menu_item_id AND menu_item.is_available
        WHERE deal.id = v_deal_id AND deal.restaurant_id = v_table.restaurant_id AND deal.is_available LOOP
        v_price := round(v_component.price * (100 - v_component.discount_percentage) / 100, 2);
        INSERT INTO public.order_items(order_id, menu_item_id, deal_id, item_name, quantity, unit_price, total_price)
        VALUES(v_new_id, v_component.item_id, v_deal_id, v_component.deal_name || ' · ' || v_component.item_name, v_component.bundle_quantity * v_qty, v_price, v_price * v_component.bundle_quantity * v_qty);
      END LOOP;
    ELSE
      SELECT * INTO v_item FROM public.menu_items WHERE id = (v_entry->>'menu_item_id')::bigint AND restaurant_id = v_table.restaurant_id AND is_available;
      v_size := COALESCE(NULLIF(v_entry->>'size', ''), ''); v_item_name := v_item.name; v_price := v_item.price;
      IF v_size = 'Medium' THEN v_price := v_item.price_medium; ELSIF v_size = 'Large' THEN v_price := v_item.price_large; ELSIF v_size = 'XL' THEN v_price := v_item.price_xl; END IF;
      IF v_size <> '' THEN v_item_name := v_item.name || ' (' || v_size || ')'; END IF;
      v_price := round(v_price * (100 - v_item.discount_percentage) / 100, 2);
      SELECT COALESCE(array_agg(value::bigint),'{}'::bigint[]) INTO v_option_ids FROM jsonb_array_elements_text(COALESCE(v_entry->'modifier_option_ids','[]'::jsonb));
      SELECT additional_price, option_summary INTO v_addon, v_mod_summary FROM public.resolve_menu_item_modifiers(v_item.id,v_option_ids);
      v_price := v_price + v_addon;
      IF v_mod_summary IS NOT NULL THEN v_item_name := v_item.name || ' · ' || v_mod_summary || CASE WHEN v_size = '' THEN '' ELSE ' (' || v_size || ')' END; END IF;
      INSERT INTO public.order_items(order_id, menu_item_id, modifier_option_ids, item_name, quantity, unit_price, total_price) VALUES(v_new_id, v_item.id, v_option_ids, v_item_name, v_qty, v_price, v_price * v_qty);
    END IF;
  END LOOP;
  RETURN QUERY SELECT v_new_id, v_new_number, v_total;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.place_guest_qr_order_for_session(p_qr_token uuid, p_session_token uuid, p_items jsonb, p_latitude double precision, p_longitude double precision)
 RETURNS TABLE(order_id bigint, order_number text, total numeric, status text, merged boolean, created_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_table public.restaurant_tables; v_settings public.restaurant_settings; v_session_id uuid; v_order public.orders;
  v_entry jsonb; v_item public.menu_items; v_qty integer; v_deal_id bigint; v_size text; v_price numeric;
  v_item_name text; v_total numeric := 0; v_new_id bigint; v_new_number text; v_status text;
  v_merged boolean := false; v_created_at timestamptz; v_lat_delta double precision; v_lon_delta double precision;
  v_haversine double precision; v_distance_m double precision; v_component record;
  v_option_ids bigint[]; v_addon numeric; v_mod_summary text;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Guest orders must be processed by the restaurant server.'; END IF;
  SELECT * INTO v_table FROM public.restaurant_tables WHERE qr_token = p_qr_token FOR UPDATE; IF NOT FOUND THEN RAISE EXCEPTION 'This table QR code is not valid.'; END IF; IF NOT EXISTS (SELECT 1 FROM public.restaurants WHERE id = v_table.restaurant_id AND is_active) THEN RAISE EXCEPTION 'This restaurant is currently unavailable.'; END IF; SELECT * INTO v_settings FROM public.restaurant_settings WHERE restaurant_id = v_table.restaurant_id;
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
    IF NULLIF(v_entry->>'deal_id', '') IS NOT NULL THEN IF NOT EXISTS (SELECT 1 FROM public.menu_deals d WHERE d.id = (v_entry->>'deal_id')::bigint AND d.restaurant_id = v_table.restaurant_id AND d.is_available) THEN RAISE EXCEPTION 'This deal is unavailable.'; END IF;
      v_total := v_total + public.menu_deal_total((v_entry->>'deal_id')::bigint, v_qty);
    ELSE
      SELECT * INTO v_item FROM public.menu_items WHERE id = (v_entry->>'menu_item_id')::bigint AND restaurant_id = v_table.restaurant_id AND is_available;
      IF NOT FOUND THEN RAISE EXCEPTION 'A selected dish is not available.'; END IF;
      v_size := COALESCE(NULLIF(v_entry->>'size', ''), ''); v_price := v_item.price;
      IF v_size = 'Medium' THEN v_price := v_item.price_medium; ELSIF v_size = 'Large' THEN v_price := v_item.price_large; ELSIF v_size = 'XL' THEN v_price := v_item.price_xl; END IF;
      IF v_size NOT IN ('', 'Small', 'Medium', 'Large', 'XL') OR v_price IS NULL OR v_price <= 0 THEN RAISE EXCEPTION 'The selected size is not available for %.', v_item.name; END IF;
      v_price := round(v_price * (100 - v_item.discount_percentage) / 100, 2);
      SELECT COALESCE(array_agg(value::bigint),'{}'::bigint[]) INTO v_option_ids FROM jsonb_array_elements_text(COALESCE(v_entry->'modifier_option_ids','[]'::jsonb));
      SELECT additional_price, option_summary INTO v_addon, v_mod_summary FROM public.resolve_menu_item_modifiers(v_item.id,v_option_ids);
      v_total := v_total + (v_price + v_addon) * v_qty;
    END IF;
  END LOOP;

  SELECT restaurant_order.* INTO v_order FROM public.orders AS restaurant_order
  WHERE restaurant_order.table_session_id = v_session_id AND restaurant_order.order_type = 'Dine In'
    AND restaurant_order.created_by IS NULL AND restaurant_order.payment_status = 'Unpaid'
    AND restaurant_order.status IN ('Pending', 'Preparing', 'Ready', 'Completed')
  ORDER BY restaurant_order.created_at DESC, restaurant_order.id DESC LIMIT 1 FOR UPDATE;
  IF FOUND THEN
    v_new_id := v_order.id; v_new_number := v_order.order_number; IF v_order.status IN ('Ready', 'Completed') THEN
      UPDATE public.orders
      SET status = 'Pending', estimated_minutes = NULL, ready_at = NULL, updated_at = now()
      WHERE id = v_order.id;
      v_status := 'Pending';
    ELSE
      v_status := v_order.status;
    END IF; v_created_at := v_order.created_at; v_merged := true;
  ELSE
    v_new_number := 'QR-' || to_char(clock_timestamp(), 'YYMMDDHH24MISS') || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 4);
    INSERT INTO public.orders(order_number, customer_name, order_type, status, payment_method, payment_status, subtotal, tax, discount, total_amount, restaurant_table_id, table_session_id)
    VALUES(v_new_number, 'Table ' || v_table.table_number, 'Dine In', 'Pending', NULL, 'Unpaid', v_total, 0, 0, v_total, v_table.id, v_session_id)
    RETURNING id, orders.order_number, orders.status, orders.created_at INTO v_new_id, v_new_number, v_status, v_created_at;
  END IF;

  FOR v_entry IN SELECT value FROM jsonb_array_elements(p_items) LOOP
    v_qty := (v_entry->>'quantity')::integer;
    IF NULLIF(v_entry->>'deal_id', '') IS NOT NULL THEN IF NOT EXISTS (SELECT 1 FROM public.menu_deals d WHERE d.id = (v_entry->>'deal_id')::bigint AND d.restaurant_id = v_table.restaurant_id AND d.is_available) THEN RAISE EXCEPTION 'This deal is unavailable.'; END IF;
      v_deal_id := (v_entry->>'deal_id')::bigint; PERFORM public.menu_deal_total(v_deal_id, v_qty);
      FOR v_component IN SELECT deal.name AS deal_name, deal.discount_percentage, menu_item.id AS item_id, menu_item.name AS item_name, menu_item.price, deal_item.quantity AS bundle_quantity
        FROM public.menu_deals AS deal JOIN public.menu_deal_items AS deal_item ON deal_item.deal_id = deal.id JOIN public.menu_items AS menu_item ON menu_item.id = deal_item.menu_item_id AND menu_item.is_available
        WHERE deal.id = v_deal_id AND deal.restaurant_id = v_table.restaurant_id AND deal.is_available LOOP
        v_price := round(v_component.price * (100 - v_component.discount_percentage) / 100, 2);
        INSERT INTO public.order_items(order_id, menu_item_id, deal_id, item_name, quantity, unit_price, total_price)
        VALUES(v_new_id, v_component.item_id, v_deal_id, v_component.deal_name || ' · ' || v_component.item_name, v_component.bundle_quantity * v_qty, v_price, v_price * v_component.bundle_quantity * v_qty);
      END LOOP;
    ELSE
      SELECT * INTO v_item FROM public.menu_items WHERE id = (v_entry->>'menu_item_id')::bigint AND restaurant_id = v_table.restaurant_id AND is_available;
      v_size := COALESCE(NULLIF(v_entry->>'size', ''), ''); v_item_name := v_item.name; v_price := v_item.price;
      IF v_size = 'Medium' THEN v_price := v_item.price_medium; ELSIF v_size = 'Large' THEN v_price := v_item.price_large; ELSIF v_size = 'XL' THEN v_price := v_item.price_xl; END IF;
      IF v_size <> '' THEN v_item_name := v_item.name || ' (' || v_size || ')'; END IF;
      v_price := round(v_price * (100 - v_item.discount_percentage) / 100, 2);
      SELECT COALESCE(array_agg(value::bigint),'{}'::bigint[]) INTO v_option_ids FROM jsonb_array_elements_text(COALESCE(v_entry->'modifier_option_ids','[]'::jsonb));
      SELECT additional_price, option_summary INTO v_addon, v_mod_summary FROM public.resolve_menu_item_modifiers(v_item.id,v_option_ids);
      v_price := v_price + v_addon;
      IF v_mod_summary IS NOT NULL THEN v_item_name := v_item.name || ' · ' || v_mod_summary || CASE WHEN v_size = '' THEN '' ELSE ' (' || v_size || ')' END; END IF;
      INSERT INTO public.order_items(order_id, menu_item_id, modifier_option_ids, item_name, quantity, unit_price, total_price) VALUES(v_new_id, v_item.id, v_option_ids, v_item_name, v_qty, v_price, v_price * v_qty);
    END IF;
  END LOOP;
  IF v_merged THEN
    UPDATE public.orders SET subtotal = subtotal + v_total, total_amount = total_amount + v_total, updated_at = now() WHERE id = v_new_id;
  END IF;
  RETURN QUERY SELECT v_new_id, v_new_number, CASE WHEN v_merged THEN v_order.total_amount + v_total ELSE v_total END, v_status, v_merged, v_created_at;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.place_guest_qr_order_with_descriptions(p_qr_token uuid, p_session_token uuid, p_items jsonb, p_latitude double precision, p_longitude double precision)
 RETURNS TABLE(order_id bigint, order_number text, total numeric, status text, merged boolean, created_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_line jsonb; v_note text; v_result record; v_first boolean := true; v_merged boolean;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Guest orders must be processed by the restaurant server.'; END IF;
  IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR jsonb_array_length(p_items) NOT BETWEEN 1 AND 30 THEN
    RAISE EXCEPTION 'Add between 1 and 30 menu items.';
  END IF;
  FOR v_line IN SELECT value FROM jsonb_array_elements(p_items) LOOP
    v_note := btrim(coalesce(v_line->>'guest_description', ''));
    IF char_length(v_note) > 250 THEN RAISE EXCEPTION 'Description must be at most 250 characters.'; END IF;
    PERFORM set_config('restaurant_os.guest_item_description', v_note, true);
    SELECT * INTO v_result FROM public.place_guest_qr_order_for_session(
      p_qr_token, p_session_token, jsonb_build_array(v_line - 'guest_description'), p_latitude, p_longitude
    );
    IF v_first THEN v_merged := v_result.merged; v_first := false; END IF;
  END LOOP;
  PERFORM set_config('restaurant_os.guest_item_description', '', true);
  RETURN QUERY SELECT v_result.order_id::bigint, v_result.order_number::text, v_result.total::numeric,
    v_result.status::text, v_merged, v_result.created_at::timestamptz;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.platform_clear_workspace()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_user_id uuid := (SELECT auth.uid()); v_session_id uuid; v_restaurant_id uuid;
BEGIN
  IF v_user_id IS NULL OR NOT public.current_staff_is_super_admin() THEN
    RAISE EXCEPTION 'Only the platform Super Admin can close a restaurant workspace.';
  END IF;
  v_session_id := NULLIF(auth.jwt() ->> 'session_id', '')::uuid;
  DELETE FROM public.platform_workspace_sessions AS workspace
  WHERE workspace.user_id = v_user_id AND workspace.auth_session_id = v_session_id
  RETURNING workspace.restaurant_id INTO v_restaurant_id;
  IF v_restaurant_id IS NOT NULL THEN
    INSERT INTO public.platform_access_audit(actor_user_id, auth_session_id, restaurant_id, action)
    VALUES(v_user_id, v_session_id, v_restaurant_id, 'workspace.closed');
  END IF;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.platform_record_admin_action(p_action text, p_restaurant_id uuid DEFAULT NULL::uuid, p_metadata jsonb DEFAULT '{}'::jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF (SELECT auth.uid()) IS NULL OR NOT public.current_staff_is_super_admin() THEN
    RAISE EXCEPTION 'Only the platform Super Admin can record platform operations.';
  END IF;
  IF p_action NOT IN (
    'restaurants.list', 'restaurant.create.requested', 'restaurant.create.completed',
    'restaurant.create.failed',
    'restaurant.activation.requested', 'restaurant.activation.completed',
    'restaurant.activation.failed',
    'restaurant.deactivation.requested', 'restaurant.deactivation.completed',
    'restaurant.deactivation.failed', 'restaurant.owner_access.completed'
  ) THEN
    RAISE EXCEPTION 'Unsupported platform audit action.';
  END IF;
  IF p_restaurant_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.restaurants WHERE id = p_restaurant_id
  ) THEN RAISE EXCEPTION 'Restaurant was not found.'; END IF;
  INSERT INTO public.platform_access_audit(actor_user_id, auth_session_id, restaurant_id, action, metadata)
  VALUES (
    (SELECT auth.uid()),
    NULLIF(auth.jwt() ->> 'session_id', '')::uuid,
    p_restaurant_id,
    p_action,
    COALESCE(p_metadata, '{}'::jsonb)
  );
END;
$function$
;

CREATE OR REPLACE FUNCTION public.platform_switch_workspace(p_restaurant_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_user_id uuid := (SELECT auth.uid()); v_session_id uuid;
BEGIN
  IF v_user_id IS NULL OR NOT public.current_staff_is_super_admin() THEN
    RAISE EXCEPTION 'Only the platform Super Admin can open a restaurant workspace.';
  END IF;
  v_session_id := NULLIF(auth.jwt() ->> 'session_id', '')::uuid;
  IF v_session_id IS NULL THEN RAISE EXCEPTION 'A valid authenticated session is required.'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.restaurants WHERE id = p_restaurant_id) THEN
    RAISE EXCEPTION 'Restaurant was not found.';
  END IF;
  INSERT INTO public.platform_workspace_sessions(user_id, auth_session_id, restaurant_id, selected_at, expires_at)
  VALUES(v_user_id, v_session_id, p_restaurant_id, now(), now() + interval '12 hours')
  ON CONFLICT (user_id, auth_session_id) DO UPDATE
    SET restaurant_id = excluded.restaurant_id, selected_at = excluded.selected_at, expires_at = excluded.expires_at;
  INSERT INTO public.platform_access_audit(actor_user_id, auth_session_id, restaurant_id, action, metadata)
  VALUES(v_user_id, v_session_id, p_restaurant_id, 'workspace.opened', jsonb_build_object('is_active', (SELECT is_active FROM public.restaurants WHERE id = p_restaurant_id)));
  RETURN p_restaurant_id;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.post_purchase_receipt(p_purchase_order_id uuid, p_idempotency_key uuid, p_received_at timestamp with time zone, p_invoice_number text, p_invoice_date date, p_invoice_total numeric, p_notes text, p_items jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_restaurant uuid; v_role text; v_order public.purchase_orders; v_receipt uuid; v_number text; v_line jsonb; v_po_item public.purchase_order_items; v_inventory public.inventory; v_delivered numeric; v_accepted numeric; v_rejected numeric; v_cost numeric; v_inventory_qty numeric; v_prev_cost numeric; v_new_cost numeric; v_txn bigint; v_item_id uuid; v_any boolean := false;
  v_base_total numeric := 0; v_invoice_remaining numeric := 0; v_invoice_target numeric(22,8); v_line_base numeric := 0; v_invoice_allocation numeric := 0; v_received_unit_cost numeric := 0; v_accepted_line_count integer := 0; v_allocated_line_count integer := 0;
BEGIN
  v_restaurant:=public.current_restaurant_id(); v_role:=COALESCE(public.current_staff_role(),'');
  IF v_restaurant IS NULL OR v_role NOT IN ('admin','kitchen') THEN RAISE EXCEPTION 'Inventory receiving access is required.'; END IF;
  IF p_idempotency_key IS NULL THEN RAISE EXCEPTION 'Receipt idempotency key is required.'; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_restaurant::text||':'||p_idempotency_key::text,0));
  SELECT id INTO v_receipt FROM public.purchase_receipts WHERE restaurant_id=v_restaurant AND idempotency_key=p_idempotency_key;
  IF FOUND THEN RETURN v_receipt; END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Receipt lines must be provided as an array.'; END IF;
  IF jsonb_array_length(p_items)=0 THEN RAISE EXCEPTION 'At least one receipt line is required.'; END IF;
  SELECT * INTO v_order FROM public.purchase_orders WHERE id=p_purchase_order_id AND restaurant_id=v_restaurant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Purchase order not found in this restaurant.'; END IF;
  SELECT id INTO v_receipt FROM public.purchase_receipts WHERE restaurant_id=v_restaurant AND idempotency_key=p_idempotency_key;
  IF FOUND THEN RETURN v_receipt; END IF;
  IF v_order.status NOT IN ('Sent','Partially Received') THEN RAISE EXCEPTION 'Only sent or partially received purchase orders can be received.'; END IF;
  IF p_invoice_total IS NOT NULL AND p_invoice_total < 0 THEN RAISE EXCEPTION 'Supplier invoice total cannot be negative.'; END IF;
  IF p_invoice_total IS NOT NULL THEN
    v_invoice_target:=round(p_invoice_total,8);
    IF p_invoice_total>0 AND v_invoice_target=0 THEN RAISE EXCEPTION 'Invoice total is below the supported precision of 0.00000001.'; END IF;
  END IF;
  SELECT COALESCE(sum(COALESCE((x->>'accepted_quantity')::numeric,0) * COALESCE((x->>'landed_unit_cost')::numeric,poi.unit_cost)),0),
         count(*) FILTER (WHERE COALESCE((x->>'accepted_quantity')::numeric,0)>0)
    INTO v_base_total,v_accepted_line_count
    FROM jsonb_array_elements(p_items) AS line(x)
    JOIN public.purchase_order_items poi ON poi.id=(x->>'purchase_order_item_id')::uuid
      AND poi.purchase_order_id=v_order.id AND poi.restaurant_id=v_restaurant;
  IF v_invoice_target>0 AND v_accepted_line_count=0 THEN
    RAISE EXCEPTION 'A payable invoice total must be allocated to at least one accepted receipt line.';
  END IF;
  IF v_invoice_target>0 AND v_base_total<=0 THEN
    RAISE EXCEPTION 'A positive invoice total cannot be allocated because accepted receipt lines have no positive extended cost.';
  END IF;
  v_invoice_remaining:=COALESCE(v_invoice_target,v_base_total);
  v_receipt:=gen_random_uuid();
  v_number:='GR-' || to_char(COALESCE(p_received_at,now()),'YYYYMMDD-HH24MISS') || '-' || upper(substr(replace(v_receipt::text,'-',''),1,6));
  INSERT INTO public.purchase_receipts(id,restaurant_id,purchase_order_id,idempotency_key,receipt_number,received_at,supplier_invoice_number,supplier_invoice_date,supplier_invoice_total,notes,created_by)
  VALUES(v_receipt,v_restaurant,v_order.id,p_idempotency_key,v_number,COALESCE(p_received_at,now()),p_invoice_number,p_invoice_date,v_invoice_target,p_notes,auth.uid());
  FOR v_line IN SELECT value FROM jsonb_array_elements(p_items) LOOP
    v_any:=true;
    SELECT * INTO v_po_item FROM public.purchase_order_items WHERE id=(v_line->>'purchase_order_item_id')::uuid AND purchase_order_id=v_order.id AND restaurant_id=v_restaurant FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Receipt line does not belong to this purchase order.'; END IF;
    v_delivered:=COALESCE((v_line->>'delivered_quantity')::numeric,0); v_accepted:=COALESCE((v_line->>'accepted_quantity')::numeric,0); v_rejected:=COALESCE((v_line->>'rejected_quantity')::numeric,0);
    v_cost:=COALESCE((v_line->>'landed_unit_cost')::numeric,v_po_item.unit_cost);
    IF v_delivered<=0 OR v_accepted<0 OR v_rejected<0 OR v_accepted+v_rejected<>v_delivered OR v_delivered>v_po_item.ordered_quantity-v_po_item.delivered_quantity OR v_cost<0 THEN
      RAISE EXCEPTION 'Receipt quantities or landed cost are invalid or exceed the outstanding order quantity.';
    END IF;
    SELECT * INTO v_inventory FROM public.inventory WHERE id=v_po_item.inventory_item_id AND restaurant_id=v_restaurant FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Inventory item no longer exists in this restaurant.'; END IF;
    v_inventory_qty:=v_accepted*v_po_item.inventory_units_per_purchase_unit;
    v_line_base:=round(v_accepted*v_cost,4);
    IF v_accepted>0 THEN
      v_allocated_line_count:=v_allocated_line_count+1;
      IF p_invoice_total IS NULL THEN v_invoice_allocation:=v_line_base;
      ELSIF v_invoice_target=0 THEN v_invoice_allocation:=0;
      ELSIF v_allocated_line_count=v_accepted_line_count THEN v_invoice_allocation:=v_invoice_remaining;
      ELSE v_invoice_allocation:=LEAST(v_invoice_remaining,GREATEST(0,round(v_invoice_target*v_line_base/v_base_total,8)));
      END IF;
      v_invoice_remaining:=v_invoice_remaining-v_invoice_allocation;
    ELSE v_invoice_allocation:=0;
    END IF;
    INSERT INTO public.purchase_receipt_items(restaurant_id,receipt_id,purchase_order_item_id,inventory_item_id,delivered_quantity,accepted_quantity,rejected_quantity,purchase_unit,inventory_units_per_purchase_unit,landed_unit_cost,rejection_reason,receiving_note,line_cost,allocated_invoice_amount)
    VALUES(v_restaurant,v_receipt,v_po_item.id,v_inventory.id,v_delivered,v_accepted,v_rejected,v_po_item.purchase_unit,v_po_item.inventory_units_per_purchase_unit,v_cost,
      NULLIF(v_line->>'rejection_reason',''),NULLIF(v_line->>'receiving_note',''),v_line_base,v_invoice_allocation) RETURNING id INTO v_item_id;
    UPDATE public.supplier_inventory_items SET last_purchase_unit_cost=v_cost,updated_at=now()
      WHERE restaurant_id=v_restaurant AND supplier_id=v_order.supplier_id AND inventory_item_id=v_inventory.id;
    UPDATE public.purchase_order_items SET delivered_quantity=delivered_quantity+v_delivered,accepted_quantity=accepted_quantity+v_accepted,rejected_quantity=rejected_quantity+v_rejected WHERE id=v_po_item.id;
    IF v_inventory_qty>0 THEN
      IF v_inventory.quantity < 0 THEN RAISE EXCEPTION 'Cannot apply weighted-average costing while existing stock for % is negative.',v_inventory.item_name; END IF;
      v_prev_cost:=COALESCE(v_inventory.cost_per_unit,0);
      v_received_unit_cost:=round(v_invoice_allocation/v_inventory_qty,4);
      IF v_inventory.quantity=0 AND v_received_unit_cost>0 THEN
        v_new_cost:=v_received_unit_cost;
      ELSIF v_inventory.quantity>0 AND v_prev_cost>0 THEN
        v_new_cost:=round((v_inventory.quantity*v_prev_cost+v_inventory_qty*v_received_unit_cost)/(v_inventory.quantity+v_inventory_qty),4);
      ELSE
        -- Historical cost is unknown; preserve that uncertainty instead of inventing a weighted average.
        v_new_cost:=v_prev_cost;
      END IF;
      UPDATE public.inventory SET quantity=quantity+v_inventory_qty,cost_per_unit=v_new_cost,updated_at=now() WHERE id=v_inventory.id AND restaurant_id=v_restaurant;
      INSERT INTO public.inventory_cost_history(restaurant_id,inventory_item_id,receipt_item_id,previous_unit_cost,received_unit_cost,weighted_average_unit_cost,cost_basis_complete,received_inventory_quantity)
       VALUES(v_restaurant,v_inventory.id,v_item_id,v_prev_cost,v_received_unit_cost,
         CASE WHEN (v_inventory.quantity=0 AND v_received_unit_cost>0) OR (v_inventory.quantity>0 AND v_prev_cost>0) THEN v_new_cost ELSE NULL END,
         (v_inventory.quantity=0 AND v_received_unit_cost>0) OR (v_inventory.quantity>0 AND v_prev_cost>0),v_inventory_qty);
      INSERT INTO public.inventory_transactions(inventory_item_id,transaction_type,quantity_change,quantity_before,quantity_after,unit_cost,reason,purchase_receipt_item_id)
      VALUES(v_inventory.id,'stock_in',v_inventory_qty,v_inventory.quantity,v_inventory.quantity+v_inventory_qty,v_received_unit_cost,'Purchase receipt '||v_number,v_item_id)
      RETURNING id INTO v_txn;
    END IF;
  END LOOP;
  IF NOT v_any THEN RAISE EXCEPTION 'Receipt contains no lines.'; END IF;
  IF v_invoice_target IS NOT NULL AND v_invoice_remaining<>0 THEN RAISE EXCEPTION 'Invoice allocation did not reconcile exactly; receipt was not posted.'; END IF;
  UPDATE public.purchase_orders SET status=CASE WHEN EXISTS(SELECT 1 FROM public.purchase_order_items WHERE purchase_order_id=v_order.id AND delivered_quantity<ordered_quantity) THEN 'Partially Received' ELSE 'Received' END,updated_at=now() WHERE id=v_order.id;
  RETURN v_receipt;
END $function$
;

CREATE OR REPLACE FUNCTION public.prevent_posted_purchase_mutation()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
BEGIN
  IF TG_TABLE_NAME='supplier_payments' AND TG_OP IN ('UPDATE','DELETE') THEN
    RAISE EXCEPTION 'Supplier payments are immutable; post a reversal instead.';
  END IF;
  IF TG_TABLE_NAME='purchase_receipts' AND TG_OP IN ('UPDATE','DELETE') THEN
    IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Posted receiving records are immutable.'; END IF;
    IF OLD.status='Posted' AND NEW.status='Reversed'
      AND ROW(NEW.id,NEW.restaurant_id,NEW.purchase_order_id,NEW.idempotency_key,NEW.receipt_number,NEW.received_at,NEW.supplier_invoice_number,NEW.supplier_invoice_date,NEW.supplier_invoice_total,NEW.notes,NEW.created_by,NEW.created_at)
        IS NOT DISTINCT FROM ROW(OLD.id,OLD.restaurant_id,OLD.purchase_order_id,OLD.idempotency_key,OLD.receipt_number,OLD.received_at,OLD.supplier_invoice_number,OLD.supplier_invoice_date,OLD.supplier_invoice_total,OLD.notes,OLD.created_by,OLD.created_at)
      AND EXISTS(SELECT 1 FROM public.purchase_receipt_reversals rr WHERE rr.receipt_id=OLD.id AND rr.restaurant_id=OLD.restaurant_id) THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Posted receiving records are immutable except for an audited reversal.';
  END IF;
  IF TG_TABLE_NAME='purchase_receipt_items' AND TG_OP IN ('UPDATE','DELETE') THEN
    RAISE EXCEPTION 'Posted receiving lines are immutable.';
  END IF;
  IF TG_TABLE_NAME IN ('purchase_receipt_reversals','purchase_receipt_reversal_items') AND TG_OP IN ('UPDATE','DELETE') THEN
    RAISE EXCEPTION 'Receipt reversal records are immutable.';
  END IF;
  IF TG_TABLE_NAME='purchase_order_items' AND TG_OP IN ('UPDATE','DELETE') AND EXISTS(SELECT 1 FROM public.purchase_receipts r WHERE r.purchase_order_id=OLD.purchase_order_id AND r.restaurant_id=OLD.restaurant_id AND r.status='Posted') THEN
    IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Purchase lines cannot be deleted after receiving begins.'; END IF;
    IF ROW(NEW.inventory_item_id,NEW.supplier_inventory_item_id,NEW.item_description,NEW.ordered_quantity,NEW.purchase_unit,NEW.inventory_unit,NEW.inventory_units_per_purchase_unit,NEW.unit_cost,NEW.discount_amount,NEW.tax_amount)
      IS DISTINCT FROM ROW(OLD.inventory_item_id,OLD.supplier_inventory_item_id,OLD.item_description,OLD.ordered_quantity,OLD.purchase_unit,OLD.inventory_unit,OLD.inventory_units_per_purchase_unit,OLD.unit_cost,OLD.discount_amount,OLD.tax_amount) THEN
      RAISE EXCEPTION 'Purchase line details cannot change after receiving begins.';
    END IF;
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
END $function$
;

CREATE OR REPLACE FUNCTION public.prevent_staff_super_admin_flag_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
BEGIN
  IF (SELECT auth.uid()) IS NOT NULL AND (
    (TG_OP = 'INSERT' AND NEW.is_super_admin)
    OR (TG_OP = 'UPDATE' AND NEW.is_super_admin IS DISTINCT FROM OLD.is_super_admin)
  ) THEN
    RAISE EXCEPTION 'Only the database bootstrap process can change platform Super Admin status.';
  END IF;
  RETURN NEW;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.receipt_settings_for_app()
 RETURNS TABLE(restaurant_name text, receipt_logo_url text, receipt_address text, receipt_phone text, receipt_footer text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF public.current_staff_role() NOT IN ('admin', 'cashier') THEN RAISE EXCEPTION 'Receipt settings are available to administrators and cashiers only.'; END IF;
  RETURN QUERY SELECT s.restaurant_name, s.receipt_logo_url, s.receipt_address, s.receipt_phone, s.receipt_footer
  FROM public.restaurant_settings s WHERE s.restaurant_id = public.current_restaurant_id();
END;
$function$
;

CREATE OR REPLACE FUNCTION public.record_inventory_staff_activity()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_actor uuid;
  v_actor_name text;
  v_actor_role text;
  v_item_name text;
  v_unit text;
BEGIN
  v_actor := COALESCE(NEW.created_by, (SELECT auth.uid()));
  SELECT COALESCE(NULLIF(staff.display_name, ''), staff.email), staff.role
    INTO v_actor_name, v_actor_role
  FROM public.staff_members AS staff
  WHERE staff.user_id = v_actor;

  SELECT inventory_item.item_name, inventory_item.unit
    INTO v_item_name, v_unit
  FROM public.inventory AS inventory_item
  WHERE inventory_item.id = NEW.inventory_item_id;

  INSERT INTO public.staff_activity
    (actor_user_id, actor_name, actor_role, action_type, summary, entity_type, entity_id)
  VALUES
    (v_actor, COALESCE(v_actor_name, 'Restaurant system'), COALESCE(v_actor_role, 'system'),
     NEW.transaction_type,
     format('%s: %s %s (stock %s → %s)', v_item_name, NEW.quantity_change, COALESCE(v_unit, ''),
       NEW.quantity_before, NEW.quantity_after),
     'inventory', NEW.inventory_item_id::text);
  RETURN NEW;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.record_inventory_wastage(p_inventory_item_id bigint, p_quantity numeric, p_reason text)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_restaurant uuid; v_item public.inventory; v_after numeric; v_tx bigint;
BEGIN
  v_restaurant:=public.current_restaurant_id();
  IF v_restaurant IS NULL OR COALESCE(public.current_staff_role(),'') NOT IN ('admin','kitchen') THEN RAISE EXCEPTION 'Inventory staff access is required to record wastage.'; END IF;
  IF p_quantity<=0 OR NULLIF(btrim(p_reason),'') IS NULL THEN RAISE EXCEPTION 'Wastage quantity and reason are required.'; END IF;
  SELECT * INTO v_item FROM public.inventory WHERE id=p_inventory_item_id AND restaurant_id=v_restaurant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Inventory item was not found in this restaurant.'; END IF;
  IF v_item.quantity<p_quantity THEN RAISE EXCEPTION 'Wastage quantity exceeds available stock.'; END IF;
  v_after:=v_item.quantity-p_quantity;
  UPDATE public.inventory SET quantity=v_after,updated_at=now() WHERE id=v_item.id AND restaurant_id=v_restaurant;
  INSERT INTO public.inventory_transactions(inventory_item_id,transaction_type,quantity_change,quantity_before,quantity_after,unit_cost,reason)
  VALUES(v_item.id,'stock_out',-p_quantity,v_item.quantity,v_after,v_item.cost_per_unit,'WASTAGE: '||left(btrim(p_reason),450)) RETURNING id INTO v_tx;
  RETURN v_tx;
END $function$
;

CREATE OR REPLACE FUNCTION public.record_order_ready_mark()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF NEW.restaurant_id IS NULL THEN
    RETURN NULL;
  END IF;
  INSERT INTO public.order_ready_marks (order_id, restaurant_id, marked_status)
  VALUES (NEW.id, NEW.restaurant_id, NEW.status);
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RAISE WARNING 'order_ready_marks insert skipped for order %: %', NEW.id, SQLERRM;
  RETURN NULL;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.record_order_staff_activity()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_actor uuid; v_actor_name text; v_actor_role text;
BEGIN
  IF current_setting('app.order_archive_operation', true) = 'true'
     AND (SELECT auth.role()) = 'service_role' AND TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  IF current_setting('app.order_archive_restore', true) = 'true'
     AND (SELECT auth.role()) = 'service_role' AND TG_OP = 'INSERT' THEN RETURN NEW; END IF;
  v_actor := CASE WHEN TG_OP = 'DELETE' THEN (SELECT auth.uid()) ELSE COALESCE((SELECT auth.uid()), NEW.created_by) END;
  SELECT COALESCE(NULLIF(staff.display_name, ''), staff.email), staff.role
    INTO v_actor_name, v_actor_role FROM public.staff_members AS staff WHERE staff.user_id = v_actor;
  v_actor_name := COALESCE(v_actor_name, 'Restaurant system');
  v_actor_role := COALESCE(v_actor_role, 'system');
  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.staff_activity(actor_user_id, actor_name, actor_role, action_type, summary, entity_type, entity_id)
    VALUES(v_actor, v_actor_name, v_actor_role, 'order_created', format('Created order %s', NEW.order_number), 'order', NEW.id::text);
    RETURN NEW;
  ELSIF TG_OP = 'DELETE' THEN
    INSERT INTO public.staff_activity(actor_user_id, actor_name, actor_role, action_type, summary, entity_type, entity_id)
    VALUES(v_actor, v_actor_name, v_actor_role, 'order_deleted', format('Deleted order %s', OLD.order_number), 'order', OLD.id::text);
    RETURN OLD;
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    INSERT INTO public.staff_activity(actor_user_id, actor_name, actor_role, action_type, summary, entity_type, entity_id)
    VALUES(v_actor, v_actor_name, v_actor_role, 'order_status', format('Changed order %s from %s to %s', NEW.order_number, OLD.status, NEW.status), 'order', NEW.id::text);
  END IF;
  IF NEW.payment_status IS DISTINCT FROM OLD.payment_status THEN
    INSERT INTO public.staff_activity(actor_user_id, actor_name, actor_role, action_type, summary, entity_type, entity_id)
    VALUES(v_actor, v_actor_name, v_actor_role, 'payment_status', format('Changed payment for order %s from %s to %s', NEW.order_number, OLD.payment_status, NEW.payment_status), 'order', NEW.id::text);
  END IF;
  RETURN NEW;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.record_supplier_payment(p_supplier_id uuid, p_purchase_order_id uuid, p_amount numeric, p_method text, p_paid_at timestamp with time zone, p_reference text, p_notes text, p_idempotency_key uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_restaurant uuid; v_order public.purchase_orders; v_payment uuid; v_payable numeric; v_paid numeric;
BEGIN
  v_restaurant:=public.current_restaurant_id();
  IF public.current_staff_role() IS DISTINCT FROM 'admin' OR v_restaurant IS NULL THEN RAISE EXCEPTION 'Administrator access is required to record supplier payments.'; END IF;
  IF p_amount<=0 OR NULLIF(btrim(p_method),'') IS NULL OR p_idempotency_key IS NULL THEN RAISE EXCEPTION 'Payment amount, method and idempotency key are required.'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(v_restaurant::text || ':' || p_idempotency_key::text, 0));
  SELECT id INTO v_payment FROM public.supplier_payments WHERE restaurant_id=v_restaurant AND idempotency_key=p_idempotency_key;
  IF FOUND THEN RETURN v_payment; END IF;
  SELECT * INTO v_order FROM public.purchase_orders WHERE id=p_purchase_order_id AND supplier_id=p_supplier_id AND restaurant_id=v_restaurant AND status IN ('Partially Received','Received') FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Select a received purchase for this supplier.'; END IF;
  SELECT id INTO v_payment FROM public.supplier_payments WHERE restaurant_id=v_restaurant AND idempotency_key=p_idempotency_key;
  IF FOUND THEN RETURN v_payment; END IF;
  SELECT COALESCE(sum(ri_sum.allocated_total),0) INTO v_payable
  FROM public.purchase_receipts r
  LEFT JOIN LATERAL (SELECT COALESCE(sum(allocated_invoice_amount),0) allocated_total FROM public.purchase_receipt_items ri WHERE ri.receipt_id=r.id AND ri.restaurant_id=v_restaurant) ri_sum ON true
  WHERE r.purchase_order_id=v_order.id AND r.restaurant_id=v_restaurant AND r.status='Posted';
  SELECT COALESCE(sum(amount),0) INTO v_paid FROM public.supplier_payments WHERE purchase_order_id=v_order.id AND restaurant_id=v_restaurant AND reverses_payment_id IS NULL;
  SELECT v_paid-COALESCE(sum(amount),0) INTO v_paid FROM public.supplier_payments WHERE restaurant_id=v_restaurant AND reverses_payment_id IN (SELECT id FROM public.supplier_payments WHERE purchase_order_id=v_order.id AND restaurant_id=v_restaurant);
  IF p_amount > v_payable-v_paid THEN RAISE EXCEPTION 'Payment exceeds the outstanding balance for this purchase.'; END IF;
  INSERT INTO public.supplier_payments(restaurant_id,supplier_id,purchase_order_id,amount,payment_method,paid_at,reference,notes,idempotency_key,created_by)
  VALUES(v_restaurant,p_supplier_id,p_purchase_order_id,p_amount,p_method,COALESCE(p_paid_at,now()),p_reference,p_notes,p_idempotency_key,auth.uid()) RETURNING id INTO v_payment;
  RETURN v_payment;
END $function$
;

CREATE OR REPLACE FUNCTION public.refresh_customer_order_totals()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_customer_id bigint;
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('app.order_archive_operation', true) = 'true'
     AND (SELECT auth.role()) = 'service_role' THEN RETURN OLD; END IF;
  IF TG_OP = 'INSERT' AND current_setting('app.order_archive_restore', true) = 'true'
     AND (SELECT auth.role()) = 'service_role' THEN RETURN NEW; END IF;
  v_customer_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.customer_id ELSE NEW.customer_id END;
  PERFORM public.refresh_customer_order_totals_for_customer(v_customer_id);
  IF TG_OP = 'UPDATE' AND OLD.customer_id IS NOT NULL AND OLD.customer_id IS DISTINCT FROM NEW.customer_id THEN
    PERFORM public.refresh_customer_order_totals_for_customer(OLD.customer_id);
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.refresh_customer_order_totals_for_customer(p_customer_id bigint)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF p_customer_id IS NULL THEN RETURN; END IF;
  UPDATE public.customers c SET
    total_orders = totals.order_count,
    total_spent = totals.paid_total,
    updated_at = now()
  FROM (
    SELECT count(*) FILTER (WHERE status <> 'Cancelled')::integer AS order_count,
           COALESCE(sum(total_amount) FILTER (WHERE status <> 'Cancelled' AND payment_status = 'Paid'), 0) AS paid_total
    FROM (
      SELECT o.status, o.total_amount, o.payment_status FROM public.orders o WHERE o.customer_id = p_customer_id
      UNION ALL
      SELECT a.order_snapshot->>'status', (a.order_snapshot->>'total_amount')::numeric,
             a.order_snapshot->>'payment_status'
      FROM public.archived_orders a
      WHERE a.restaurant_id = (SELECT c2.restaurant_id FROM public.customers AS c2 WHERE c2.id = p_customer_id)
        AND (a.order_snapshot->>'customer_id')::bigint = p_customer_id AND a.restored_at IS NULL
        AND a.source_removed_at IS NOT NULL
    ) combined
  ) totals
  WHERE c.id = p_customer_id;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.release_table_after_order_delete()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF current_setting('app.order_archive_operation', true) = 'true'
     AND (SELECT auth.role()) = 'service_role' THEN RETURN OLD; END IF;
  IF OLD.restaurant_table_id IS NOT NULL THEN
    UPDATE public.restaurant_tables AS restaurant_table
    SET status = 'Available', updated_at = now()
    WHERE restaurant_table.id = OLD.restaurant_table_id
      AND NOT EXISTS (
        SELECT 1 FROM public.orders AS remaining_order
        WHERE remaining_order.restaurant_table_id = OLD.restaurant_table_id
          AND (remaining_order.status IN ('Pending', 'Preparing', 'Ready')
               OR (remaining_order.status = 'Completed' AND remaining_order.payment_status <> 'Paid'))
      );
  END IF;
  RETURN OLD;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.release_table_after_order_payment_or_completion()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF OLD.restaurant_table_id IS NOT NULL
     AND (NEW.status = 'Cancelled' OR (NEW.status = 'Completed' AND NEW.payment_status = 'Paid')) THEN
    UPDATE public.restaurant_tables AS restaurant_table
    SET status = 'Available', updated_at = now()
    WHERE restaurant_table.id = NEW.restaurant_table_id
      AND NOT EXISTS (
        SELECT 1 FROM public.orders AS remaining_order
        WHERE remaining_order.id <> NEW.id
          AND remaining_order.restaurant_table_id = NEW.restaurant_table_id
          AND (
            remaining_order.status IN ('Pending', 'Preparing', 'Ready')
            OR (remaining_order.status = 'Completed' AND remaining_order.payment_status <> 'Paid')
          )
      );
  END IF;
  RETURN NEW;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.remove_staff_role(p_user_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_role text; v_can_manage boolean;
BEGIN
  IF public.current_staff_role() IS DISTINCT FROM 'admin' OR public.current_restaurant_id() IS NULL THEN
    RAISE EXCEPTION 'Only a restaurant administrator can remove staff access.';
  END IF;
  IF p_user_id = (SELECT auth.uid()) THEN RAISE EXCEPTION 'You cannot remove your own login.'; END IF;
  SELECT role, can_manage_admins INTO v_role, v_can_manage
  FROM public.staff_members WHERE user_id = p_user_id AND restaurant_id = public.current_restaurant_id();
  IF NOT FOUND THEN RAISE EXCEPTION 'Staff member was not found in this restaurant.'; END IF;
  IF (v_role IN ('admin', 'owner') OR v_can_manage) AND NOT public.current_staff_can_manage_admins() THEN
    RAISE EXCEPTION 'Only the First Administrator can remove Administrator or Owner access.';
  END IF;
  IF v_role = 'admin' AND v_can_manage THEN RAISE EXCEPTION 'The First Administrator cannot be removed.'; END IF;
  DELETE FROM public.staff_members WHERE user_id = p_user_id AND restaurant_id = public.current_restaurant_id();
END;
$function$
;

CREATE OR REPLACE FUNCTION public.rename_restaurant_menu_category(p_old_name text, p_new_name text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_restaurant uuid := public.current_restaurant_id();
  v_name text := btrim(p_new_name);
BEGIN
  IF v_restaurant IS NULL OR public.current_staff_role() IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'Restaurant admin access required';
  END IF;
  IF p_old_name IS NULL OR v_name IS NULL OR char_length(v_name) NOT BETWEEN 1 AND 80 THEN
    RAISE EXCEPTION 'Enter a valid category name';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_restaurant::text, 0));
  IF NOT EXISTS (SELECT 1 FROM public.menu_categories WHERE restaurant_id = v_restaurant AND lower(name) = lower(btrim(p_old_name)))
     AND NOT EXISTS (SELECT 1 FROM public.menu_items WHERE restaurant_id = v_restaurant AND lower(btrim(category)) = lower(btrim(p_old_name))) THEN
    RAISE EXCEPTION 'Category not found';
  END IF;
  IF lower(v_name) <> lower(btrim(p_old_name)) AND (
    EXISTS (SELECT 1 FROM public.menu_categories WHERE restaurant_id = v_restaurant AND lower(name) = lower(v_name))
    OR EXISTS (SELECT 1 FROM public.menu_items WHERE restaurant_id = v_restaurant AND lower(btrim(category)) = lower(v_name))
  ) THEN
    RAISE EXCEPTION 'That category already exists';
  END IF;
  UPDATE public.menu_items SET category = v_name
    WHERE restaurant_id = v_restaurant AND lower(btrim(category)) = lower(btrim(p_old_name));
  UPDATE public.menu_categories SET name = v_name
    WHERE restaurant_id = v_restaurant AND lower(name) = lower(btrim(p_old_name));
  IF NOT FOUND THEN
    INSERT INTO public.menu_categories (restaurant_id, name) VALUES (v_restaurant, v_name);
  END IF;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.require_staff_password_change(p_user_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF public.current_staff_role() IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'Only an administrator can prepare a new staff login.';
  END IF;

  UPDATE public.staff_members
  SET must_change_password = true
  WHERE user_id = p_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'The staff account does not have a restaurant role.';
  END IF;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.resolve_menu_item_modifiers(p_menu_item_id bigint, p_option_ids bigint[])
 RETURNS TABLE(additional_price numeric, option_summary text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_ids bigint[] := COALESCE(p_option_ids, '{}'::bigint[]); v_group record;
BEGIN
  IF auth.role() = 'authenticated' THEN
    PERFORM 1 FROM public.menu_items
    WHERE id = p_menu_item_id AND restaurant_id = public.current_restaurant_id();
    IF NOT FOUND THEN RAISE EXCEPTION 'Menu item is unavailable in this restaurant.'; END IF;
  ELSIF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'This modifier lookup is only available to restaurant staff and the restaurant server.';
  END IF;

  IF cardinality(v_ids) <> (SELECT count(DISTINCT option_id) FROM unnest(v_ids) AS selected(option_id)) THEN
    RAISE EXCEPTION 'A menu choice was selected more than once.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM unnest(v_ids) AS chosen(id)
    LEFT JOIN public.menu_item_modifier_options option_row ON option_row.id = chosen.id
    LEFT JOIN public.menu_item_modifier_groups grp ON grp.id = option_row.group_id
    WHERE option_row.id IS NULL OR grp.menu_item_id <> p_menu_item_id
       OR (auth.role() = 'authenticated' AND grp.restaurant_id <> public.current_restaurant_id())
  ) THEN RAISE EXCEPTION 'A selected choice does not belong to this menu item.'; END IF;
  FOR v_group IN SELECT id, name, selection_mode, required
    FROM public.menu_item_modifier_groups WHERE menu_item_id = p_menu_item_id
      AND (auth.role() = 'service_role' OR restaurant_id = public.current_restaurant_id())
  LOOP
    IF v_group.required AND NOT EXISTS (
      SELECT 1 FROM public.menu_item_modifier_options o WHERE o.group_id = v_group.id AND o.id = ANY(v_ids)
    ) THEN RAISE EXCEPTION 'Choose an option for %.', v_group.name; END IF;
    IF v_group.selection_mode = 'single' AND (
      SELECT count(*) FROM public.menu_item_modifier_options o WHERE o.group_id = v_group.id AND o.id = ANY(v_ids)
    ) > 1 THEN RAISE EXCEPTION 'Choose only one option for %.', v_group.name; END IF;
  END LOOP;
  RETURN QUERY SELECT COALESCE(sum(o.price_delta), 0), string_agg(o.name, ', ' ORDER BY g.sort_order, o.sort_order)
    FROM public.menu_item_modifier_options o
    JOIN public.menu_item_modifier_groups g ON g.id = o.group_id
    WHERE o.id = ANY(v_ids) AND g.menu_item_id = p_menu_item_id
      AND (auth.role() = 'service_role' OR g.restaurant_id = public.current_restaurant_id());
END;
$function$
;

CREATE OR REPLACE FUNCTION public.restaurant_branding_for_app()
 RETURNS TABLE(restaurant_name text, receipt_logo_url text, heading_background_image_url text, heading_background_opacity integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT COALESCE(NULLIF(s.restaurant_name, ''), 'Restaurant OS'), s.receipt_logo_url,
         s.heading_background_image_url, s.heading_background_opacity
  FROM public.restaurant_settings s
  WHERE s.restaurant_id = public.current_restaurant_id()
  LIMIT 1
$function$
;

CREATE OR REPLACE FUNCTION public.restaurant_recipe_costing_report()
 RETURNS TABLE(menu_item_id bigint, menu_item_name text, variant_size text, selling_price numeric, recipe_cost numeric, ingredient_count bigint, cost_complete boolean, gross_profit numeric, gross_profit_margin numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_restaurant uuid;
BEGIN
  v_restaurant:=public.current_restaurant_id();
  IF v_restaurant IS NULL OR COALESCE(public.current_staff_role(),'') NOT IN ('admin','kitchen') THEN RAISE EXCEPTION 'Recipe costing access is required.'; END IF;
  RETURN QUERY
  WITH variants AS (
    SELECT m.id,m.name,'Standard'::text variant,COALESCE(m.price,0)::numeric price
      FROM public.menu_items m WHERE m.restaurant_id=v_restaurant AND COALESCE(m.price_medium,0)=0 AND COALESCE(m.price_large,0)=0 AND COALESCE(m.price_xl,0)=0
    UNION ALL SELECT m.id,m.name,'Small',COALESCE(m.price,0)::numeric FROM public.menu_items m WHERE m.restaurant_id=v_restaurant AND (COALESCE(m.price_medium,0)>0 OR COALESCE(m.price_large,0)>0 OR COALESCE(m.price_xl,0)>0) AND COALESCE(m.price,0)>0
    UNION ALL SELECT m.id,m.name,'Medium',m.price_medium::numeric FROM public.menu_items m WHERE m.restaurant_id=v_restaurant AND m.price_medium>0
    UNION ALL SELECT m.id,m.name,'Large',m.price_large::numeric FROM public.menu_items m WHERE m.restaurant_id=v_restaurant AND m.price_large>0
    UNION ALL SELECT m.id,m.name,'XL',m.price_xl::numeric FROM public.menu_items m WHERE m.restaurant_id=v_restaurant AND m.price_xl>0
  ), costs AS (
    SELECT v.id,v.name,v.variant,v.price,count(r.id)::bigint ingredients,
      COALESCE(sum(r.quantity*i.cost_per_unit),0)::numeric(18,4) cost,
      COALESCE(bool_and(i.id IS NOT NULL AND i.cost_per_unit>0),false) reliable
    FROM variants v LEFT JOIN public.recipe_items r ON r.menu_item_id=v.id AND r.restaurant_id=v_restaurant AND r.variant_size=CASE WHEN v.variant='Standard' THEN '' ELSE v.variant END
    LEFT JOIN public.inventory i ON i.id=r.inventory_item_id AND i.restaurant_id=v_restaurant
    GROUP BY v.id,v.name,v.variant,v.price
  )
  SELECT c.id,c.name,c.variant,c.price,c.cost,c.ingredients,(c.ingredients>0 AND c.reliable),
    CASE WHEN c.ingredients>0 AND c.reliable THEN round(c.price-c.cost,4) ELSE NULL END,
    CASE WHEN c.ingredients>0 AND c.reliable AND c.price>0 THEN round((c.price-c.cost)/c.price*100,2) ELSE NULL END
  FROM costs c ORDER BY c.name,c.variant;
END $function$
;

CREATE OR REPLACE FUNCTION public.restaurant_settings_for_qr(p_qr_token uuid)
 RETURNS TABLE(latitude double precision, longitude double precision, order_radius_m integer, restaurant_id uuid)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT s.latitude, s.longitude, s.order_radius_m, t.restaurant_id
  FROM public.restaurant_tables t
  JOIN public.restaurant_settings s ON s.restaurant_id = t.restaurant_id
  JOIN public.restaurants r ON r.id = t.restaurant_id AND r.is_active
  WHERE t.qr_token = p_qr_token
  LIMIT 1
$function$
;

CREATE OR REPLACE FUNCTION public.restore_archived_order(p_restaurant_id uuid, p_order_id bigint, p_actor uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_archive public.archived_orders;
BEGIN
  IF (SELECT auth.role()) <> 'service_role' THEN RAISE EXCEPTION 'Archive restore requires the server service role.'; END IF;
  SELECT * INTO v_archive FROM public.archived_orders
  WHERE restaurant_id = p_restaurant_id AND order_id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Archived order was not found.'; END IF;
  IF v_archive.source_removed_at IS NULL THEN RAISE EXCEPTION 'The source order has not been safely archived yet.'; END IF;
  IF v_archive.restored_at IS NOT NULL THEN RAISE EXCEPTION 'This order has already been restored.'; END IF;
  IF EXISTS (SELECT 1 FROM public.orders WHERE id = p_order_id)
     OR EXISTS (SELECT 1 FROM public.orders WHERE restaurant_id = p_restaurant_id AND order_number = v_archive.order_number) THEN
    RAISE EXCEPTION 'An active order already uses this ID or order number.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.restaurants WHERE id = p_restaurant_id) THEN
    RAISE EXCEPTION 'The original restaurant no longer exists.';
  END IF;

  PERFORM set_config('app.order_archive_restore', 'true', true);
  INSERT INTO public.orders SELECT (jsonb_populate_record(NULL::public.orders, v_archive.order_snapshot)).*;
  INSERT INTO public.order_items
  SELECT (jsonb_populate_recordset(NULL::public.order_items, v_archive.order_items_snapshot)).*;

  UPDATE public.archived_orders SET restored_at = now(), restored_by = p_actor
  WHERE restaurant_id = p_restaurant_id AND order_id = p_order_id;
  IF v_archive.order_snapshot->>'customer_id' IS NOT NULL THEN
    PERFORM public.refresh_customer_order_totals_for_customer((v_archive.order_snapshot->>'customer_id')::bigint);
  END IF;
  -- Preserve generated identity sequences after reinserting original IDs.
  PERFORM setval(pg_get_serial_sequence('public.orders', 'id'),
                 GREATEST(COALESCE((SELECT max(id) FROM public.orders), 1), 1), true);
  PERFORM setval(pg_get_serial_sequence('public.order_items', 'id'),
                 GREATEST(COALESCE((SELECT max(id) FROM public.order_items), 1), 1), true);
  INSERT INTO public.order_archive_events(archive_id, restaurant_id, actor_user_id, action, details)
  VALUES (v_archive.archive_id, p_restaurant_id, p_actor, 'order_restored',
          jsonb_build_object('order_id', p_order_id, 'order_number', v_archive.order_number));
END;
$function$
;

CREATE OR REPLACE FUNCTION public.restore_inventory_for_order(p_order_id bigint)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_order_number text;
  v_deduction record;
  v_quantity_before numeric;
  v_quantity_after numeric;
BEGIN
  SELECT restaurant_order.order_number
    INTO v_order_number
  FROM public.orders AS restaurant_order
  WHERE restaurant_order.id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  FOR v_deduction IN
    SELECT
      transaction_row.inventory_item_id,
      transaction_row.quantity_change,
      transaction_row.unit_cost,
      inventory_item.item_name
    FROM public.inventory_transactions AS transaction_row
    JOIN public.inventory AS inventory_item
      ON inventory_item.id = transaction_row.inventory_item_id
    WHERE transaction_row.order_id = p_order_id
      AND transaction_row.transaction_type = 'order_deduction'
      AND NOT EXISTS (
        SELECT 1
        FROM public.inventory_transactions AS restoration
        WHERE restoration.order_id = p_order_id
          AND restoration.inventory_item_id = transaction_row.inventory_item_id
          AND restoration.transaction_type = 'order_restoration'
      )
    ORDER BY transaction_row.inventory_item_id
  LOOP
    SELECT inventory_item.quantity
      INTO v_quantity_before
    FROM public.inventory AS inventory_item
    WHERE inventory_item.id = v_deduction.inventory_item_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Cannot restore "%" because its inventory row is missing.',
        v_deduction.item_name;
    END IF;

    v_quantity_after := v_quantity_before + abs(v_deduction.quantity_change);

    UPDATE public.inventory
    SET quantity = v_quantity_after,
        updated_at = now()
    WHERE id = v_deduction.inventory_item_id;

    INSERT INTO public.inventory_transactions (
      inventory_item_id,
      order_id,
      order_number,
      transaction_type,
      quantity_change,
      quantity_before,
      quantity_after,
      unit_cost,
      reason
    ) VALUES (
      v_deduction.inventory_item_id,
      p_order_id,
      v_order_number,
      'order_restoration',
      abs(v_deduction.quantity_change),
      v_quantity_before,
      v_quantity_after,
      v_deduction.unit_cost,
      'Recipe ingredients returned for order ' || v_order_number
    );
  END LOOP;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.restore_inventory_for_order_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF current_setting('app.order_archive_operation', true) = 'true'
     AND (SELECT auth.role()) = 'service_role' AND TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  IF current_setting('app.order_archive_restore', true) = 'true'
     AND (SELECT auth.role()) = 'service_role' AND TG_OP = 'INSERT' THEN RETURN NEW; END IF;
  IF TG_OP = 'DELETE' THEN
    PERFORM public.restore_inventory_for_order(OLD.id);
    RETURN OLD;
  END IF;
  IF OLD.status = 'Cancelled' AND NEW.status <> 'Cancelled' THEN
    RAISE EXCEPTION 'A cancelled order cannot be reopened. Create a new order instead.';
  END IF;
  IF NEW.status = 'Cancelled' AND OLD.status IS DISTINCT FROM NEW.status THEN
    PERFORM public.restore_inventory_for_order(OLD.id);
  END IF;
  RETURN NEW;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.reverse_purchase_receipt(p_receipt_id uuid, p_reason text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_restaurant uuid; v_receipt public.purchase_receipts; v_order public.purchase_orders; v_reversal uuid; v_number text; v_line record; v_inventory public.inventory; v_source public.inventory_transactions; v_after numeric; v_reversal_item uuid; v_qty numeric; v_cost_after numeric;
  v_cost_history public.inventory_cost_history; v_later record; v_expected_quantity numeric; v_expected_cost numeric; v_without_quantity numeric; v_without_cost numeric; v_expected_next_cost numeric; v_without_next_cost numeric;
BEGIN
  v_restaurant:=public.current_restaurant_id();
  IF v_restaurant IS NULL OR public.current_staff_role() IS DISTINCT FROM 'admin' THEN RAISE EXCEPTION 'Administrator access is required to reverse a receipt.'; END IF;
  IF NULLIF(btrim(p_reason),'') IS NULL THEN RAISE EXCEPTION 'A reason is required to reverse a receipt.'; END IF;
  SELECT * INTO v_receipt FROM public.purchase_receipts WHERE id=p_receipt_id AND restaurant_id=v_restaurant FOR UPDATE;
  IF NOT FOUND OR v_receipt.status<>'Posted' THEN RAISE EXCEPTION 'Only an active posted receipt in this restaurant can be reversed.'; END IF;
  IF EXISTS(SELECT 1 FROM public.purchase_receipt_reversals WHERE receipt_id=v_receipt.id AND restaurant_id=v_restaurant) THEN RAISE EXCEPTION 'This receipt has already been reversed.'; END IF;
  SELECT * INTO v_order FROM public.purchase_orders WHERE id=v_receipt.purchase_order_id AND restaurant_id=v_restaurant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'The receipt purchase order was not found in this restaurant.'; END IF;
  IF EXISTS(SELECT 1 FROM public.purchase_receipt_items WHERE receipt_id=v_receipt.id AND restaurant_id=v_restaurant AND accepted_quantity>0 GROUP BY inventory_item_id HAVING count(*)>1) THEN
    RAISE EXCEPTION 'This receipt has multiple accepted lines for the same inventory item; its cost ledger cannot be safely replayed as a single receipt. Request an administrator accounting review.';
  END IF;
  PERFORM 1 FROM public.inventory i JOIN (SELECT DISTINCT inventory_item_id FROM public.purchase_receipt_items WHERE receipt_id=v_receipt.id AND restaurant_id=v_restaurant) x ON x.inventory_item_id=i.id
    WHERE i.restaurant_id=v_restaurant ORDER BY i.id FOR UPDATE OF i;
  v_reversal:=gen_random_uuid();
  v_number:='GR-REV-'||to_char(now(),'YYYYMMDD-HH24MISS')||'-'||upper(substr(replace(v_reversal::text,'-',''),1,6));
  INSERT INTO public.purchase_receipt_reversals(id,restaurant_id,receipt_id,reversal_number,reason,reversed_by)
    VALUES(v_reversal,v_restaurant,v_receipt.id,v_number,left(btrim(p_reason),500),auth.uid());
  FOR v_line IN SELECT * FROM public.purchase_receipt_items WHERE receipt_id=v_receipt.id AND restaurant_id=v_restaurant ORDER BY inventory_item_id,id LOOP
    v_qty:=v_line.accepted_quantity*v_line.inventory_units_per_purchase_unit;
    UPDATE public.purchase_order_items SET delivered_quantity=delivered_quantity-v_line.delivered_quantity,
      accepted_quantity=accepted_quantity-v_line.accepted_quantity,rejected_quantity=rejected_quantity-v_line.rejected_quantity
      WHERE id=v_line.purchase_order_item_id AND restaurant_id=v_restaurant
        AND delivered_quantity>=v_line.delivered_quantity AND accepted_quantity>=v_line.accepted_quantity AND rejected_quantity>=v_line.rejected_quantity;
    IF NOT FOUND THEN RAISE EXCEPTION 'Purchase order receipt totals are inconsistent; reversal is blocked.'; END IF;
    IF v_qty=0 THEN
      INSERT INTO public.purchase_receipt_reversal_items(restaurant_id,reversal_id,receipt_item_id,inventory_item_id,reversed_inventory_quantity,reversed_invoice_amount)
        VALUES(v_restaurant,v_reversal,v_line.id,v_line.inventory_item_id,0,v_line.allocated_invoice_amount);
      CONTINUE;
    END IF;
    SELECT * INTO v_inventory FROM public.inventory WHERE id=v_line.inventory_item_id AND restaurant_id=v_restaurant FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Inventory item % is no longer in the receipt restaurant.',v_line.inventory_item_id; END IF;
    SELECT * INTO v_source FROM public.inventory_transactions WHERE purchase_receipt_item_id=v_line.id AND inventory_item_id=v_line.inventory_item_id AND restaurant_id=v_restaurant AND transaction_type='stock_in' FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'The original stock receipt transaction is missing; reversal is blocked.'; END IF;
    SELECT * INTO v_cost_history FROM public.inventory_cost_history WHERE receipt_item_id=v_line.id AND inventory_item_id=v_line.inventory_item_id AND restaurant_id=v_restaurant FOR UPDATE;
    IF NOT FOUND OR v_source.quantity_change IS DISTINCT FROM v_qty OR v_source.quantity_before IS NULL OR v_source.quantity_after IS DISTINCT FROM v_source.quantity_before+v_qty THEN
      RAISE EXCEPTION 'The original stock receipt transaction or cost history is inconsistent; reversal is blocked.';
    END IF;
    IF NOT FOUND OR NOT v_cost_history.cost_basis_complete OR v_cost_history.received_inventory_quantity IS DISTINCT FROM v_qty
       OR v_source.unit_cost IS DISTINCT FROM v_cost_history.received_unit_cost THEN
      RAISE EXCEPTION 'The receipt cost history is missing or incomplete for %; its remaining weighted-average cost cannot be established safely, so reversal is blocked.',v_inventory.item_name;
    END IF;
    v_expected_quantity:=v_source.quantity_before;
    v_expected_cost:=v_cost_history.previous_unit_cost;
    v_without_quantity:=v_source.quantity_before;
    v_without_cost:=v_cost_history.previous_unit_cost;
    IF v_expected_quantity=0 THEN
      v_expected_next_cost:=v_cost_history.received_unit_cost;
    ELSIF v_expected_cost>0 THEN
      v_expected_next_cost:=round((v_expected_quantity*v_expected_cost+v_qty*v_cost_history.received_unit_cost)/(v_expected_quantity+v_qty),4);
    ELSE
      RAISE EXCEPTION 'The receipt starts from stock with an unknown cost basis for %; reversal is blocked.',v_inventory.item_name;
    END IF;
    v_expected_quantity:=v_expected_quantity+v_qty;
    IF v_cost_history.weighted_average_unit_cost IS DISTINCT FROM v_expected_next_cost THEN
      RAISE EXCEPTION 'The receipt weighted-average cost history is inconsistent for %; reversal is blocked.',v_inventory.item_name;
    END IF;
    FOR v_later IN
      SELECT t.id,t.transaction_type,t.quantity_change,t.quantity_before,t.quantity_after,t.unit_cost,t.purchase_receipt_item_id,t.purchase_receipt_reversal_item_id,
             ri.receipt_id,pr.status AS receipt_status,ch.previous_unit_cost,ch.received_unit_cost,ch.weighted_average_unit_cost,ch.cost_basis_complete,ch.received_inventory_quantity
      FROM public.inventory_transactions t
      LEFT JOIN public.purchase_receipt_items ri ON ri.id=t.purchase_receipt_item_id AND ri.restaurant_id=v_restaurant
      LEFT JOIN public.purchase_receipts pr ON pr.id=ri.receipt_id AND pr.restaurant_id=ri.restaurant_id
      LEFT JOIN public.inventory_cost_history ch ON ch.receipt_item_id=ri.id AND ch.restaurant_id=ri.restaurant_id
      WHERE t.inventory_item_id=v_line.inventory_item_id AND t.restaurant_id=v_restaurant AND t.id>v_source.id
      ORDER BY t.id
    LOOP
      IF v_later.transaction_type IS DISTINCT FROM 'stock_in' OR v_later.purchase_receipt_item_id IS NULL
         OR v_later.purchase_receipt_reversal_item_id IS NOT NULL OR v_later.receipt_status IS DISTINCT FROM 'Posted'
         OR NOT COALESCE(v_later.cost_basis_complete,false) OR v_later.received_inventory_quantity IS NULL
         OR v_later.quantity_change IS DISTINCT FROM v_later.received_inventory_quantity
         OR v_later.unit_cost IS DISTINCT FROM v_later.received_unit_cost
         OR v_later.quantity_before IS DISTINCT FROM v_expected_quantity
         OR v_later.quantity_after IS DISTINCT FROM v_expected_quantity+v_later.received_inventory_quantity
         OR v_later.previous_unit_cost IS DISTINCT FROM v_expected_cost THEN
        RAISE EXCEPTION 'A later stock movement or incomplete receipt cost history prevents a safe weighted-average replay for %; reverse is blocked.',v_inventory.item_name;
      END IF;
      IF v_expected_quantity=0 THEN
        v_expected_next_cost:=v_later.received_unit_cost;
      ELSIF v_expected_cost>0 THEN
        v_expected_next_cost:=round((v_expected_quantity*v_expected_cost+v_later.received_inventory_quantity*v_later.received_unit_cost)/(v_expected_quantity+v_later.received_inventory_quantity),4);
      ELSE
        RAISE EXCEPTION 'The later receipt cost cannot be replayed from an unknown cost basis for %; reversal is blocked.',v_inventory.item_name;
      END IF;
      IF v_later.weighted_average_unit_cost IS DISTINCT FROM v_expected_next_cost THEN
        RAISE EXCEPTION 'A later receipt weighted-average cost does not match the ledger for %; reversal is blocked.',v_inventory.item_name;
      END IF;
      IF v_without_quantity=0 THEN
        v_without_next_cost:=v_later.received_unit_cost;
      ELSIF v_without_cost>0 THEN
        v_without_next_cost:=round((v_without_quantity*v_without_cost+v_later.received_inventory_quantity*v_later.received_unit_cost)/(v_without_quantity+v_later.received_inventory_quantity),4);
      ELSE
        RAISE EXCEPTION 'Removing this receipt leaves later stock with no verifiable opening cost basis for %; reversal is blocked.',v_inventory.item_name;
      END IF;
      v_expected_quantity:=v_expected_quantity+v_later.received_inventory_quantity;
      v_expected_cost:=v_expected_next_cost;
      v_without_quantity:=v_without_quantity+v_later.received_inventory_quantity;
      v_without_cost:=v_without_next_cost;
    END LOOP;
    IF v_expected_quantity IS DISTINCT FROM v_inventory.quantity OR v_expected_cost IS DISTINCT FROM v_inventory.cost_per_unit THEN
      RAISE EXCEPTION 'The current quantity or weighted-average cost for % does not reconcile with its receipt ledger; reversal is blocked.',v_inventory.item_name;
    END IF;
    v_after:=v_without_quantity;
    IF v_after<0 OR v_after IS DISTINCT FROM v_inventory.quantity-v_qty THEN
      RAISE EXCEPTION 'Replaying receipt costs would produce an invalid remaining quantity for %; reversal is blocked.',v_inventory.item_name;
    END IF;
    v_cost_after:=CASE WHEN v_after=0 THEN 0 ELSE v_without_cost END;
    INSERT INTO public.purchase_receipt_reversal_items(restaurant_id,reversal_id,receipt_item_id,inventory_item_id,reversed_inventory_quantity,reversed_invoice_amount,inventory_cost_before,inventory_cost_after)
      VALUES(v_restaurant,v_reversal,v_line.id,v_line.inventory_item_id,v_qty,v_line.allocated_invoice_amount,v_inventory.cost_per_unit,v_cost_after) RETURNING id INTO v_reversal_item;
    UPDATE public.inventory SET quantity=v_after,cost_per_unit=v_cost_after,updated_at=now() WHERE id=v_inventory.id AND restaurant_id=v_restaurant;
    INSERT INTO public.inventory_transactions(inventory_item_id,transaction_type,quantity_change,quantity_before,quantity_after,unit_cost,reason,purchase_receipt_reversal_item_id)
      VALUES(v_inventory.id,'stock_out',-v_qty,v_inventory.quantity,v_after,v_inventory.cost_per_unit,'Receipt reversal '||v_number||': '||left(btrim(p_reason),350),v_reversal_item);
  END LOOP;
  UPDATE public.purchase_receipts SET status='Reversed' WHERE id=v_receipt.id AND restaurant_id=v_restaurant AND status='Posted';
  IF NOT FOUND THEN RAISE EXCEPTION 'Receipt status changed during reversal; transaction was cancelled.'; END IF;
  UPDATE public.purchase_orders po SET status=CASE
    WHEN NOT EXISTS(SELECT 1 FROM public.purchase_order_items i WHERE i.purchase_order_id=po.id AND i.restaurant_id=v_restaurant AND i.delivered_quantity<i.ordered_quantity) THEN 'Received'
    WHEN EXISTS(SELECT 1 FROM public.purchase_order_items i WHERE i.purchase_order_id=po.id AND i.restaurant_id=v_restaurant AND i.delivered_quantity>0) THEN 'Partially Received'
    ELSE 'Sent' END,updated_at=now()
    WHERE po.id=v_order.id AND po.restaurant_id=v_restaurant;
  UPDATE public.supplier_inventory_items si SET last_purchase_unit_cost=(
    SELECT ri.landed_unit_cost FROM public.purchase_receipt_items ri JOIN public.purchase_receipts pr ON pr.id=ri.receipt_id AND pr.restaurant_id=ri.restaurant_id
    WHERE pr.status='Posted' AND pr.restaurant_id=v_restaurant AND ri.inventory_item_id=si.inventory_item_id AND si.supplier_id=v_order.supplier_id AND EXISTS (SELECT 1 FROM public.purchase_orders po2 WHERE po2.id=pr.purchase_order_id AND po2.restaurant_id=v_restaurant AND po2.supplier_id=v_order.supplier_id)
    ORDER BY pr.received_at DESC,ri.created_at DESC LIMIT 1),updated_at=now()
    WHERE si.restaurant_id=v_restaurant AND si.supplier_id=v_order.supplier_id
      AND si.inventory_item_id IN (SELECT inventory_item_id FROM public.purchase_receipt_items WHERE receipt_id=v_receipt.id AND restaurant_id=v_restaurant);
  RETURN v_reversal;
END $function$
;

CREATE OR REPLACE FUNCTION public.reverse_supplier_payment(p_payment_id uuid, p_reason text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_payment public.supplier_payments; v_new uuid;
BEGIN
  IF public.current_staff_role() IS DISTINCT FROM 'admin' OR public.current_restaurant_id() IS NULL THEN RAISE EXCEPTION 'Administrator access is required.'; END IF;
  IF NULLIF(btrim(p_reason),'') IS NULL THEN RAISE EXCEPTION 'A reason is required to reverse a supplier payment.'; END IF;
  SELECT * INTO v_payment FROM public.supplier_payments WHERE id=p_payment_id AND restaurant_id=public.current_restaurant_id() AND reverses_payment_id IS NULL FOR UPDATE;
  IF NOT FOUND OR EXISTS(SELECT 1 FROM public.supplier_payments WHERE reverses_payment_id=p_payment_id AND restaurant_id=v_payment.restaurant_id) THEN RAISE EXCEPTION 'Payment is missing or already reversed.'; END IF;
  INSERT INTO public.supplier_payments(restaurant_id,supplier_id,purchase_order_id,amount,payment_method,paid_at,reference,notes,idempotency_key,reverses_payment_id,created_by)
  VALUES(v_payment.restaurant_id,v_payment.supplier_id,v_payment.purchase_order_id,v_payment.amount,v_payment.payment_method,now(),v_payment.reference,'Reversal: '||left(btrim(p_reason),500),gen_random_uuid(),v_payment.id,auth.uid()) RETURNING id INTO v_new;
  RETURN v_new;
END $function$
;

CREATE OR REPLACE FUNCTION public.rls_auto_enable()
 RETURNS event_trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  cmd record;
  tbl name;
BEGIN
  FOR cmd IN
    SELECT *
    FROM pg_event_trigger_ddl_commands()
    WHERE command_tag IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      AND object_type IN ('table','partitioned table')
  LOOP
     IF cmd.schema_name IS NOT NULL AND cmd.schema_name IN ('public') AND cmd.schema_name NOT IN ('pg_catalog','information_schema') AND cmd.schema_name NOT LIKE 'pg_toast%' AND cmd.schema_name NOT LIKE 'pg_temp%' THEN
      BEGIN
        SELECT c.relname INTO tbl FROM pg_catalog.pg_class c WHERE c.oid = cmd.objid;
        EXECUTE format('alter table if exists %I.%I enable row level security', cmd.schema_name, tbl);
        RAISE LOG 'rls_auto_enable: enabled RLS on %', cmd.object_identity;
      EXCEPTION
        WHEN OTHERS THEN
          RAISE LOG 'rls_auto_enable: failed to enable RLS on %', cmd.object_identity;
      END;
     ELSE
        RAISE LOG 'rls_auto_enable: skip % (either system schema or not in enforced list: %.)', cmd.object_identity, cmd.schema_name;
     END IF;
  END LOOP;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.save_menu_deal(p_deal_id bigint, p_name text, p_discount_percentage numeric, p_image_url text, p_items jsonb)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_deal_id bigint;
BEGIN
  IF public.current_staff_role() IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'Only an administrator can manage menu deals.';
  END IF;
  IF length(trim(COALESCE(p_name, ''))) = 0 THEN
    RAISE EXCEPTION 'Enter a name for this deal.';
  END IF;
  IF p_discount_percentage IS NULL OR p_discount_percentage < 0 OR p_discount_percentage > 100 THEN
    RAISE EXCEPTION 'Deal discount must be between 0 and 100 percent.';
  END IF;
  IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Add at least one menu item to this deal.';
  END IF;
  IF jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Add at least one menu item to this deal.';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(p_items) AS entry(value)
    WHERE COALESCE((entry.value->>'menu_item_id')::bigint, 0) <= 0
       OR COALESCE((entry.value->>'quantity')::integer, 0) <= 0
  ) THEN
    RAISE EXCEPTION 'Deal items need a valid menu item and quantity.';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(p_items) AS entry(value)
    LEFT JOIN public.menu_items AS menu_item
      ON menu_item.id = (entry.value->>'menu_item_id')::bigint
    WHERE menu_item.id IS NULL
  ) THEN
    RAISE EXCEPTION 'Remove menu items that no longer exist before saving this deal.';
  END IF;

  IF p_deal_id IS NULL THEN
    INSERT INTO public.menu_deals (name, discount_percentage, image_url, is_available)
    VALUES (trim(p_name), p_discount_percentage, NULLIF(trim(COALESCE(p_image_url, '')), ''), true)
    RETURNING id INTO v_deal_id;
  ELSE
    UPDATE public.menu_deals
    SET name = trim(p_name),
        discount_percentage = p_discount_percentage,
        image_url = NULLIF(trim(COALESCE(p_image_url, '')), ''),
        updated_at = now()
    WHERE id = p_deal_id
    RETURNING id INTO v_deal_id;
    IF v_deal_id IS NULL THEN
      RAISE EXCEPTION 'This deal no longer exists.';
    END IF;
    DELETE FROM public.menu_deal_items WHERE deal_id = v_deal_id;
  END IF;

  INSERT INTO public.menu_deal_items (deal_id, menu_item_id, quantity)
  SELECT v_deal_id, (entry.value->>'menu_item_id')::bigint, (entry.value->>'quantity')::integer
  FROM jsonb_array_elements(p_items) AS entry(value);

  RETURN v_deal_id;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.save_menu_item_modifiers(p_menu_item_id bigint, p_groups jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_group jsonb; v_option jsonb; v_group_id bigint; v_sort integer := 0; v_option_sort integer;
BEGIN
  IF public.current_staff_role() IS DISTINCT FROM 'admin' THEN RAISE EXCEPTION 'Only an administrator can edit menu choices.'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.menu_items WHERE id = p_menu_item_id) THEN RAISE EXCEPTION 'Menu item not found.'; END IF;
  IF jsonb_typeof(p_groups) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Invalid menu choices.'; END IF;
  DELETE FROM public.menu_item_modifier_groups WHERE menu_item_id = p_menu_item_id;
  FOR v_group IN SELECT value FROM jsonb_array_elements(p_groups) LOOP
    IF length(trim(COALESCE(v_group->>'name',''))) = 0 OR jsonb_typeof(v_group->'options') IS DISTINCT FROM 'array' OR jsonb_array_length(v_group->'options') = 0 THEN RAISE EXCEPTION 'Each choice group needs a name and at least one option.'; END IF;
    IF COALESCE(v_group->>'selection_mode','multiple') NOT IN ('single','multiple') THEN RAISE EXCEPTION 'Invalid choice selection mode.'; END IF;
    INSERT INTO public.menu_item_modifier_groups(menu_item_id,name,selection_mode,required,sort_order)
    VALUES(p_menu_item_id,trim(v_group->>'name'),COALESCE(v_group->>'selection_mode','multiple'),COALESCE((v_group->>'required')::boolean,false),v_sort)
    RETURNING id INTO v_group_id;
    v_option_sort := 0;
    FOR v_option IN SELECT value FROM jsonb_array_elements(v_group->'options') LOOP
      IF length(trim(COALESCE(v_option->>'name',''))) = 0 OR COALESCE((v_option->>'price_delta')::numeric,0) < 0 THEN RAISE EXCEPTION 'Each option needs a name and a nonnegative price.'; END IF;
      INSERT INTO public.menu_item_modifier_options(group_id,name,price_delta,sort_order)
      VALUES(v_group_id,trim(v_option->>'name'),COALESCE((v_option->>'price_delta')::numeric,0),v_option_sort);
      v_option_sort := v_option_sort + 1;
    END LOOP;
    v_sort := v_sort + 1;
  END LOOP;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.save_purchase_order(p_purchase_order_id uuid, p_supplier_id uuid, p_order_date date, p_expected_delivery_date date, p_discount_amount numeric, p_tax_amount numeric, p_additional_charges numeric, p_notes text, p_items jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_restaurant uuid; v_order uuid; v_number text; v_line jsonb; v_item record; v_subtotal numeric(18,4) := 0; v_line_discount numeric(18,4) := 0; v_line_tax numeric(18,4) := 0; v_discount numeric(18,4); v_tax numeric(18,4); v_charges numeric(18,4); v_ext numeric(18,4); v_this_discount numeric(18,4); v_this_tax numeric(18,4);
BEGIN
  v_restaurant := public.current_restaurant_id();
  IF public.current_staff_role() IS DISTINCT FROM 'admin' OR v_restaurant IS NULL THEN RAISE EXCEPTION 'Administrator access for the selected restaurant is required.'; END IF;
  IF jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN RAISE EXCEPTION 'Add at least one purchase item.'; END IF;
  IF p_discount_amount < 0 OR p_tax_amount < 0 OR p_additional_charges < 0 THEN RAISE EXCEPTION 'Purchase totals cannot be negative.'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.suppliers WHERE id=p_supplier_id AND restaurant_id=v_restaurant AND is_active) THEN RAISE EXCEPTION 'Select an active supplier in this restaurant.'; END IF;
  IF p_purchase_order_id IS NULL THEN
    v_order := gen_random_uuid();
    v_number := public.next_purchase_number(v_restaurant,COALESCE(p_order_date,current_date));
    INSERT INTO public.purchase_orders(id,restaurant_id,supplier_id,purchase_number,order_date,expected_delivery_date,notes,created_by)
    VALUES(v_order,v_restaurant,p_supplier_id,v_number,COALESCE(p_order_date,current_date),p_expected_delivery_date,p_notes,auth.uid());
  ELSE
    v_order := p_purchase_order_id;
    PERFORM 1 FROM public.purchase_orders WHERE id=v_order AND restaurant_id=v_restaurant AND status='Draft' FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Only a draft purchase order in this restaurant can be edited.'; END IF;
    UPDATE public.purchase_orders SET supplier_id=p_supplier_id,order_date=COALESCE(p_order_date,current_date),expected_delivery_date=p_expected_delivery_date,notes=p_notes,updated_at=now()
    WHERE id=v_order AND restaurant_id=v_restaurant;
    DELETE FROM public.purchase_order_items WHERE purchase_order_id=v_order AND restaurant_id=v_restaurant;
  END IF;
  FOR v_line IN SELECT value FROM jsonb_array_elements(p_items) LOOP
    SELECT id,item_name,unit,restaurant_id INTO v_item FROM public.inventory WHERE id=(v_line->>'inventory_item_id')::bigint AND restaurant_id=v_restaurant FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'A purchase line references an inventory item outside this restaurant.'; END IF;
    IF NULLIF(v_line->>'supplier_inventory_item_id','') IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.supplier_inventory_items si WHERE si.id=(v_line->>'supplier_inventory_item_id')::uuid
        AND si.restaurant_id=v_restaurant AND si.supplier_id=p_supplier_id AND si.inventory_item_id=v_item.id
    ) THEN RAISE EXCEPTION 'Supplier item does not match the selected supplier and inventory item.'; END IF;
    IF COALESCE((v_line->>'ordered_quantity')::numeric,0) <= 0 OR COALESCE((v_line->>'inventory_units_per_purchase_unit')::numeric,0) <= 0 OR COALESCE((v_line->>'unit_cost')::numeric,-1) < 0 THEN RAISE EXCEPTION 'Purchase quantities, conversions and costs are invalid.'; END IF;
    v_ext := (v_line->>'ordered_quantity')::numeric * (v_line->>'unit_cost')::numeric;
    v_this_discount := COALESCE((v_line->>'discount_amount')::numeric,0);
    v_this_tax := COALESCE((v_line->>'tax_amount')::numeric,0);
    IF v_this_discount < 0 OR v_this_discount > v_ext OR v_this_tax < 0 THEN RAISE EXCEPTION 'Purchase line discount or tax is invalid.'; END IF;
    INSERT INTO public.purchase_order_items(restaurant_id,purchase_order_id,inventory_item_id,supplier_inventory_item_id,item_description,ordered_quantity,purchase_unit,inventory_unit,inventory_units_per_purchase_unit,unit_cost,discount_amount,tax_amount)
    VALUES(v_restaurant,v_order,v_item.id,NULLIF(v_line->>'supplier_inventory_item_id','')::uuid,COALESCE(NULLIF(v_line->>'item_description',''),v_item.item_name),
      (v_line->>'ordered_quantity')::numeric,COALESCE(NULLIF(v_line->>'purchase_unit',''),v_item.unit),v_item.unit,
      (v_line->>'inventory_units_per_purchase_unit')::numeric,(v_line->>'unit_cost')::numeric,v_this_discount,v_this_tax);
    v_subtotal := v_subtotal + v_ext; v_line_discount := v_line_discount + v_this_discount; v_line_tax := v_line_tax + v_this_tax;
  END LOOP;
  v_discount := COALESCE(p_discount_amount,0) + v_line_discount; v_tax := COALESCE(p_tax_amount,0) + v_line_tax; v_charges := COALESCE(p_additional_charges,0);
  IF v_discount > v_subtotal THEN RAISE EXCEPTION 'Discount cannot exceed the purchase subtotal.'; END IF;
  UPDATE public.purchase_orders SET subtotal=v_subtotal,discount_amount=v_discount,tax_amount=v_tax,additional_charges=v_charges,
    grand_total=v_subtotal-v_discount+v_tax+v_charges,updated_at=now() WHERE id=v_order AND restaurant_id=v_restaurant;
  RETURN v_order;
END $function$
;

CREATE OR REPLACE FUNCTION public.save_waiter_assignments(p_waiter_id uuid, p_table_ids bigint[])
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_restaurant uuid := public.current_restaurant_id();
  v_ids bigint[] := coalesce(
    (select array_agg(distinct x) from unnest(p_table_ids) as x), '{}'
  );
  v_found int;
begin
  if v_restaurant is null
     or public.current_staff_role() not in ('owner', 'admin') then
    raise exception 'Only owner or admin can change waiter assignments';
  end if;

  select count(*) into v_found
  from public.restaurant_tables
  where id = any(v_ids) and restaurant_id = v_restaurant;
  if v_found <> coalesce(array_length(v_ids, 1), 0) then
    raise exception 'Some selected tables were not found';
  end if;

  update public.waiter_table_assignments
  set removed_at = now(), removal_reason = 'manual'
  where restaurant_id = v_restaurant
    and waiter_id = p_waiter_id
    and removed_at is null
    and not (table_id = any(v_ids));

  insert into public.waiter_table_assignments (restaurant_id, table_id, waiter_id)
  select v_restaurant, t, p_waiter_id
  from unnest(v_ids) as t
  where not exists (
    select 1 from public.waiter_table_assignments a
    where a.restaurant_id = v_restaurant
      and a.waiter_id = p_waiter_id
      and a.table_id = t
      and a.removed_at is null
  );
end;
$function$
;

CREATE OR REPLACE FUNCTION public.set_kitchen_order_prep_time(p_order_id bigint, p_minutes integer)
 RETURNS TABLE(estimated_minutes integer, ready_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF COALESCE(public.current_staff_role() NOT IN ('admin', 'kitchen'), true)
     OR public.current_restaurant_id() IS NULL THEN
    RAISE EXCEPTION 'Only kitchen staff or an administrator can set a prep time.';
  END IF;
  IF p_minutes IS NULL OR p_minutes < 1 OR p_minutes > 240 THEN
    RAISE EXCEPTION 'Choose a prep time between 1 and 240 minutes.';
  END IF;
  RETURN QUERY
  UPDATE public.orders AS restaurant_order
  SET estimated_minutes = p_minutes, ready_at = now() + make_interval(mins => p_minutes), updated_at = now()
  WHERE restaurant_order.id = p_order_id
    AND restaurant_order.restaurant_id = public.current_restaurant_id()
    AND restaurant_order.status = 'Preparing'
  RETURNING restaurant_order.estimated_minutes, restaurant_order.ready_at;
  IF NOT FOUND THEN RAISE EXCEPTION 'This order is no longer being prepared in this restaurant. Refresh the kitchen display.'; END IF;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.set_purchase_order_status(p_purchase_order_id uuid, p_status text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_order public.purchase_orders;
BEGIN
  IF public.current_staff_role() IS DISTINCT FROM 'admin' OR public.current_restaurant_id() IS NULL THEN RAISE EXCEPTION 'Administrator access is required.'; END IF;
  SELECT * INTO v_order FROM public.purchase_orders WHERE id=p_purchase_order_id AND restaurant_id=public.current_restaurant_id() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Purchase order not found in this restaurant.'; END IF;
  IF v_order.status NOT IN ('Draft','Sent','Partially Received') THEN RAISE EXCEPTION 'This purchase order can no longer be changed.'; END IF;
  IF p_status='Sent' AND v_order.status='Draft' THEN UPDATE public.purchase_orders SET status='Sent',sent_at=now(),updated_at=now() WHERE id=v_order.id;
  ELSIF p_status='Cancelled' AND v_order.status IN ('Draft','Sent') AND NOT EXISTS(SELECT 1 FROM public.purchase_receipts WHERE purchase_order_id=v_order.id AND restaurant_id=v_order.restaurant_id AND status='Posted') THEN
    UPDATE public.purchase_orders SET status='Cancelled',updated_at=now() WHERE id=v_order.id;
  ELSE RAISE EXCEPTION 'Unsupported purchase order status transition.'; END IF;
END $function$
;

CREATE OR REPLACE FUNCTION public.set_waiter_table_status(p_table_id bigint, p_status text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF public.current_staff_role() IS DISTINCT FROM 'waiter' OR public.current_restaurant_id() IS NULL THEN
    RAISE EXCEPTION 'Only waiters can use this table-status action.';
  END IF;
  IF p_status NOT IN ('Available', 'Occupied') THEN
    RAISE EXCEPTION 'Waiters can set a table to Available or Occupied only.';
  END IF;
  UPDATE public.restaurant_tables
  SET status = p_status, updated_at = now()
  WHERE id = p_table_id AND restaurant_id = public.current_restaurant_id();
  IF NOT FOUND THEN RAISE EXCEPTION 'That table could not be found in this restaurant.'; END IF;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.start_guest_table_session(p_qr_token uuid)
 RETURNS TABLE(session_token uuid, table_name text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_table public.restaurant_tables;
  v_session public.table_sessions;
BEGIN
  SELECT * INTO v_table
  FROM public.restaurant_tables
  WHERE qr_token = p_qr_token
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'This table QR code is not valid.'; END IF;

  SELECT * INTO v_session
  FROM public.table_sessions
  WHERE restaurant_table_id = v_table.id AND status = 'active'
  FOR UPDATE;

  IF v_session.id IS NULL THEN
    IF v_table.status = 'Occupied' THEN
      RAISE EXCEPTION 'This table is finishing its previous visit. Please ask a staff member for help.';
    END IF;
    INSERT INTO public.table_sessions (restaurant_table_id)
    VALUES (v_table.id)
    RETURNING * INTO v_session;
    IF v_table.status <> 'Occupied' THEN
      UPDATE public.restaurant_tables SET status = 'Occupied', updated_at = now()
      WHERE id = v_table.id;
    END IF;
  END IF;

  RETURN QUERY SELECT v_session.session_token, v_table.table_number;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.start_guest_table_session_for_visitor(p_qr_token uuid, p_visitor_token uuid)
 RETURNS TABLE(session_token uuid, table_name text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_table public.restaurant_tables;
  v_session public.table_sessions;
BEGIN
  IF p_visitor_token IS NULL THEN RAISE EXCEPTION 'Missing visitor id.'; END IF;

  SELECT * INTO v_table
  FROM public.restaurant_tables
  WHERE qr_token = p_qr_token
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'This table QR code is not valid.'; END IF;

  SELECT * INTO v_session
  FROM public.table_sessions AS ts
  WHERE ts.restaurant_table_id = v_table.id AND ts.status = 'active'
  FOR UPDATE;

  IF v_session.id IS NULL THEN
    IF v_table.status = 'Occupied' THEN
      RAISE EXCEPTION 'This table is finishing its previous visit. Please ask a staff member for help.';
    END IF;
    INSERT INTO public.table_sessions (restaurant_table_id)
    VALUES (v_table.id)
    RETURNING * INTO v_session;
    IF v_table.status <> 'Occupied' THEN
      UPDATE public.restaurant_tables SET status = 'Occupied', updated_at = now()
      WHERE id = v_table.id;
    END IF;
    INSERT INTO public.table_session_visitors (session_id, visitor_token)
    VALUES (v_session.id, p_visitor_token);
  ELSIF EXISTS (
    SELECT 1 FROM public.table_session_visitors AS v
    WHERE v.session_id = v_session.id AND v.visitor_token = p_visitor_token
  ) THEN
    NULL; -- this device already belongs to the visit
  ELSIF NOT EXISTS (
    SELECT 1 FROM public.table_session_visitors AS v WHERE v.session_id = v_session.id
  ) THEN
    -- Visit created by staff/POS or before this feature: the first guest to scan claims it.
    INSERT INTO public.table_session_visitors (session_id, visitor_token)
    VALUES (v_session.id, p_visitor_token);
  ELSE
    RAISE EXCEPTION 'TABLE_OCCUPIED: this table already has an active visit.';
  END IF;

  RETURN QUERY SELECT v_session.session_token, v_table.table_number;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.stock_adjustment(p_inventory_item_id bigint, p_new_quantity numeric, p_reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_before NUMERIC;
    v_change NUMERIC;
    v_cost NUMERIC;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Authentication required';
    END IF;

    IF p_new_quantity IS NULL OR p_new_quantity < 0 THEN
        RAISE EXCEPTION 'New quantity cannot be negative';
    END IF;

    SELECT quantity, cost_per_unit
    INTO v_before, v_cost
    FROM public.inventory
    WHERE id = p_inventory_item_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Inventory item not found';
    END IF;

    v_change := p_new_quantity - v_before;

    IF v_change = 0 THEN
        RETURN jsonb_build_object(
            'success', true,
            'message', 'Quantity is already correct',
            'quantity_after', v_before
        );
    END IF;

    UPDATE public.inventory
    SET quantity = p_new_quantity,
        updated_at = NOW()
    WHERE id = p_inventory_item_id;

    INSERT INTO public.inventory_transactions (
        inventory_item_id,
        transaction_type,
        quantity_change,
        quantity_before,
        quantity_after,
        unit_cost,
        reason
    )
    VALUES (
        p_inventory_item_id,
        'adjustment',
        v_change,
        v_before,
        p_new_quantity,
        v_cost,
        p_reason
    );

    RETURN jsonb_build_object(
        'success', true,
        'quantity_before', v_before,
        'quantity_after', p_new_quantity,
        'quantity_change', v_change
    );
END;
$function$
;

CREATE OR REPLACE FUNCTION public.stock_in(p_inventory_item_id bigint, p_quantity numeric, p_unit_cost numeric DEFAULT NULL::numeric, p_reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_before NUMERIC;
    v_after NUMERIC;
    v_cost NUMERIC;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Authentication required';
    END IF;

    IF p_quantity IS NULL OR p_quantity <= 0 THEN
        RAISE EXCEPTION 'Quantity must be greater than zero';
    END IF;

    IF p_unit_cost IS NOT NULL AND p_unit_cost < 0 THEN
        RAISE EXCEPTION 'Unit cost cannot be negative';
    END IF;

    SELECT quantity, cost_per_unit
    INTO v_before, v_cost
    FROM public.inventory
    WHERE id = p_inventory_item_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Inventory item not found';
    END IF;

    v_after := v_before + p_quantity;

    UPDATE public.inventory
    SET quantity = v_after,
        updated_at = NOW()
    WHERE id = p_inventory_item_id;

    INSERT INTO public.inventory_transactions (
        inventory_item_id,
        transaction_type,
        quantity_change,
        quantity_before,
        quantity_after,
        unit_cost,
        reason
    )
    VALUES (
        p_inventory_item_id,
        'stock_in',
        p_quantity,
        v_before,
        v_after,
        COALESCE(p_unit_cost, v_cost),
        p_reason
    );

    RETURN jsonb_build_object(
        'success', true,
        'quantity_before', v_before,
        'quantity_after', v_after
    );
END;
$function$
;

CREATE OR REPLACE FUNCTION public.stock_out(p_inventory_item_id bigint, p_quantity numeric, p_reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_before NUMERIC;
    v_after NUMERIC;
    v_cost NUMERIC;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Authentication required';
    END IF;

    IF p_quantity IS NULL OR p_quantity <= 0 THEN
        RAISE EXCEPTION 'Quantity must be greater than zero';
    END IF;

    SELECT quantity, cost_per_unit
    INTO v_before, v_cost
    FROM public.inventory
    WHERE id = p_inventory_item_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Inventory item not found';
    END IF;

    IF v_before < p_quantity THEN
        RAISE EXCEPTION 'Insufficient stock. Available: %', v_before;
    END IF;

    v_after := v_before - p_quantity;

    UPDATE public.inventory
    SET quantity = v_after,
        updated_at = NOW()
    WHERE id = p_inventory_item_id;

    INSERT INTO public.inventory_transactions (
        inventory_item_id,
        transaction_type,
        quantity_change,
        quantity_before,
        quantity_after,
        unit_cost,
        reason
    )
    VALUES (
        p_inventory_item_id,
        'stock_out',
        -p_quantity,
        v_before,
        v_after,
        v_cost,
        p_reason
    );

    RETURN jsonb_build_object(
        'success', true,
        'quantity_before', v_before,
        'quantity_after', v_after
    );
END;
$function$
;

CREATE OR REPLACE FUNCTION public.supplier_account_summary()
 RETURNS TABLE(supplier_id uuid, supplier_name text, total_purchases numeric, total_paid numeric, outstanding_balance numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT s.id,s.supplier_name,
    COALESCE(sum(ri.invoice_total) FILTER (WHERE r.id IS NOT NULL),0)::numeric,
    COALESCE((SELECT sum(CASE WHEN p.reverses_payment_id IS NULL THEN p.amount ELSE -p.amount END) FROM public.supplier_payments p WHERE p.supplier_id=s.id AND p.restaurant_id=s.restaurant_id),0)::numeric,
    (COALESCE(sum(ri.invoice_total) FILTER (WHERE r.id IS NOT NULL),0)
      - COALESCE((SELECT sum(CASE WHEN p.reverses_payment_id IS NULL THEN p.amount ELSE -p.amount END) FROM public.supplier_payments p WHERE p.supplier_id=s.id AND p.restaurant_id=s.restaurant_id),0))::numeric
  FROM public.suppliers s
  LEFT JOIN public.purchase_orders po ON po.supplier_id=s.id AND po.restaurant_id=s.restaurant_id
  LEFT JOIN public.purchase_receipts r ON r.purchase_order_id=po.id AND r.restaurant_id=po.restaurant_id AND r.status='Posted'
  LEFT JOIN LATERAL (SELECT COALESCE(sum(allocated_invoice_amount),0)::numeric invoice_total FROM public.purchase_receipt_items x WHERE x.receipt_id=r.id AND x.restaurant_id=r.restaurant_id) ri ON true
  WHERE s.restaurant_id=public.current_restaurant_id() AND public.current_staff_role()='admin'
  GROUP BY s.id,s.supplier_name,s.restaurant_id
$function$
;

CREATE OR REPLACE FUNCTION public.supplier_cost_history_report(p_from date DEFAULT NULL::date, p_to date DEFAULT NULL::date)
 RETURNS TABLE(inventory_item_id bigint, item_name text, unit text, supplier_name text, receipt_number text, supplier_invoice_number text, received_at timestamp with time zone, received_quantity numeric, allocated_invoice_amount numeric, unit_cost numeric, previous_average numeric, new_average numeric, rejected_quantity numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT i.id,i.item_name,i.unit,s.supplier_name,pr.receipt_number,pr.supplier_invoice_number,pr.received_at,
    ri.accepted_quantity*ri.inventory_units_per_purchase_unit,ri.allocated_invoice_amount,
    CASE WHEN ri.accepted_quantity>0 THEN ri.allocated_invoice_amount/(ri.accepted_quantity*ri.inventory_units_per_purchase_unit) ELSE 0 END,
    ch.previous_unit_cost,ch.weighted_average_unit_cost,ri.rejected_quantity
  FROM public.purchase_receipt_items ri JOIN public.purchase_receipts pr ON pr.id=ri.receipt_id AND pr.restaurant_id=ri.restaurant_id
  JOIN public.purchase_orders po ON po.id=pr.purchase_order_id AND po.restaurant_id=pr.restaurant_id
  JOIN public.suppliers s ON s.id=po.supplier_id AND s.restaurant_id=po.restaurant_id
  JOIN public.inventory i ON i.id=ri.inventory_item_id AND i.restaurant_id=ri.restaurant_id
  LEFT JOIN public.inventory_cost_history ch ON ch.receipt_item_id=ri.id AND ch.restaurant_id=ri.restaurant_id
  WHERE ri.restaurant_id=public.current_restaurant_id() AND COALESCE(public.current_staff_role(),'') IN ('admin','kitchen')
    AND pr.status='Posted'
    AND (p_from IS NULL OR pr.received_at::date>=p_from) AND (p_to IS NULL OR pr.received_at::date<=p_to)
  ORDER BY pr.received_at DESC
$function$
;

CREATE OR REPLACE FUNCTION public.supplier_purchase_report(p_from date DEFAULT NULL::date, p_to date DEFAULT NULL::date)
 RETURNS TABLE(purchase_order_id uuid, purchase_number text, supplier_id uuid, supplier_name text, order_date date, status text, received_amount numeric, paid_amount numeric, outstanding_amount numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT po.id,po.purchase_number,po.supplier_id,s.supplier_name,po.order_date,po.status,
    COALESCE(sum(ri.invoice_total) FILTER (WHERE r.id IS NOT NULL),0)::numeric,
    COALESCE((SELECT sum(CASE WHEN p.reverses_payment_id IS NULL THEN p.amount ELSE -p.amount END) FROM public.supplier_payments p WHERE p.purchase_order_id=po.id AND p.restaurant_id=po.restaurant_id),0)::numeric,
    (COALESCE(sum(ri.invoice_total) FILTER (WHERE r.id IS NOT NULL),0)-COALESCE((SELECT sum(CASE WHEN p.reverses_payment_id IS NULL THEN p.amount ELSE -p.amount END) FROM public.supplier_payments p WHERE p.purchase_order_id=po.id AND p.restaurant_id=po.restaurant_id),0))::numeric
  FROM public.purchase_orders po JOIN public.suppliers s ON s.id=po.supplier_id AND s.restaurant_id=po.restaurant_id
  LEFT JOIN public.purchase_receipts r ON r.purchase_order_id=po.id AND r.restaurant_id=po.restaurant_id AND r.status='Posted'
  LEFT JOIN LATERAL (SELECT COALESCE(sum(allocated_invoice_amount),0)::numeric invoice_total FROM public.purchase_receipt_items x WHERE x.receipt_id=r.id AND x.restaurant_id=r.restaurant_id) ri ON true
  WHERE po.restaurant_id=public.current_restaurant_id() AND public.current_staff_role()='admin'
    AND (p_from IS NULL OR po.order_date>=p_from) AND (p_to IS NULL OR po.order_date<=p_to)
  GROUP BY po.id,s.supplier_name ORDER BY po.order_date DESC,po.purchase_number DESC
$function$
;

CREATE OR REPLACE FUNCTION public.sync_offline_pos_bill(p_client_ref uuid, p_created_at timestamp with time zone, p_order_type text, p_payment text, p_customer_name text, p_customer_phone text, p_items jsonb)
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare v_id bigint; v_number text; v_total numeric;
begin
  if coalesce(public.current_staff_role(), '') not in ('admin', 'cashier') then
    raise exception 'Sirf admin ya cashier offline bill sync kar sakta hai';
  end if;
  if p_order_type not in ('Takeaway', 'Delivery') or p_payment not in ('Cash', 'Card', 'Online') then
    raise exception 'Offline bill ki type ya payment ghalat hai';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_client_ref::text, 0));
  select order_number into v_number from public.offline_bill_sync where client_ref = p_client_ref;
  if v_number is not null then return v_number; end if;

  select sum((i->>'total_price')::numeric) into v_total from jsonb_array_elements(p_items) as i;
  if v_total is null then raise exception 'Bill khali hai'; end if;

  insert into public.orders (order_number, customer_name, customer_phone, order_type, status,
    payment_method, payment_status, subtotal, tax, discount, total_amount, created_by, created_at)
  values ('POS-' || p_client_ref, p_customer_name, p_customer_phone, p_order_type, 'Preparing',
    p_payment, 'Paid', v_total, 0, 0, v_total, auth.uid(), least(p_created_at, now()))
  returning id, order_number into v_id, v_number;

  insert into public.order_items (order_id, menu_item_id, deal_id, item_name, quantity, unit_price, total_price, modifier_option_ids)
  select v_id, i.menu_item_id, i.deal_id, i.item_name, i.quantity, i.unit_price, i.total_price, coalesce(i.modifier_option_ids, '{}')
  from jsonb_populate_recordset(null::public.order_items, p_items) as i;

  insert into public.offline_bill_sync (client_ref, order_id, order_number) values (p_client_ref, v_id, v_number);
  update public.orders set status = 'Completed' where id = v_id;
  return v_number;
end
$function$
;

CREATE OR REPLACE FUNCTION public.sync_table_visit_session()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF NEW.status IN ('Available', 'Reserved') AND OLD.status IS DISTINCT FROM NEW.status THEN
    WITH closed_visits AS (
      UPDATE public.table_sessions
      SET status = 'closed', ended_at = now()
      WHERE restaurant_table_id = NEW.id AND status = 'active'
      RETURNING id
    )
    UPDATE public.guest_requests
    SET status = 'Done', handled_at = now()
    WHERE table_session_id IN (SELECT id FROM closed_visits)
      AND status <> 'Done';
  ELSIF NEW.status = 'Occupied' AND OLD.status IS DISTINCT FROM 'Occupied' THEN
    INSERT INTO public.table_sessions (restaurant_table_id)
    VALUES (NEW.id)
    ON CONFLICT (restaurant_table_id) WHERE status = 'active' DO NOTHING;
  END IF;
  RETURN NEW;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.tenant_fill_and_validate()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_expected uuid; v_related uuid; v_creator_restaurant_id uuid; v_creator_is_super_admin boolean;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF (SELECT auth.uid()) IS NOT NULL
       AND OLD.restaurant_id IS DISTINCT FROM public.current_restaurant_id() THEN
      RAISE EXCEPTION 'Cross-restaurant data access is not allowed.';
    END IF;
    RETURN OLD;
  END IF;
  v_expected := NEW.restaurant_id;
  IF TG_TABLE_NAME = 'orders' THEN
    IF NEW.restaurant_table_id IS NOT NULL THEN
      SELECT restaurant_id INTO v_related FROM public.restaurant_tables WHERE id = NEW.restaurant_table_id;
      IF v_related IS NULL OR (v_expected IS NOT NULL AND v_expected <> v_related) THEN RAISE EXCEPTION 'Order table belongs to another restaurant.'; END IF;
      v_expected := v_related;
    END IF;
    IF NEW.table_session_id IS NOT NULL THEN
      SELECT restaurant_id INTO v_related FROM public.table_sessions
      WHERE id = NEW.table_session_id AND restaurant_table_id = NEW.restaurant_table_id;
      IF v_related IS NULL OR (v_expected IS NOT NULL AND v_expected <> v_related) THEN RAISE EXCEPTION 'Table visit belongs to another restaurant or table.'; END IF;
      v_expected := v_related;
    END IF;
    IF NEW.customer_id IS NOT NULL THEN
      PERFORM 1 FROM public.customers WHERE id = NEW.customer_id AND restaurant_id = v_expected;
      IF NOT FOUND THEN RAISE EXCEPTION 'Customer belongs to another restaurant.'; END IF;
    END IF;
    IF TG_OP = 'UPDATE' AND NEW.created_by IS DISTINCT FROM OLD.created_by AND NEW.created_by IS NULL THEN
      RAISE EXCEPTION 'Order creator attribution cannot be cleared after order creation.';
    END IF;
    IF NEW.created_by IS NOT NULL THEN
      SELECT staff.restaurant_id, staff.is_super_admin
      INTO v_creator_restaurant_id, v_creator_is_super_admin
      FROM public.staff_members AS staff WHERE staff.user_id = NEW.created_by;
      IF NOT FOUND THEN
        IF TG_OP = 'INSERT' OR NEW.created_by IS DISTINCT FROM OLD.created_by THEN
          RAISE EXCEPTION 'A new or changed order creator must be an assigned restaurant staff login.';
        END IF;
        -- Existing orphaned attribution is immutable historical data.
      ELSIF v_creator_restaurant_id IS DISTINCT FROM v_expected
         AND NOT (v_creator_is_super_admin AND v_expected = public.current_restaurant_id()) THEN
        RAISE EXCEPTION 'Order creator belongs to another restaurant.';
      END IF;
    END IF;
  ELSIF TG_TABLE_NAME = 'order_items' THEN
    SELECT restaurant_id INTO v_related FROM public.orders WHERE id = NEW.order_id;
    IF v_related IS NULL OR (v_expected IS NOT NULL AND v_expected <> v_related) THEN RAISE EXCEPTION 'Order item belongs to another restaurant.'; END IF;
    v_expected := v_related;
    IF NEW.menu_item_id IS NOT NULL THEN
      PERFORM 1 FROM public.menu_items WHERE id = NEW.menu_item_id AND restaurant_id = v_expected;
      IF NOT FOUND THEN RAISE EXCEPTION 'Menu item belongs to another restaurant.'; END IF;
      IF EXISTS (
        SELECT 1
        FROM unnest(COALESCE(NEW.modifier_option_ids, '{}'::bigint[])) selected(option_id)
        LEFT JOIN public.menu_item_modifier_options option_row ON option_row.id = selected.option_id
        LEFT JOIN public.menu_item_modifier_groups grp ON grp.id = option_row.group_id
        WHERE option_row.id IS NOT NULL
          AND (grp.restaurant_id IS DISTINCT FROM v_expected OR grp.menu_item_id IS DISTINCT FROM NEW.menu_item_id)
      ) THEN RAISE EXCEPTION 'Modifier choice belongs to another restaurant or menu item.'; END IF;
    END IF;
    IF NEW.deal_id IS NOT NULL THEN
      PERFORM 1 FROM public.menu_deals WHERE id = NEW.deal_id AND restaurant_id = v_expected;
      IF NOT FOUND THEN RAISE EXCEPTION 'Deal belongs to another restaurant.'; END IF;
    END IF;
  ELSIF TG_TABLE_NAME = 'guest_requests' THEN
    SELECT restaurant_id INTO v_related FROM public.restaurant_tables WHERE id = NEW.restaurant_table_id;
    IF v_related IS NULL OR (v_expected IS NOT NULL AND v_expected <> v_related) THEN RAISE EXCEPTION 'Table belongs to another restaurant.'; END IF;
    v_expected := v_related;
    IF NEW.table_session_id IS NOT NULL THEN
      PERFORM 1 FROM public.table_sessions
      WHERE id = NEW.table_session_id AND restaurant_id = v_expected AND restaurant_table_id = NEW.restaurant_table_id;
      IF NOT FOUND THEN RAISE EXCEPTION 'Table visit belongs to another restaurant or table.'; END IF;
    END IF;
    IF NEW.handled_by IS NOT NULL AND NOT EXISTS (
         SELECT 1 FROM public.staff_members AS handler
         WHERE handler.user_id = NEW.handled_by
           AND (handler.restaurant_id = v_expected OR (handler.is_super_admin AND v_expected = public.current_restaurant_id()))
       ) THEN
      RAISE EXCEPTION 'Guest request handler belongs to another restaurant.';
    END IF;
  ELSIF TG_TABLE_NAME = 'table_sessions' THEN
    SELECT restaurant_id INTO v_related FROM public.restaurant_tables WHERE id = NEW.restaurant_table_id;
    IF v_related IS NULL OR (v_expected IS NOT NULL AND v_expected <> v_related) THEN RAISE EXCEPTION 'Table belongs to another restaurant.'; END IF;
    v_expected := v_related;
  ELSIF TG_TABLE_NAME = 'menu_deal_items' THEN
    SELECT restaurant_id INTO v_related FROM public.menu_deals WHERE id = NEW.deal_id;
    IF v_related IS NULL OR (v_expected IS NOT NULL AND v_expected <> v_related) THEN RAISE EXCEPTION 'Deal belongs to another restaurant.'; END IF;
    v_expected := v_related;
    PERFORM 1 FROM public.menu_items WHERE id = NEW.menu_item_id AND restaurant_id = v_expected;
    IF NOT FOUND THEN RAISE EXCEPTION 'Deal item belongs to another restaurant.'; END IF;
  ELSIF TG_TABLE_NAME = 'menu_item_modifier_groups' THEN
    SELECT restaurant_id INTO v_related FROM public.menu_items WHERE id = NEW.menu_item_id;
    IF v_related IS NULL OR (v_expected IS NOT NULL AND v_expected <> v_related) THEN RAISE EXCEPTION 'Menu item belongs to another restaurant.'; END IF;
    v_expected := v_related;
  ELSIF TG_TABLE_NAME = 'menu_item_modifier_options' THEN
    SELECT restaurant_id INTO v_related FROM public.menu_item_modifier_groups WHERE id = NEW.group_id;
    IF v_related IS NULL OR (v_expected IS NOT NULL AND v_expected <> v_related) THEN RAISE EXCEPTION 'Modifier group belongs to another restaurant.'; END IF;
    v_expected := v_related;
  ELSIF TG_TABLE_NAME = 'inventory_transactions' THEN
    IF NEW.inventory_item_id IS NOT NULL THEN
      SELECT restaurant_id INTO v_related FROM public.inventory WHERE id = NEW.inventory_item_id;
      IF v_related IS NULL OR (v_expected IS NOT NULL AND v_expected <> v_related) THEN RAISE EXCEPTION 'Inventory item belongs to another restaurant.'; END IF;
      v_expected := v_related;
    END IF;
    IF NEW.order_id IS NOT NULL THEN
      SELECT restaurant_id INTO v_related FROM public.orders WHERE id = NEW.order_id;
      IF v_related IS NULL OR (v_expected IS NOT NULL AND v_expected <> v_related) THEN RAISE EXCEPTION 'Order belongs to another restaurant.'; END IF;
      v_expected := v_related;
    END IF;
  ELSIF TG_TABLE_NAME = 'staff_activity' THEN
    IF NEW.actor_user_id IS NOT NULL THEN
      SELECT restaurant_id INTO v_related FROM public.staff_members WHERE user_id = NEW.actor_user_id;
      IF v_expected IS NOT NULL AND v_related IS NOT NULL AND v_expected <> v_related
         AND NOT EXISTS (
           SELECT 1 FROM public.staff_members AS actor
           WHERE actor.user_id = NEW.actor_user_id AND actor.is_super_admin
             AND v_expected = public.current_restaurant_id()
         ) THEN
        RAISE EXCEPTION 'Activity actor belongs to another restaurant.';
      END IF;
      v_expected := COALESCE(v_expected, v_related);
    END IF;
    IF v_expected IS NULL AND NEW.entity_type = 'order' THEN
      SELECT restaurant_id INTO v_expected FROM public.orders WHERE id = NULLIF(NEW.entity_id, '')::bigint;
    ELSIF v_expected IS NULL AND NEW.entity_type = 'inventory' THEN
      SELECT restaurant_id INTO v_expected FROM public.inventory WHERE id = NULLIF(NEW.entity_id, '')::bigint;
    END IF;
  ELSIF TG_TABLE_NAME = 'recipe_items' THEN
    IF NEW.menu_item_id IS NOT NULL THEN SELECT restaurant_id INTO v_related FROM public.menu_items WHERE id = NEW.menu_item_id; END IF;
    IF NEW.inventory_item_id IS NOT NULL THEN
      SELECT restaurant_id INTO v_expected FROM public.inventory WHERE id = NEW.inventory_item_id;
      IF v_related IS NOT NULL AND v_expected <> v_related THEN RAISE EXCEPTION 'Recipe references items from different restaurants.'; END IF;
      v_related := v_expected;
    END IF;
    IF v_related IS NULL OR (NEW.restaurant_id IS NOT NULL AND NEW.restaurant_id <> v_related) THEN RAISE EXCEPTION 'Recipe item belongs to another restaurant.'; END IF;
    v_expected := v_related;
  END IF;

  v_expected := COALESCE(v_expected, public.current_restaurant_id());
  IF v_expected IS NULL THEN RAISE EXCEPTION 'A restaurant tenant is required for this record.'; END IF;
  IF NEW.restaurant_id IS NOT NULL AND NEW.restaurant_id <> v_expected THEN RAISE EXCEPTION 'Cross-restaurant data access is not allowed.'; END IF;
  IF (SELECT auth.uid()) IS NOT NULL
     AND v_expected IS DISTINCT FROM public.current_restaurant_id() THEN
    RAISE EXCEPTION 'Cross-restaurant data access is not allowed.';
  END IF;
  NEW.restaurant_id := v_expected;
  RETURN NEW;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.update_order_status_for_app(p_order_id bigint, p_status text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_role text := public.current_staff_role(); v_saved_status text;
BEGIN
  IF public.current_restaurant_id() IS NULL THEN RAISE EXCEPTION 'Select an active restaurant workspace before updating orders.'; END IF;
  IF p_status IS NULL OR p_status NOT IN ('Pending', 'Preparing', 'Ready', 'Completed', 'Cancelled') THEN
    RAISE EXCEPTION 'Choose a valid order status.';
  END IF;
  IF v_role = 'admin' THEN
    NULL;
  ELSIF v_role = 'kitchen' THEN
    IF p_status NOT IN ('Preparing', 'Ready', 'Completed') THEN RAISE EXCEPTION 'Kitchen staff can set orders to Preparing, Ready, or Completed.'; END IF;
  ELSIF v_role = 'waiter' THEN
    IF p_status NOT IN ('Preparing', 'Cancelled') THEN RAISE EXCEPTION 'Waiters can approve or cancel a pending guest QR order.'; END IF;
  ELSE
    RAISE EXCEPTION 'This staff role cannot update order status.';
  END IF;

  IF v_role = 'waiter' THEN
    UPDATE public.orders AS restaurant_order
    SET status = p_status, updated_at = now()
    WHERE restaurant_order.id = p_order_id
      AND restaurant_order.restaurant_id = public.current_restaurant_id()
      AND restaurant_order.created_by IS NULL
      AND restaurant_order.order_type = 'Dine In'
      AND restaurant_order.restaurant_table_id IS NOT NULL
      AND restaurant_order.payment_status = 'Unpaid'
      AND restaurant_order.status = 'Pending'
    RETURNING restaurant_order.status INTO v_saved_status;
  ELSE
    UPDATE public.orders AS restaurant_order
    SET status = p_status, updated_at = now()
    WHERE restaurant_order.id = p_order_id
      AND restaurant_order.restaurant_id = public.current_restaurant_id()
    RETURNING restaurant_order.status INTO v_saved_status;
  END IF;
  IF NOT FOUND THEN RAISE EXCEPTION 'Order was not found in this restaurant or is no longer available for this update.'; END IF;
  RETURN v_saved_status;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.wta_before_insert()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_role text; v_name text; v_tnum text;
begin
  select role, coalesce(display_name, email) into v_role, v_name
    from public.staff_members
    where user_id = new.waiter_id and restaurant_id = new.restaurant_id;
  if v_role is distinct from 'waiter' then
    raise exception 'assigned staff member must have role waiter';
  end if;
  select table_number into v_tnum from public.restaurant_tables
    where id = new.table_id and restaurant_id = new.restaurant_id;
  new.waiter_name_snapshot := v_name;
  new.table_number_snapshot := v_tnum;
  new.assigned_at := now();
  new.assigned_by := auth.uid();      -- client ki value ignore
  new.removed_at := null;
  new.removed_by := null;
  new.removal_reason := null;
  return new;
end $function$
;

CREATE OR REPLACE FUNCTION public.wta_before_update()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  if old.removed_at is not null then
    raise exception 'removed assignment cannot be modified';
  end if;
  if new.id is distinct from old.id
     or new.restaurant_id is distinct from old.restaurant_id
     or new.table_id is distinct from old.table_id
     or new.waiter_id is distinct from old.waiter_id
     or new.assigned_at is distinct from old.assigned_at
     or new.assigned_by is distinct from old.assigned_by
     or new.waiter_name_snapshot is distinct from old.waiter_name_snapshot
     or new.table_number_snapshot is distinct from old.table_number_snapshot then
    raise exception 'only removal fields may be updated';
  end if;
  if new.removed_at is null then
    raise exception 'update is only allowed to remove an assignment';
  end if;
  new.removed_at := now();
  new.removed_by := auth.uid();
  return new;
end $function$
;

CREATE OR REPLACE FUNCTION public.wta_on_restaurant_deactivate()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  if old.is_active is true and new.is_active is not true then
    update public.waiter_table_assignments
       set removed_at = now(), removal_reason = 'restaurant_deactivated'
     where restaurant_id = old.id and removed_at is null;
  end if;
  return new;
end $function$
;

CREATE OR REPLACE FUNCTION public.wta_on_staff_delete()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  update public.waiter_table_assignments
     set removed_at = now(), removal_reason = 'waiter_removed'
   where waiter_id = old.user_id and removed_at is null;
  return old;
end $function$
;

CREATE OR REPLACE FUNCTION public.wta_on_staff_update()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  if old.role = 'waiter' and (new.role is distinct from 'waiter'
     or new.restaurant_id is distinct from old.restaurant_id) then
    update public.waiter_table_assignments
       set removed_at = now(),
           removal_reason = case when new.role is distinct from 'waiter'
                                 then 'waiter_role_changed' else 'waiter_removed' end
     where waiter_id = old.user_id and removed_at is null;
    if new.restaurant_id is distinct from old.restaurant_id then
      delete from public.waiter_table_assignments where waiter_id = old.user_id;
    end if;
  end if;
  return new;
end $function$
;

CREATE OR REPLACE FUNCTION public.wta_on_table_delete()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  update public.waiter_table_assignments
     set removed_at = now(), removal_reason = 'table_deleted'
   where table_id = old.id and removed_at is null;
  return old;
end $function$
;

CREATE OR REPLACE FUNCTION public.wta_write_history()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_actor uuid := auth.uid(); v_actor_name text; v_rname text;
begin
  select coalesce(display_name, email) into v_actor_name
    from public.staff_members where user_id = v_actor;
  if v_actor is null then v_actor_name := 'system'; end if;
  select name into v_rname from public.restaurants where id = new.restaurant_id;

  if tg_op = 'INSERT' then
    insert into public.waiter_assignment_history
      (assignment_id, restaurant_id, restaurant_name_snapshot, table_id, table_number_snapshot,
       waiter_id, waiter_name_snapshot, actor_user_id, actor_name_snapshot, action,
       assignment_started_at, occurred_at)
    values
      (new.id, new.restaurant_id, v_rname, new.table_id, new.table_number_snapshot,
       new.waiter_id, new.waiter_name_snapshot, v_actor, v_actor_name, 'assigned',
       new.assigned_at, now());
  elsif old.removed_at is null and new.removed_at is not null then
    insert into public.waiter_assignment_history
      (assignment_id, restaurant_id, restaurant_name_snapshot, table_id, table_number_snapshot,
       waiter_id, waiter_name_snapshot, actor_user_id, actor_name_snapshot, action,
       removal_reason, assignment_started_at, assignment_ended_at, occurred_at)
    values
      (new.id, new.restaurant_id, v_rname, new.table_id, new.table_number_snapshot,
       new.waiter_id, new.waiter_name_snapshot, v_actor, v_actor_name, 'removed',
       new.removal_reason, new.assigned_at, new.removed_at, now());
  end if;
  return new;
end $function$
;

-- ===== tables =====
CREATE TABLE IF NOT EXISTS public.archived_orders (
  archive_id uuid NOT NULL,
  restaurant_id uuid NOT NULL,
  order_id bigint NOT NULL,
  order_number text NOT NULL,
  order_date timestamp with time zone NOT NULL,
  status text NOT NULL,
  total_amount numeric DEFAULT 0 NOT NULL,
  order_snapshot jsonb NOT NULL,
  order_items_snapshot jsonb DEFAULT '[]'::jsonb NOT NULL,
  archived_at timestamp with time zone DEFAULT now() NOT NULL,
  source_removed_at timestamp with time zone,
  restored_at timestamp with time zone,
  restored_by uuid
);

CREATE TABLE IF NOT EXISTS public.customers (
  id bigint GENERATED BY DEFAULT AS IDENTITY NOT NULL,
  full_name text NOT NULL,
  phone text,
  email text,
  address text,
  total_orders integer DEFAULT 0 NOT NULL,
  total_spent numeric(10,2) DEFAULT 0 NOT NULL,
  notes text,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL,
  restaurant_id uuid DEFAULT current_restaurant_id() NOT NULL
);

CREATE TABLE IF NOT EXISTS public.guest_requests (
  id bigint GENERATED BY DEFAULT AS IDENTITY NOT NULL,
  restaurant_table_id bigint NOT NULL,
  request_type text NOT NULL,
  status text DEFAULT 'Open'::text NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  handled_by uuid,
  handled_at timestamp with time zone,
  table_session_id uuid,
  restaurant_id uuid DEFAULT current_restaurant_id() NOT NULL
);

CREATE TABLE IF NOT EXISTS public.inventory (
  id bigint GENERATED BY DEFAULT AS IDENTITY NOT NULL,
  item_name text NOT NULL,
  category text,
  unit text DEFAULT 'pieces'::text NOT NULL,
  quantity numeric(10,2) DEFAULT 0 NOT NULL,
  minimum_quantity numeric(10,2) DEFAULT 0 NOT NULL,
  cost_per_unit numeric(10,2) DEFAULT 0 NOT NULL,
  supplier_name text,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL,
  restaurant_id uuid DEFAULT current_restaurant_id() NOT NULL
);

CREATE TABLE IF NOT EXISTS public.inventory_cost_history (
  id bigint GENERATED BY DEFAULT AS IDENTITY NOT NULL,
  restaurant_id uuid NOT NULL,
  inventory_item_id bigint NOT NULL,
  receipt_item_id uuid NOT NULL,
  previous_unit_cost numeric(18,4) NOT NULL,
  received_unit_cost numeric(18,4) NOT NULL,
  weighted_average_unit_cost numeric(18,4),
  cost_basis_complete boolean DEFAULT false NOT NULL,
  received_inventory_quantity numeric(18,4) NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public.inventory_transactions (
  id bigint GENERATED BY DEFAULT AS IDENTITY NOT NULL,
  inventory_item_id bigint NOT NULL,
  order_id bigint,
  order_number text,
  transaction_type text NOT NULL,
  quantity_change numeric NOT NULL,
  quantity_before numeric NOT NULL,
  quantity_after numeric NOT NULL,
  unit_cost numeric,
  reason text,
  created_by uuid DEFAULT auth.uid(),
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  restaurant_id uuid DEFAULT current_restaurant_id() NOT NULL,
  purchase_receipt_item_id uuid,
  purchase_receipt_reversal_item_id uuid
);

CREATE TABLE IF NOT EXISTS public.menu_categories (
  restaurant_id uuid DEFAULT current_restaurant_id() NOT NULL,
  name text NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public.menu_deal_items (
  deal_id bigint NOT NULL,
  menu_item_id bigint NOT NULL,
  quantity integer DEFAULT 1 NOT NULL,
  restaurant_id uuid DEFAULT current_restaurant_id() NOT NULL
);

CREATE TABLE IF NOT EXISTS public.menu_deals (
  id bigint GENERATED BY DEFAULT AS IDENTITY NOT NULL,
  name text NOT NULL,
  discount_percentage numeric(5,2) DEFAULT 0 NOT NULL,
  image_url text,
  is_available boolean DEFAULT true NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL,
  restaurant_id uuid DEFAULT current_restaurant_id() NOT NULL
);

CREATE TABLE IF NOT EXISTS public.menu_item_modifier_groups (
  id bigint GENERATED BY DEFAULT AS IDENTITY NOT NULL,
  menu_item_id bigint NOT NULL,
  name text NOT NULL,
  selection_mode text DEFAULT 'multiple'::text NOT NULL,
  required boolean DEFAULT false NOT NULL,
  sort_order integer DEFAULT 0 NOT NULL,
  restaurant_id uuid DEFAULT current_restaurant_id() NOT NULL
);

CREATE TABLE IF NOT EXISTS public.menu_item_modifier_options (
  id bigint GENERATED BY DEFAULT AS IDENTITY NOT NULL,
  group_id bigint NOT NULL,
  name text NOT NULL,
  price_delta numeric(10,2) DEFAULT 0 NOT NULL,
  sort_order integer DEFAULT 0 NOT NULL,
  restaurant_id uuid DEFAULT current_restaurant_id() NOT NULL
);

CREATE TABLE IF NOT EXISTS public.menu_items (
  id bigint GENERATED BY DEFAULT AS IDENTITY NOT NULL,
  name text NOT NULL,
  description text,
  category text NOT NULL,
  price numeric(10,2) NOT NULL,
  image_url text,
  is_available boolean DEFAULT true NOT NULL,
  preparation_time integer DEFAULT 15,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL,
  price_medium numeric,
  price_large numeric,
  price_xl numeric,
  discount_percentage numeric(5,2) DEFAULT 0 NOT NULL,
  restaurant_id uuid DEFAULT current_restaurant_id() NOT NULL
);

CREATE TABLE IF NOT EXISTS public.offline_bill_sync (
  restaurant_id uuid DEFAULT current_restaurant_id() NOT NULL,
  client_ref uuid NOT NULL,
  order_id bigint NOT NULL,
  order_number text NOT NULL,
  created_by uuid DEFAULT auth.uid() NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public.order_archive_events (
  id bigint GENERATED BY DEFAULT AS IDENTITY NOT NULL,
  archive_id uuid,
  restaurant_id uuid NOT NULL,
  actor_user_id uuid,
  action text NOT NULL,
  details jsonb DEFAULT '{}'::jsonb NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public.order_archive_period_locks (
  restaurant_id uuid NOT NULL,
  period_start date NOT NULL,
  period_end date NOT NULL,
  lock_token uuid,
  lock_expires_at timestamp with time zone,
  updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public.order_archive_runs (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  restaurant_id uuid NOT NULL,
  period_start date NOT NULL,
  period_end date NOT NULL,
  cutoff_at timestamp with time zone NOT NULL,
  status text DEFAULT 'pending'::text NOT NULL,
  storage_bucket text DEFAULT 'order-archives'::text NOT NULL,
  storage_path text NOT NULL,
  order_count integer DEFAULT 0 NOT NULL,
  order_item_count integer DEFAULT 0 NOT NULL,
  zip_bytes bigint DEFAULT 0 NOT NULL,
  zip_sha256 text,
  manifest jsonb DEFAULT '{}'::jsonb NOT NULL,
  lock_token uuid,
  lock_expires_at timestamp with time zone,
  failure_message text,
  created_by uuid,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL,
  verified_at timestamp with time zone,
  completed_at timestamp with time zone
);

CREATE TABLE IF NOT EXISTS public.order_items (
  id bigint GENERATED BY DEFAULT AS IDENTITY NOT NULL,
  order_id bigint NOT NULL,
  menu_item_id bigint,
  item_name text NOT NULL,
  quantity integer DEFAULT 1 NOT NULL,
  unit_price numeric(10,2) NOT NULL,
  total_price numeric(10,2) NOT NULL,
  special_instructions text,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  deal_id bigint,
  modifier_option_ids bigint[] DEFAULT '{}'::bigint[] NOT NULL,
  restaurant_id uuid DEFAULT current_restaurant_id() NOT NULL,
  is_takeaway boolean DEFAULT false NOT NULL
);

CREATE TABLE IF NOT EXISTS public.order_number_counters (
  order_date date NOT NULL,
  source text NOT NULL,
  last_number bigint DEFAULT 0 NOT NULL,
  restaurant_id uuid DEFAULT current_restaurant_id() NOT NULL
);

CREATE TABLE IF NOT EXISTS public.order_ready_marks (
  id bigint GENERATED BY DEFAULT AS IDENTITY NOT NULL,
  order_id bigint NOT NULL,
  restaurant_id uuid NOT NULL,
  marked_status text NOT NULL,
  marked_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public.orders (
  id bigint GENERATED BY DEFAULT AS IDENTITY NOT NULL,
  order_number text NOT NULL,
  customer_name text NOT NULL,
  customer_phone text,
  order_type text DEFAULT 'Dine In'::text NOT NULL,
  status text DEFAULT 'Pending'::text NOT NULL,
  payment_method text,
  payment_status text DEFAULT 'Unpaid'::text NOT NULL,
  subtotal numeric(10,2) DEFAULT 0 NOT NULL,
  tax numeric(10,2) DEFAULT 0 NOT NULL,
  discount numeric(10,2) DEFAULT 0 NOT NULL,
  total_amount numeric(10,2) DEFAULT 0 NOT NULL,
  notes text,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL,
  restaurant_table_id bigint,
  customer_id bigint,
  created_by uuid DEFAULT auth.uid(),
  estimated_minutes integer,
  ready_at timestamp with time zone,
  table_session_id uuid,
  restaurant_id uuid DEFAULT current_restaurant_id() NOT NULL
);

CREATE TABLE IF NOT EXISTS public.platform_access_audit (
  id bigint GENERATED BY DEFAULT AS IDENTITY NOT NULL,
  actor_user_id uuid NOT NULL,
  auth_session_id uuid,
  restaurant_id uuid,
  action text NOT NULL,
  metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public.platform_workspace_sessions (
  user_id uuid NOT NULL,
  auth_session_id uuid NOT NULL,
  restaurant_id uuid NOT NULL,
  selected_at timestamp with time zone DEFAULT now() NOT NULL,
  expires_at timestamp with time zone DEFAULT (now() + '12:00:00'::interval) NOT NULL
);

CREATE TABLE IF NOT EXISTS public.purchase_number_counters (
  restaurant_id uuid NOT NULL,
  purchase_date date NOT NULL,
  last_number bigint DEFAULT 0 NOT NULL
);

CREATE TABLE IF NOT EXISTS public.purchase_order_items (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  restaurant_id uuid NOT NULL,
  purchase_order_id uuid NOT NULL,
  inventory_item_id bigint NOT NULL,
  supplier_inventory_item_id uuid,
  item_description text NOT NULL,
  ordered_quantity numeric(18,4) NOT NULL,
  delivered_quantity numeric(18,4) DEFAULT 0 NOT NULL,
  accepted_quantity numeric(18,4) DEFAULT 0 NOT NULL,
  rejected_quantity numeric(18,4) DEFAULT 0 NOT NULL,
  purchase_unit text NOT NULL,
  inventory_unit text NOT NULL,
  inventory_units_per_purchase_unit numeric(18,6) NOT NULL,
  unit_cost numeric(18,4) NOT NULL,
  discount_amount numeric(18,4) DEFAULT 0 NOT NULL,
  tax_amount numeric(18,4) DEFAULT 0 NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public.purchase_orders (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  restaurant_id uuid NOT NULL,
  supplier_id uuid NOT NULL,
  purchase_number text NOT NULL,
  status text DEFAULT 'Draft'::text NOT NULL,
  order_date date DEFAULT CURRENT_DATE NOT NULL,
  expected_delivery_date date,
  subtotal numeric(18,4) DEFAULT 0 NOT NULL,
  discount_amount numeric(18,4) DEFAULT 0 NOT NULL,
  tax_amount numeric(18,4) DEFAULT 0 NOT NULL,
  additional_charges numeric(18,4) DEFAULT 0 NOT NULL,
  grand_total numeric(18,4) DEFAULT 0 NOT NULL,
  notes text,
  created_by uuid,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL,
  sent_at timestamp with time zone
);

CREATE TABLE IF NOT EXISTS public.purchase_receipt_items (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  restaurant_id uuid NOT NULL,
  receipt_id uuid NOT NULL,
  purchase_order_item_id uuid NOT NULL,
  inventory_item_id bigint NOT NULL,
  delivered_quantity numeric(18,4) NOT NULL,
  accepted_quantity numeric(18,4) NOT NULL,
  rejected_quantity numeric(18,4) NOT NULL,
  purchase_unit text NOT NULL,
  inventory_units_per_purchase_unit numeric(18,6) NOT NULL,
  landed_unit_cost numeric(18,4) NOT NULL,
  rejection_reason text,
  receiving_note text,
  line_cost numeric(18,4) NOT NULL,
  allocated_invoice_amount numeric(22,8) DEFAULT 0 NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public.purchase_receipt_reversal_items (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  restaurant_id uuid NOT NULL,
  reversal_id uuid NOT NULL,
  receipt_item_id uuid NOT NULL,
  inventory_item_id bigint NOT NULL,
  reversed_inventory_quantity numeric(18,4) NOT NULL,
  reversed_invoice_amount numeric(22,8) NOT NULL,
  inventory_cost_before numeric(18,4),
  inventory_cost_after numeric(18,4),
  costing_method text DEFAULT 'wac_receipt_ledger_replay'::text NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public.purchase_receipt_reversals (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  restaurant_id uuid NOT NULL,
  receipt_id uuid NOT NULL,
  reversal_number text NOT NULL,
  reason text NOT NULL,
  reversed_at timestamp with time zone DEFAULT now() NOT NULL,
  reversed_by uuid,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public.purchase_receipts (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  restaurant_id uuid NOT NULL,
  purchase_order_id uuid NOT NULL,
  idempotency_key uuid NOT NULL,
  receipt_number text NOT NULL,
  received_at timestamp with time zone DEFAULT now() NOT NULL,
  supplier_invoice_number text,
  supplier_invoice_date date,
  supplier_invoice_total numeric(22,8),
  notes text,
  status text DEFAULT 'Posted'::text NOT NULL,
  created_by uuid,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public.recipe_items (
  id bigint GENERATED BY DEFAULT AS IDENTITY NOT NULL,
  menu_item_id bigint NOT NULL,
  inventory_item_id bigint NOT NULL,
  variant_size text DEFAULT ''::text NOT NULL,
  quantity numeric NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  restaurant_id uuid DEFAULT current_restaurant_id() NOT NULL
);

CREATE TABLE IF NOT EXISTS public.restaurant_dashboard_themes (
  restaurant_id uuid NOT NULL,
  theme_id text NOT NULL,
  custom_theme jsonb,
  updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public.restaurant_guest_design_drafts (
  restaurant_id uuid NOT NULL,
  layout_id text NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL,
  design_config jsonb DEFAULT '{}'::jsonb NOT NULL
);

CREATE TABLE IF NOT EXISTS public.restaurant_guest_themes (
  restaurant_id uuid NOT NULL,
  theme_id text NOT NULL,
  custom_theme jsonb,
  updated_at timestamp with time zone DEFAULT now() NOT NULL,
  layout_id text DEFAULT 'clean-cart'::text NOT NULL,
  design_config jsonb DEFAULT '{}'::jsonb NOT NULL
);

CREATE TABLE IF NOT EXISTS public.restaurant_settings (
  id integer GENERATED BY DEFAULT AS IDENTITY NOT NULL,
  latitude double precision,
  longitude double precision,
  order_radius_m integer DEFAULT 100 NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL,
  restaurant_name text DEFAULT 'Restaurant'::text NOT NULL,
  receipt_logo_url text,
  receipt_address text,
  receipt_phone text,
  receipt_footer text DEFAULT 'Thank you for your visit!'::text NOT NULL,
  heading_background_image_url text,
  heading_background_opacity integer DEFAULT 18 NOT NULL,
  restaurant_id uuid DEFAULT current_restaurant_id() NOT NULL
);

CREATE TABLE IF NOT EXISTS public.restaurant_tables (
  id bigint GENERATED BY DEFAULT AS IDENTITY NOT NULL,
  table_number text NOT NULL,
  capacity integer DEFAULT 4 NOT NULL,
  status text DEFAULT 'Available'::text NOT NULL,
  location text,
  notes text,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL,
  qr_token uuid DEFAULT gen_random_uuid() NOT NULL,
  restaurant_id uuid DEFAULT current_restaurant_id() NOT NULL
);

CREATE TABLE IF NOT EXISTS public.restaurants (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  name text NOT NULL,
  slug text NOT NULL,
  is_active boolean DEFAULT true NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public.shift_templates (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  restaurant_id uuid NOT NULL,
  name text NOT NULL,
  start_time time without time zone NOT NULL,
  end_time time without time zone NOT NULL,
  is_active boolean DEFAULT true NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public.staff_activity (
  id bigint GENERATED BY DEFAULT AS IDENTITY NOT NULL,
  actor_user_id uuid,
  actor_name text NOT NULL,
  actor_role text NOT NULL,
  action_type text NOT NULL,
  summary text NOT NULL,
  entity_type text NOT NULL,
  entity_id text,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  restaurant_id uuid DEFAULT current_restaurant_id() NOT NULL
);

CREATE TABLE IF NOT EXISTS public.staff_attendance (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  restaurant_id uuid NOT NULL,
  staff_user_id uuid NOT NULL,
  attendance_date date NOT NULL,
  status text NOT NULL,
  checked_in_at timestamp with time zone,
  checked_out_at timestamp with time zone,
  notes text,
  recorded_by uuid,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public.staff_members (
  user_id uuid NOT NULL,
  email text NOT NULL,
  display_name text,
  role text NOT NULL,
  assigned_by uuid,
  assigned_at timestamp with time zone DEFAULT now() NOT NULL,
  must_change_password boolean DEFAULT false NOT NULL,
  can_manage_admins boolean DEFAULT true NOT NULL,
  restaurant_id uuid DEFAULT current_restaurant_id() NOT NULL,
  is_super_admin boolean DEFAULT false NOT NULL
);

CREATE TABLE IF NOT EXISTS public.staff_shifts (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  restaurant_id uuid NOT NULL,
  staff_user_id uuid NOT NULL,
  shift_date date NOT NULL,
  shift_template_id uuid NOT NULL,
  start_time time without time zone NOT NULL,
  end_time time without time zone NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public.supplier_inventory_items (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  restaurant_id uuid NOT NULL,
  supplier_id uuid NOT NULL,
  inventory_item_id bigint NOT NULL,
  supplier_item_name text,
  purchase_unit text NOT NULL,
  inventory_units_per_purchase_unit numeric(18,6) NOT NULL,
  last_purchase_unit_cost numeric(18,4),
  is_preferred boolean DEFAULT false NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public.supplier_payments (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  restaurant_id uuid NOT NULL,
  supplier_id uuid NOT NULL,
  purchase_order_id uuid NOT NULL,
  amount numeric(18,4) NOT NULL,
  payment_method text NOT NULL,
  paid_at timestamp with time zone DEFAULT now() NOT NULL,
  reference text,
  notes text,
  idempotency_key uuid NOT NULL,
  reverses_payment_id uuid,
  created_by uuid,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public.suppliers (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  restaurant_id uuid NOT NULL,
  supplier_name text NOT NULL,
  contact_person text,
  phone text,
  email text,
  address text,
  tax_registration_number text,
  notes text,
  is_active boolean DEFAULT true NOT NULL,
  created_by uuid,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public.table_session_visitors (
  session_id uuid NOT NULL,
  visitor_token uuid NOT NULL,
  joined_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public.table_sessions (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  restaurant_table_id bigint NOT NULL,
  session_token uuid DEFAULT gen_random_uuid() NOT NULL,
  status text DEFAULT 'active'::text NOT NULL,
  started_at timestamp with time zone DEFAULT now() NOT NULL,
  ended_at timestamp with time zone,
  restaurant_id uuid DEFAULT current_restaurant_id() NOT NULL,
  join_pin text DEFAULT lpad(((((('x'::text || substr(replace((gen_random_uuid())::text, '-'::text, ''::text), 1, 7)))::bit(28))::integer % 10000))::text, 4, '0'::text),
  pin_failed_attempts integer DEFAULT 0 NOT NULL,
  pin_locked_until timestamp with time zone
);

CREATE TABLE IF NOT EXISTS public.waiter_assignment_history (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  assignment_id uuid,
  restaurant_id uuid NOT NULL,
  restaurant_name_snapshot text,
  table_id bigint,
  table_number_snapshot text,
  waiter_id uuid,
  waiter_name_snapshot text,
  actor_user_id uuid,
  actor_name_snapshot text,
  action text NOT NULL,
  removal_reason text,
  assignment_started_at timestamp with time zone,
  assignment_ended_at timestamp with time zone,
  occurred_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public.waiter_table_assignments (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  restaurant_id uuid NOT NULL,
  table_id bigint NOT NULL,
  waiter_id uuid NOT NULL,
  assigned_at timestamp with time zone DEFAULT now() NOT NULL,
  assigned_by uuid,
  waiter_name_snapshot text,
  table_number_snapshot text,
  removal_reason text,
  removed_at timestamp with time zone,
  removed_by uuid
);

-- ===== indexes =====
CREATE INDEX archived_orders_lookup_idx ON public.archived_orders USING btree (restaurant_id, order_date DESC, order_number);

CREATE INDEX customers_restaurant_id_idx ON public.customers USING btree (restaurant_id);

CREATE INDEX guest_requests_restaurant_id_idx ON public.guest_requests USING btree (restaurant_id);

CREATE INDEX guest_requests_table_session_idx ON public.guest_requests USING btree (table_session_id, created_at DESC);

CREATE INDEX inventory_cost_history_item_date_idx ON public.inventory_cost_history USING btree (restaurant_id, inventory_item_id, created_at DESC);

CREATE INDEX inventory_restaurant_id_idx ON public.inventory USING btree (restaurant_id);

CREATE INDEX inventory_transactions_inventory_item_idx ON public.inventory_transactions USING btree (inventory_item_id, created_at DESC);

CREATE INDEX inventory_transactions_order_idx ON public.inventory_transactions USING btree (order_id);

CREATE INDEX inventory_transactions_restaurant_id_idx ON public.inventory_transactions USING btree (restaurant_id);

CREATE INDEX menu_deal_items_restaurant_id_idx ON public.menu_deal_items USING btree (restaurant_id);

CREATE INDEX menu_deals_restaurant_id_idx ON public.menu_deals USING btree (restaurant_id);

CREATE INDEX menu_item_modifier_groups_restaurant_id_idx ON public.menu_item_modifier_groups USING btree (restaurant_id);

CREATE INDEX menu_item_modifier_options_restaurant_id_idx ON public.menu_item_modifier_options USING btree (restaurant_id);

CREATE INDEX menu_items_restaurant_id_idx ON public.menu_items USING btree (restaurant_id);

CREATE INDEX order_archive_events_tenant_idx ON public.order_archive_events USING btree (restaurant_id, created_at DESC);

CREATE INDEX order_archive_runs_lookup_idx ON public.order_archive_runs USING btree (restaurant_id, period_start DESC, status);

CREATE INDEX order_items_restaurant_id_idx ON public.order_items USING btree (restaurant_id);

CREATE INDEX order_number_counters_restaurant_id_idx ON public.order_number_counters USING btree (restaurant_id);

CREATE INDEX order_ready_marks_order_marked_idx ON public.order_ready_marks USING btree (order_id, marked_at DESC);

CREATE INDEX orders_created_by_idx ON public.orders USING btree (created_by);

CREATE INDEX orders_customer_id_idx ON public.orders USING btree (customer_id);

CREATE INDEX orders_restaurant_id_idx ON public.orders USING btree (restaurant_id);

CREATE INDEX orders_restaurant_table_id_idx ON public.orders USING btree (restaurant_table_id);

CREATE INDEX orders_table_session_active_idx ON public.orders USING btree (table_session_id, created_at DESC);

CREATE INDEX purchase_order_items_order_idx ON public.purchase_order_items USING btree (restaurant_id, purchase_order_id);

CREATE INDEX purchase_orders_restaurant_status_date_idx ON public.purchase_orders USING btree (restaurant_id, status, order_date DESC);

CREATE INDEX purchase_receipts_order_idx ON public.purchase_receipts USING btree (restaurant_id, purchase_order_id, received_at DESC);

CREATE INDEX recipe_items_inventory_item_idx ON public.recipe_items USING btree (inventory_item_id);

CREATE INDEX recipe_items_menu_item_idx ON public.recipe_items USING btree (menu_item_id, variant_size);

CREATE INDEX recipe_items_restaurant_id_idx ON public.recipe_items USING btree (restaurant_id);

CREATE INDEX restaurant_settings_restaurant_id_idx ON public.restaurant_settings USING btree (restaurant_id);

CREATE INDEX restaurant_tables_restaurant_id_idx ON public.restaurant_tables USING btree (restaurant_id);

CREATE INDEX staff_activity_created_at_idx ON public.staff_activity USING btree (created_at DESC);

CREATE INDEX staff_activity_restaurant_id_idx ON public.staff_activity USING btree (restaurant_id);

CREATE INDEX staff_attendance_restaurant_date_idx ON public.staff_attendance USING btree (restaurant_id, attendance_date);

CREATE INDEX staff_members_restaurant_id_idx ON public.staff_members USING btree (restaurant_id);

CREATE INDEX staff_shifts_restaurant_date_idx ON public.staff_shifts USING btree (restaurant_id, shift_date);

CREATE INDEX staff_shifts_template_idx ON public.staff_shifts USING btree (restaurant_id, shift_template_id);

CREATE INDEX supplier_inventory_item_lookup_idx ON public.supplier_inventory_items USING btree (restaurant_id, inventory_item_id);

CREATE INDEX supplier_payments_supplier_date_idx ON public.supplier_payments USING btree (restaurant_id, supplier_id, paid_at DESC);

CREATE INDEX suppliers_restaurant_active_idx ON public.suppliers USING btree (restaurant_id, is_active, supplier_name);

CREATE INDEX table_sessions_restaurant_id_idx ON public.table_sessions USING btree (restaurant_id);

CREATE INDEX table_sessions_token_active_idx ON public.table_sessions USING btree (session_token) WHERE (status = 'active'::text);

CREATE INDEX wah_restaurant_time_idx ON public.waiter_assignment_history USING btree (restaurant_id, occurred_at DESC);

CREATE INDEX wta_restaurant_active_idx ON public.waiter_table_assignments USING btree (restaurant_id) WHERE (removed_at IS NULL);

CREATE INDEX wta_waiter_active_idx ON public.waiter_table_assignments USING btree (waiter_id) WHERE (removed_at IS NULL);

CREATE UNIQUE INDEX inventory_order_transaction_unique ON public.inventory_transactions USING btree (order_id, inventory_item_id, transaction_type) WHERE ((order_id IS NOT NULL) AND (transaction_type = ANY (ARRAY['order_deduction'::text, 'order_restoration'::text])));

CREATE UNIQUE INDEX inventory_restaurant_id_id_unique ON public.inventory USING btree (restaurant_id, id);

CREATE UNIQUE INDEX inventory_transactions_purchase_receipt_item_unique ON public.inventory_transactions USING btree (purchase_receipt_item_id) WHERE (purchase_receipt_item_id IS NOT NULL);

CREATE UNIQUE INDEX inventory_transactions_purchase_receipt_reversal_item_unique ON public.inventory_transactions USING btree (purchase_receipt_reversal_item_id) WHERE (purchase_receipt_reversal_item_id IS NOT NULL);

CREATE UNIQUE INDEX menu_categories_restaurant_name_unique ON public.menu_categories USING btree (restaurant_id, lower(name));

CREATE UNIQUE INDEX restaurant_settings_restaurant_id_key ON public.restaurant_settings USING btree (restaurant_id);

CREATE UNIQUE INDEX restaurant_tables_qr_token_key ON public.restaurant_tables USING btree (qr_token);

CREATE UNIQUE INDEX restaurant_tables_restaurant_table_number_key ON public.restaurant_tables USING btree (restaurant_id, table_number);

CREATE UNIQUE INDEX staff_members_normalized_email_key ON public.staff_members USING btree (lower(TRIM(BOTH FROM email)));

CREATE UNIQUE INDEX table_sessions_one_active_per_table ON public.table_sessions USING btree (restaurant_table_id) WHERE (status = 'active'::text);

CREATE UNIQUE INDEX wta_active_unique ON public.waiter_table_assignments USING btree (table_id, waiter_id) WHERE (removed_at IS NULL);

-- ===== constraints (pk/unique/check) =====
ALTER TABLE archived_orders ADD CONSTRAINT archived_orders_pkey PRIMARY KEY (restaurant_id, order_id);

ALTER TABLE customers ADD CONSTRAINT customers_phone_key UNIQUE (phone);

ALTER TABLE customers ADD CONSTRAINT customers_pkey PRIMARY KEY (id);

ALTER TABLE guest_requests ADD CONSTRAINT guest_requests_pkey PRIMARY KEY (id);

ALTER TABLE inventory ADD CONSTRAINT inventory_pkey PRIMARY KEY (id);

ALTER TABLE inventory_cost_history ADD CONSTRAINT inventory_cost_history_pkey PRIMARY KEY (id);

ALTER TABLE inventory_cost_history ADD CONSTRAINT inventory_cost_history_receipt_item_id_key UNIQUE (receipt_item_id);

ALTER TABLE inventory_transactions ADD CONSTRAINT inventory_transactions_pkey PRIMARY KEY (id);

ALTER TABLE menu_deal_items ADD CONSTRAINT menu_deal_items_pkey PRIMARY KEY (deal_id, menu_item_id);

ALTER TABLE menu_deals ADD CONSTRAINT menu_deals_pkey PRIMARY KEY (id);

ALTER TABLE menu_item_modifier_groups ADD CONSTRAINT menu_item_modifier_groups_pkey PRIMARY KEY (id);

ALTER TABLE menu_item_modifier_options ADD CONSTRAINT menu_item_modifier_options_pkey PRIMARY KEY (id);

ALTER TABLE menu_items ADD CONSTRAINT menu_items_pkey PRIMARY KEY (id);

ALTER TABLE offline_bill_sync ADD CONSTRAINT offline_bill_sync_pkey PRIMARY KEY (restaurant_id, client_ref);

ALTER TABLE order_archive_events ADD CONSTRAINT order_archive_events_pkey PRIMARY KEY (id);

ALTER TABLE order_archive_period_locks ADD CONSTRAINT order_archive_period_locks_pkey PRIMARY KEY (restaurant_id, period_start, period_end);

ALTER TABLE order_archive_runs ADD CONSTRAINT order_archive_runs_pkey PRIMARY KEY (id);

ALTER TABLE order_archive_runs ADD CONSTRAINT order_archive_runs_storage_bucket_storage_path_key UNIQUE (storage_bucket, storage_path);

ALTER TABLE order_items ADD CONSTRAINT order_items_pkey PRIMARY KEY (id);

ALTER TABLE order_number_counters ADD CONSTRAINT order_number_counters_pkey PRIMARY KEY (restaurant_id, order_date, source);

ALTER TABLE order_ready_marks ADD CONSTRAINT order_ready_marks_pkey PRIMARY KEY (id);

ALTER TABLE orders ADD CONSTRAINT orders_pkey PRIMARY KEY (id);

ALTER TABLE orders ADD CONSTRAINT orders_restaurant_order_number_key UNIQUE (restaurant_id, order_number);

ALTER TABLE platform_access_audit ADD CONSTRAINT platform_access_audit_pkey PRIMARY KEY (id);

ALTER TABLE platform_workspace_sessions ADD CONSTRAINT platform_workspace_sessions_pkey PRIMARY KEY (user_id, auth_session_id);

ALTER TABLE purchase_number_counters ADD CONSTRAINT purchase_number_counters_pkey PRIMARY KEY (restaurant_id, purchase_date);

ALTER TABLE purchase_order_items ADD CONSTRAINT purchase_order_items_pkey PRIMARY KEY (id);

ALTER TABLE purchase_order_items ADD CONSTRAINT purchase_order_items_restaurant_id_id_key UNIQUE (restaurant_id, id);

ALTER TABLE purchase_orders ADD CONSTRAINT purchase_orders_pkey PRIMARY KEY (id);

ALTER TABLE purchase_orders ADD CONSTRAINT purchase_orders_restaurant_id_id_key UNIQUE (restaurant_id, id);

ALTER TABLE purchase_orders ADD CONSTRAINT purchase_orders_restaurant_id_purchase_number_key UNIQUE (restaurant_id, purchase_number);

ALTER TABLE purchase_receipt_items ADD CONSTRAINT purchase_receipt_items_pkey PRIMARY KEY (id);

ALTER TABLE purchase_receipt_items ADD CONSTRAINT purchase_receipt_items_restaurant_id_id_key UNIQUE (restaurant_id, id);

ALTER TABLE purchase_receipt_reversal_items ADD CONSTRAINT purchase_receipt_reversal_ite_restaurant_id_receipt_item_id_key UNIQUE (restaurant_id, receipt_item_id);

ALTER TABLE purchase_receipt_reversal_items ADD CONSTRAINT purchase_receipt_reversal_items_pkey PRIMARY KEY (id);

ALTER TABLE purchase_receipt_reversal_items ADD CONSTRAINT purchase_receipt_reversal_items_restaurant_id_id_key UNIQUE (restaurant_id, id);

ALTER TABLE purchase_receipt_reversals ADD CONSTRAINT purchase_receipt_reversals_pkey PRIMARY KEY (id);

ALTER TABLE purchase_receipt_reversals ADD CONSTRAINT purchase_receipt_reversals_restaurant_id_id_key UNIQUE (restaurant_id, id);

ALTER TABLE purchase_receipt_reversals ADD CONSTRAINT purchase_receipt_reversals_restaurant_id_receipt_id_key UNIQUE (restaurant_id, receipt_id);

ALTER TABLE purchase_receipt_reversals ADD CONSTRAINT purchase_receipt_reversals_restaurant_id_reversal_number_key UNIQUE (restaurant_id, reversal_number);

ALTER TABLE purchase_receipts ADD CONSTRAINT purchase_receipts_pkey PRIMARY KEY (id);

ALTER TABLE purchase_receipts ADD CONSTRAINT purchase_receipts_restaurant_id_id_key UNIQUE (restaurant_id, id);

ALTER TABLE purchase_receipts ADD CONSTRAINT purchase_receipts_restaurant_id_idempotency_key_key UNIQUE (restaurant_id, idempotency_key);

ALTER TABLE purchase_receipts ADD CONSTRAINT purchase_receipts_restaurant_id_receipt_number_key UNIQUE (restaurant_id, receipt_number);

ALTER TABLE recipe_items ADD CONSTRAINT recipe_items_pkey PRIMARY KEY (id);

ALTER TABLE recipe_items ADD CONSTRAINT recipe_items_unique_ingredient UNIQUE (menu_item_id, inventory_item_id, variant_size);

ALTER TABLE restaurant_dashboard_themes ADD CONSTRAINT restaurant_dashboard_themes_pkey PRIMARY KEY (restaurant_id);

ALTER TABLE restaurant_guest_design_drafts ADD CONSTRAINT restaurant_guest_design_drafts_pkey PRIMARY KEY (restaurant_id);

ALTER TABLE restaurant_guest_themes ADD CONSTRAINT restaurant_guest_themes_pkey PRIMARY KEY (restaurant_id);

ALTER TABLE restaurant_settings ADD CONSTRAINT restaurant_settings_pkey PRIMARY KEY (id);

ALTER TABLE restaurant_tables ADD CONSTRAINT restaurant_tables_id_restaurant_uniq UNIQUE (id, restaurant_id);

ALTER TABLE restaurant_tables ADD CONSTRAINT restaurant_tables_pkey PRIMARY KEY (id);

ALTER TABLE restaurants ADD CONSTRAINT restaurants_pkey PRIMARY KEY (id);

ALTER TABLE restaurants ADD CONSTRAINT restaurants_slug_key UNIQUE (slug);

ALTER TABLE shift_templates ADD CONSTRAINT shift_templates_pkey PRIMARY KEY (id);

ALTER TABLE shift_templates ADD CONSTRAINT shift_templates_restaurant_id_id_key UNIQUE (restaurant_id, id);

ALTER TABLE shift_templates ADD CONSTRAINT shift_templates_restaurant_id_name_key UNIQUE (restaurant_id, name);

ALTER TABLE staff_activity ADD CONSTRAINT staff_activity_pkey PRIMARY KEY (id);

ALTER TABLE staff_attendance ADD CONSTRAINT staff_attendance_pkey PRIMARY KEY (id);

ALTER TABLE staff_attendance ADD CONSTRAINT staff_attendance_restaurant_id_staff_user_id_attendance_dat_key UNIQUE (restaurant_id, staff_user_id, attendance_date);

ALTER TABLE staff_members ADD CONSTRAINT staff_members_email_key UNIQUE (email);

ALTER TABLE staff_members ADD CONSTRAINT staff_members_pkey PRIMARY KEY (user_id);

ALTER TABLE staff_members ADD CONSTRAINT staff_members_restaurant_user_attendance_key UNIQUE (restaurant_id, user_id);

ALTER TABLE staff_members ADD CONSTRAINT staff_members_user_restaurant_uniq UNIQUE (user_id, restaurant_id);

ALTER TABLE staff_shifts ADD CONSTRAINT staff_shifts_pkey PRIMARY KEY (id);

ALTER TABLE staff_shifts ADD CONSTRAINT staff_shifts_restaurant_id_staff_user_id_shift_date_key UNIQUE (restaurant_id, staff_user_id, shift_date);

ALTER TABLE supplier_inventory_items ADD CONSTRAINT supplier_inventory_items_pkey PRIMARY KEY (id);

ALTER TABLE supplier_inventory_items ADD CONSTRAINT supplier_inventory_items_restaurant_id_id_key UNIQUE (restaurant_id, id);

ALTER TABLE supplier_inventory_items ADD CONSTRAINT supplier_inventory_items_restaurant_id_supplier_id_inventor_key UNIQUE (restaurant_id, supplier_id, inventory_item_id);

ALTER TABLE supplier_payments ADD CONSTRAINT supplier_payments_pkey PRIMARY KEY (id);

ALTER TABLE supplier_payments ADD CONSTRAINT supplier_payments_restaurant_id_id_key UNIQUE (restaurant_id, id);

ALTER TABLE supplier_payments ADD CONSTRAINT supplier_payments_restaurant_id_idempotency_key_key UNIQUE (restaurant_id, idempotency_key);

ALTER TABLE supplier_payments ADD CONSTRAINT supplier_payments_restaurant_id_reverses_payment_id_key UNIQUE (restaurant_id, reverses_payment_id);

ALTER TABLE suppliers ADD CONSTRAINT suppliers_pkey PRIMARY KEY (id);

ALTER TABLE suppliers ADD CONSTRAINT suppliers_restaurant_id_id_key UNIQUE (restaurant_id, id);

ALTER TABLE table_session_visitors ADD CONSTRAINT table_session_visitors_pkey PRIMARY KEY (session_id, visitor_token);

ALTER TABLE table_sessions ADD CONSTRAINT table_sessions_pkey PRIMARY KEY (id);

ALTER TABLE table_sessions ADD CONSTRAINT table_sessions_session_token_key UNIQUE (session_token);

ALTER TABLE waiter_assignment_history ADD CONSTRAINT waiter_assignment_history_pkey PRIMARY KEY (id);

ALTER TABLE waiter_table_assignments ADD CONSTRAINT waiter_table_assignments_pkey PRIMARY KEY (id);

-- ===== foreign keys =====
ALTER TABLE archived_orders ADD CONSTRAINT archived_orders_archive_id_fkey FOREIGN KEY (archive_id) REFERENCES order_archive_runs(id) ON DELETE RESTRICT;

ALTER TABLE archived_orders ADD CONSTRAINT archived_orders_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES restaurants(id) ON DELETE RESTRICT;

ALTER TABLE archived_orders ADD CONSTRAINT archived_orders_restored_by_fkey FOREIGN KEY (restored_by) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE archived_orders ADD CONSTRAINT archived_orders_status_check CHECK ((status = ANY (ARRAY['Completed'::text, 'Cancelled'::text])));

ALTER TABLE customers ADD CONSTRAINT customers_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES restaurants(id);

ALTER TABLE guest_requests ADD CONSTRAINT guest_requests_handled_by_fkey FOREIGN KEY (handled_by) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE guest_requests ADD CONSTRAINT guest_requests_request_type_check CHECK ((request_type = ANY (ARRAY['waiter'::text, 'water'::text, 'napkins'::text, 'bill'::text])));

ALTER TABLE guest_requests ADD CONSTRAINT guest_requests_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES restaurants(id);

ALTER TABLE guest_requests ADD CONSTRAINT guest_requests_restaurant_table_id_fkey FOREIGN KEY (restaurant_table_id) REFERENCES restaurant_tables(id) ON DELETE CASCADE;

ALTER TABLE guest_requests ADD CONSTRAINT guest_requests_status_check CHECK ((status = ANY (ARRAY['Open'::text, 'Assigned'::text, 'Done'::text])));

ALTER TABLE guest_requests ADD CONSTRAINT guest_requests_table_session_id_fkey FOREIGN KEY (table_session_id) REFERENCES table_sessions(id) ON DELETE SET NULL;

ALTER TABLE inventory ADD CONSTRAINT inventory_cost_per_unit_check CHECK ((cost_per_unit >= (0)::numeric));

ALTER TABLE inventory ADD CONSTRAINT inventory_minimum_quantity_check CHECK ((minimum_quantity >= (0)::numeric));

ALTER TABLE inventory ADD CONSTRAINT inventory_quantity_check CHECK ((quantity >= (0)::numeric));

ALTER TABLE inventory ADD CONSTRAINT inventory_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES restaurants(id);

ALTER TABLE inventory_cost_history ADD CONSTRAINT inventory_cost_history_previous_unit_cost_check CHECK ((previous_unit_cost >= (0)::numeric));

ALTER TABLE inventory_cost_history ADD CONSTRAINT inventory_cost_history_receipt_item_id_fkey FOREIGN KEY (receipt_item_id) REFERENCES purchase_receipt_items(id) ON DELETE RESTRICT;

ALTER TABLE inventory_cost_history ADD CONSTRAINT inventory_cost_history_received_inventory_quantity_check CHECK ((received_inventory_quantity > (0)::numeric));

ALTER TABLE inventory_cost_history ADD CONSTRAINT inventory_cost_history_received_unit_cost_check CHECK ((received_unit_cost >= (0)::numeric));

ALTER TABLE inventory_cost_history ADD CONSTRAINT inventory_cost_history_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES restaurants(id) ON DELETE RESTRICT;

ALTER TABLE inventory_cost_history ADD CONSTRAINT inventory_cost_history_restaurant_id_inventory_item_id_fkey FOREIGN KEY (restaurant_id, inventory_item_id) REFERENCES inventory(restaurant_id, id) ON DELETE RESTRICT;

ALTER TABLE inventory_cost_history ADD CONSTRAINT inventory_cost_history_weighted_average_unit_cost_check CHECK (((weighted_average_unit_cost IS NULL) OR (weighted_average_unit_cost >= (0)::numeric)));

ALTER TABLE inventory_transactions ADD CONSTRAINT inventory_transactions_inventory_item_id_fkey FOREIGN KEY (inventory_item_id) REFERENCES inventory(id) ON DELETE RESTRICT;

ALTER TABLE inventory_transactions ADD CONSTRAINT inventory_transactions_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE SET NULL;

ALTER TABLE inventory_transactions ADD CONSTRAINT inventory_transactions_purchase_receipt_item_fk FOREIGN KEY (purchase_receipt_item_id) REFERENCES purchase_receipt_items(id) ON DELETE RESTRICT;

ALTER TABLE inventory_transactions ADD CONSTRAINT inventory_transactions_purchase_receipt_reversal_item_fk FOREIGN KEY (purchase_receipt_reversal_item_id) REFERENCES purchase_receipt_reversal_items(id) ON DELETE RESTRICT;

ALTER TABLE inventory_transactions ADD CONSTRAINT inventory_transactions_quantity_after_check CHECK ((quantity_after >= (0)::numeric));

ALTER TABLE inventory_transactions ADD CONSTRAINT inventory_transactions_quantity_before_check CHECK ((quantity_before >= (0)::numeric));

ALTER TABLE inventory_transactions ADD CONSTRAINT inventory_transactions_quantity_change_check CHECK ((quantity_change <> (0)::numeric));

ALTER TABLE inventory_transactions ADD CONSTRAINT inventory_transactions_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES restaurants(id);

ALTER TABLE inventory_transactions ADD CONSTRAINT inventory_transactions_transaction_type_check CHECK ((transaction_type = ANY (ARRAY['stock_in'::text, 'stock_out'::text, 'adjustment'::text, 'order_deduction'::text, 'order_restoration'::text])));

ALTER TABLE inventory_transactions ADD CONSTRAINT inventory_transactions_unit_cost_check CHECK (((unit_cost IS NULL) OR (unit_cost >= (0)::numeric)));

ALTER TABLE menu_categories ADD CONSTRAINT menu_categories_name_check CHECK ((((char_length(btrim(name)) >= 1) AND (char_length(btrim(name)) <= 80)) AND (name = btrim(name))));

ALTER TABLE menu_categories ADD CONSTRAINT menu_categories_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES restaurants(id);

ALTER TABLE menu_deal_items ADD CONSTRAINT menu_deal_items_deal_id_fkey FOREIGN KEY (deal_id) REFERENCES menu_deals(id) ON DELETE CASCADE;

ALTER TABLE menu_deal_items ADD CONSTRAINT menu_deal_items_menu_item_id_fkey FOREIGN KEY (menu_item_id) REFERENCES menu_items(id) ON DELETE RESTRICT;

ALTER TABLE menu_deal_items ADD CONSTRAINT menu_deal_items_quantity_check CHECK ((quantity > 0));

ALTER TABLE menu_deal_items ADD CONSTRAINT menu_deal_items_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES restaurants(id);

ALTER TABLE menu_deals ADD CONSTRAINT menu_deals_discount_percentage_check CHECK (((discount_percentage >= (0)::numeric) AND (discount_percentage <= (100)::numeric)));

ALTER TABLE menu_deals ADD CONSTRAINT menu_deals_name_check CHECK ((length(TRIM(BOTH FROM name)) > 0));

ALTER TABLE menu_deals ADD CONSTRAINT menu_deals_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES restaurants(id);

ALTER TABLE menu_item_modifier_groups ADD CONSTRAINT menu_item_modifier_groups_menu_item_id_fkey FOREIGN KEY (menu_item_id) REFERENCES menu_items(id) ON DELETE CASCADE;

ALTER TABLE menu_item_modifier_groups ADD CONSTRAINT menu_item_modifier_groups_name_check CHECK ((length(TRIM(BOTH FROM name)) > 0));

ALTER TABLE menu_item_modifier_groups ADD CONSTRAINT menu_item_modifier_groups_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES restaurants(id);

ALTER TABLE menu_item_modifier_groups ADD CONSTRAINT menu_item_modifier_groups_selection_mode_check CHECK ((selection_mode = ANY (ARRAY['single'::text, 'multiple'::text])));

ALTER TABLE menu_item_modifier_options ADD CONSTRAINT menu_item_modifier_options_group_id_fkey FOREIGN KEY (group_id) REFERENCES menu_item_modifier_groups(id) ON DELETE CASCADE;

ALTER TABLE menu_item_modifier_options ADD CONSTRAINT menu_item_modifier_options_name_check CHECK ((length(TRIM(BOTH FROM name)) > 0));

ALTER TABLE menu_item_modifier_options ADD CONSTRAINT menu_item_modifier_options_price_delta_check CHECK ((price_delta >= (0)::numeric));

ALTER TABLE menu_item_modifier_options ADD CONSTRAINT menu_item_modifier_options_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES restaurants(id);

ALTER TABLE menu_items ADD CONSTRAINT menu_items_discount_percentage_check CHECK (((discount_percentage >= (0)::numeric) AND (discount_percentage <= (100)::numeric)));

ALTER TABLE menu_items ADD CONSTRAINT menu_items_price_check CHECK ((price >= (0)::numeric));

ALTER TABLE menu_items ADD CONSTRAINT menu_items_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES restaurants(id);

ALTER TABLE order_archive_events ADD CONSTRAINT order_archive_events_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE order_archive_events ADD CONSTRAINT order_archive_events_archive_id_fkey FOREIGN KEY (archive_id) REFERENCES order_archive_runs(id) ON DELETE RESTRICT;

ALTER TABLE order_archive_events ADD CONSTRAINT order_archive_events_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES restaurants(id) ON DELETE RESTRICT;

ALTER TABLE order_archive_period_locks ADD CONSTRAINT order_archive_period_locks_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES restaurants(id) ON DELETE RESTRICT;

ALTER TABLE order_archive_runs ADD CONSTRAINT order_archive_runs_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE order_archive_runs ADD CONSTRAINT order_archive_runs_order_count_check CHECK ((order_count >= 0));

ALTER TABLE order_archive_runs ADD CONSTRAINT order_archive_runs_order_item_count_check CHECK ((order_item_count >= 0));

ALTER TABLE order_archive_runs ADD CONSTRAINT order_archive_runs_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES restaurants(id) ON DELETE RESTRICT;

ALTER TABLE order_archive_runs ADD CONSTRAINT order_archive_runs_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'running'::text, 'verified'::text, 'complete'::text, 'failed'::text])));

ALTER TABLE order_archive_runs ADD CONSTRAINT order_archive_runs_zip_bytes_check CHECK ((zip_bytes >= 0));

ALTER TABLE order_items ADD CONSTRAINT order_items_deal_id_fkey FOREIGN KEY (deal_id) REFERENCES menu_deals(id) ON DELETE SET NULL;

ALTER TABLE order_items ADD CONSTRAINT order_items_menu_item_id_fkey FOREIGN KEY (menu_item_id) REFERENCES menu_items(id) ON DELETE SET NULL;

ALTER TABLE order_items ADD CONSTRAINT order_items_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE;

ALTER TABLE order_items ADD CONSTRAINT order_items_quantity_check CHECK ((quantity > 0));

ALTER TABLE order_items ADD CONSTRAINT order_items_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES restaurants(id);

ALTER TABLE order_items ADD CONSTRAINT order_items_total_price_check CHECK ((total_price >= (0)::numeric));

ALTER TABLE order_items ADD CONSTRAINT order_items_unit_price_check CHECK ((unit_price >= (0)::numeric));

ALTER TABLE order_number_counters ADD CONSTRAINT order_number_counters_last_number_check CHECK ((last_number >= 0));

ALTER TABLE order_number_counters ADD CONSTRAINT order_number_counters_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES restaurants(id);

ALTER TABLE order_number_counters ADD CONSTRAINT order_number_counters_source_check CHECK ((source = ANY (ARRAY['POS'::text, 'ORD'::text])));

ALTER TABLE order_ready_marks ADD CONSTRAINT order_ready_marks_marked_status_check CHECK ((marked_status = ANY (ARRAY['Ready'::text, 'Completed'::text])));

ALTER TABLE order_ready_marks ADD CONSTRAINT order_ready_marks_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE;

ALTER TABLE orders ADD CONSTRAINT orders_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE orders ADD CONSTRAINT orders_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE SET NULL;

ALTER TABLE orders ADD CONSTRAINT orders_estimated_minutes_check CHECK (((estimated_minutes IS NULL) OR ((estimated_minutes >= 1) AND (estimated_minutes <= 240))));

ALTER TABLE orders ADD CONSTRAINT orders_order_type_check CHECK ((order_type = ANY (ARRAY['Dine In'::text, 'Takeaway'::text, 'Delivery'::text])));

ALTER TABLE orders ADD CONSTRAINT orders_payment_method_check CHECK ((payment_method = ANY (ARRAY['Cash'::text, 'Card'::text, 'Online'::text])));

ALTER TABLE orders ADD CONSTRAINT orders_payment_status_check CHECK ((payment_status = ANY (ARRAY['Unpaid'::text, 'Paid'::text, 'Refunded'::text])));

ALTER TABLE orders ADD CONSTRAINT orders_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES restaurants(id);

ALTER TABLE orders ADD CONSTRAINT orders_restaurant_table_id_fkey FOREIGN KEY (restaurant_table_id) REFERENCES restaurant_tables(id) ON DELETE SET NULL;

ALTER TABLE orders ADD CONSTRAINT orders_status_check CHECK ((status = ANY (ARRAY['Pending'::text, 'Preparing'::text, 'Ready'::text, 'Completed'::text, 'Cancelled'::text])));

ALTER TABLE orders ADD CONSTRAINT orders_table_session_id_fkey FOREIGN KEY (table_session_id) REFERENCES table_sessions(id) ON DELETE SET NULL;

ALTER TABLE platform_access_audit ADD CONSTRAINT platform_access_audit_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES auth.users(id) ON DELETE RESTRICT;

ALTER TABLE platform_access_audit ADD CONSTRAINT platform_access_audit_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES restaurants(id) ON DELETE SET NULL;

ALTER TABLE platform_workspace_sessions ADD CONSTRAINT platform_workspace_sessions_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES restaurants(id) ON DELETE CASCADE;

ALTER TABLE platform_workspace_sessions ADD CONSTRAINT platform_workspace_sessions_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE purchase_number_counters ADD CONSTRAINT purchase_number_counters_last_number_check CHECK ((last_number >= 0));

ALTER TABLE purchase_number_counters ADD CONSTRAINT purchase_number_counters_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES restaurants(id) ON DELETE RESTRICT;

ALTER TABLE purchase_order_items ADD CONSTRAINT purchase_order_items_accepted_quantity_check CHECK ((accepted_quantity >= (0)::numeric));

ALTER TABLE purchase_order_items ADD CONSTRAINT purchase_order_items_check CHECK (((accepted_quantity + rejected_quantity) <= delivered_quantity));

ALTER TABLE purchase_order_items ADD CONSTRAINT purchase_order_items_check1 CHECK ((delivered_quantity <= ordered_quantity));

ALTER TABLE purchase_order_items ADD CONSTRAINT purchase_order_items_delivered_quantity_check CHECK ((delivered_quantity >= (0)::numeric));

ALTER TABLE purchase_order_items ADD CONSTRAINT purchase_order_items_discount_amount_check CHECK ((discount_amount >= (0)::numeric));

ALTER TABLE purchase_order_items ADD CONSTRAINT purchase_order_items_inventory_units_per_purchase_unit_check CHECK ((inventory_units_per_purchase_unit > (0)::numeric));

ALTER TABLE purchase_order_items ADD CONSTRAINT purchase_order_items_ordered_quantity_check CHECK ((ordered_quantity > (0)::numeric));

ALTER TABLE purchase_order_items ADD CONSTRAINT purchase_order_items_rejected_quantity_check CHECK ((rejected_quantity >= (0)::numeric));

ALTER TABLE purchase_order_items ADD CONSTRAINT purchase_order_items_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES restaurants(id) ON DELETE RESTRICT;

ALTER TABLE purchase_order_items ADD CONSTRAINT purchase_order_items_restaurant_id_inventory_item_id_fkey FOREIGN KEY (restaurant_id, inventory_item_id) REFERENCES inventory(restaurant_id, id) ON DELETE RESTRICT;

ALTER TABLE purchase_order_items ADD CONSTRAINT purchase_order_items_restaurant_id_purchase_order_id_fkey FOREIGN KEY (restaurant_id, purchase_order_id) REFERENCES purchase_orders(restaurant_id, id) ON DELETE RESTRICT;

ALTER TABLE purchase_order_items ADD CONSTRAINT purchase_order_items_restaurant_id_supplier_inventory_item_fkey FOREIGN KEY (restaurant_id, supplier_inventory_item_id) REFERENCES supplier_inventory_items(restaurant_id, id) ON DELETE RESTRICT;

ALTER TABLE purchase_order_items ADD CONSTRAINT purchase_order_items_tax_amount_check CHECK ((tax_amount >= (0)::numeric));

ALTER TABLE purchase_order_items ADD CONSTRAINT purchase_order_items_unit_cost_check CHECK ((unit_cost >= (0)::numeric));

ALTER TABLE purchase_orders ADD CONSTRAINT purchase_orders_additional_charges_check CHECK ((additional_charges >= (0)::numeric));

ALTER TABLE purchase_orders ADD CONSTRAINT purchase_orders_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE purchase_orders ADD CONSTRAINT purchase_orders_discount_amount_check CHECK ((discount_amount >= (0)::numeric));

ALTER TABLE purchase_orders ADD CONSTRAINT purchase_orders_grand_total_check CHECK ((grand_total >= (0)::numeric));

ALTER TABLE purchase_orders ADD CONSTRAINT purchase_orders_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES restaurants(id) ON DELETE RESTRICT;

ALTER TABLE purchase_orders ADD CONSTRAINT purchase_orders_restaurant_id_supplier_id_fkey FOREIGN KEY (restaurant_id, supplier_id) REFERENCES suppliers(restaurant_id, id) ON DELETE RESTRICT;

ALTER TABLE purchase_orders ADD CONSTRAINT purchase_orders_status_check CHECK ((status = ANY (ARRAY['Draft'::text, 'Sent'::text, 'Partially Received'::text, 'Received'::text, 'Cancelled'::text])));

ALTER TABLE purchase_orders ADD CONSTRAINT purchase_orders_subtotal_check CHECK ((subtotal >= (0)::numeric));

ALTER TABLE purchase_orders ADD CONSTRAINT purchase_orders_tax_amount_check CHECK ((tax_amount >= (0)::numeric));

ALTER TABLE purchase_receipt_items ADD CONSTRAINT purchase_receipt_items_accepted_quantity_check CHECK ((accepted_quantity >= (0)::numeric));

ALTER TABLE purchase_receipt_items ADD CONSTRAINT purchase_receipt_items_allocated_invoice_amount_check CHECK ((allocated_invoice_amount >= (0)::numeric));

ALTER TABLE purchase_receipt_items ADD CONSTRAINT purchase_receipt_items_check CHECK (((accepted_quantity + rejected_quantity) = delivered_quantity));

ALTER TABLE purchase_receipt_items ADD CONSTRAINT purchase_receipt_items_delivered_quantity_check CHECK ((delivered_quantity > (0)::numeric));

ALTER TABLE purchase_receipt_items ADD CONSTRAINT purchase_receipt_items_inventory_units_per_purchase_unit_check CHECK ((inventory_units_per_purchase_unit > (0)::numeric));

ALTER TABLE purchase_receipt_items ADD CONSTRAINT purchase_receipt_items_landed_unit_cost_check CHECK ((landed_unit_cost >= (0)::numeric));

ALTER TABLE purchase_receipt_items ADD CONSTRAINT purchase_receipt_items_line_cost_check CHECK ((line_cost >= (0)::numeric));

ALTER TABLE purchase_receipt_items ADD CONSTRAINT purchase_receipt_items_rejected_quantity_check CHECK ((rejected_quantity >= (0)::numeric));

ALTER TABLE purchase_receipt_items ADD CONSTRAINT purchase_receipt_items_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES restaurants(id) ON DELETE RESTRICT;

ALTER TABLE purchase_receipt_items ADD CONSTRAINT purchase_receipt_items_restaurant_id_inventory_item_id_fkey FOREIGN KEY (restaurant_id, inventory_item_id) REFERENCES inventory(restaurant_id, id) ON DELETE RESTRICT;

ALTER TABLE purchase_receipt_items ADD CONSTRAINT purchase_receipt_items_restaurant_id_purchase_order_item_i_fkey FOREIGN KEY (restaurant_id, purchase_order_item_id) REFERENCES purchase_order_items(restaurant_id, id) ON DELETE RESTRICT;

ALTER TABLE purchase_receipt_items ADD CONSTRAINT purchase_receipt_items_restaurant_id_receipt_id_fkey FOREIGN KEY (restaurant_id, receipt_id) REFERENCES purchase_receipts(restaurant_id, id) ON DELETE RESTRICT;

ALTER TABLE purchase_receipt_reversal_items ADD CONSTRAINT purchase_receipt_reversal_ite_restaurant_id_inventory_item_fkey FOREIGN KEY (restaurant_id, inventory_item_id) REFERENCES inventory(restaurant_id, id) ON DELETE RESTRICT;

ALTER TABLE purchase_receipt_reversal_items ADD CONSTRAINT purchase_receipt_reversal_ite_restaurant_id_receipt_item_i_fkey FOREIGN KEY (restaurant_id, receipt_item_id) REFERENCES purchase_receipt_items(restaurant_id, id) ON DELETE RESTRICT;

ALTER TABLE purchase_receipt_reversal_items ADD CONSTRAINT purchase_receipt_reversal_ite_reversed_inventory_quantity_check CHECK ((reversed_inventory_quantity >= (0)::numeric));

ALTER TABLE purchase_receipt_reversal_items ADD CONSTRAINT purchase_receipt_reversal_items_costing_method_check CHECK ((costing_method = 'wac_receipt_ledger_replay'::text));

ALTER TABLE purchase_receipt_reversal_items ADD CONSTRAINT purchase_receipt_reversal_items_inventory_cost_after_check CHECK (((inventory_cost_after IS NULL) OR (inventory_cost_after >= (0)::numeric)));

ALTER TABLE purchase_receipt_reversal_items ADD CONSTRAINT purchase_receipt_reversal_items_inventory_cost_before_check CHECK (((inventory_cost_before IS NULL) OR (inventory_cost_before >= (0)::numeric)));

ALTER TABLE purchase_receipt_reversal_items ADD CONSTRAINT purchase_receipt_reversal_items_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES restaurants(id) ON DELETE RESTRICT;

ALTER TABLE purchase_receipt_reversal_items ADD CONSTRAINT purchase_receipt_reversal_items_restaurant_id_reversal_id_fkey FOREIGN KEY (restaurant_id, reversal_id) REFERENCES purchase_receipt_reversals(restaurant_id, id) ON DELETE RESTRICT;

ALTER TABLE purchase_receipt_reversal_items ADD CONSTRAINT purchase_receipt_reversal_items_reversed_invoice_amount_check CHECK ((reversed_invoice_amount >= (0)::numeric));

ALTER TABLE purchase_receipt_reversals ADD CONSTRAINT purchase_receipt_reversals_reason_check CHECK (((length(btrim(reason)) >= 1) AND (length(btrim(reason)) <= 500)));

ALTER TABLE purchase_receipt_reversals ADD CONSTRAINT purchase_receipt_reversals_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES restaurants(id) ON DELETE RESTRICT;

ALTER TABLE purchase_receipt_reversals ADD CONSTRAINT purchase_receipt_reversals_restaurant_id_receipt_id_fkey FOREIGN KEY (restaurant_id, receipt_id) REFERENCES purchase_receipts(restaurant_id, id) ON DELETE RESTRICT;

ALTER TABLE purchase_receipt_reversals ADD CONSTRAINT purchase_receipt_reversals_reversed_by_fkey FOREIGN KEY (reversed_by) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE purchase_receipts ADD CONSTRAINT purchase_receipts_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE purchase_receipts ADD CONSTRAINT purchase_receipts_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES restaurants(id) ON DELETE RESTRICT;

ALTER TABLE purchase_receipts ADD CONSTRAINT purchase_receipts_restaurant_id_purchase_order_id_fkey FOREIGN KEY (restaurant_id, purchase_order_id) REFERENCES purchase_orders(restaurant_id, id) ON DELETE RESTRICT;

ALTER TABLE purchase_receipts ADD CONSTRAINT purchase_receipts_status_check CHECK ((status = ANY (ARRAY['Posted'::text, 'Reversed'::text])));

ALTER TABLE purchase_receipts ADD CONSTRAINT purchase_receipts_supplier_invoice_total_check CHECK (((supplier_invoice_total IS NULL) OR (supplier_invoice_total >= (0)::numeric)));

ALTER TABLE recipe_items ADD CONSTRAINT recipe_items_inventory_item_id_fkey FOREIGN KEY (inventory_item_id) REFERENCES inventory(id) ON DELETE RESTRICT;

ALTER TABLE recipe_items ADD CONSTRAINT recipe_items_menu_item_id_fkey FOREIGN KEY (menu_item_id) REFERENCES menu_items(id) ON DELETE CASCADE;

ALTER TABLE recipe_items ADD CONSTRAINT recipe_items_quantity_check CHECK ((quantity > (0)::numeric));

ALTER TABLE recipe_items ADD CONSTRAINT recipe_items_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES restaurants(id);

ALTER TABLE restaurant_dashboard_themes ADD CONSTRAINT restaurant_dashboard_themes_custom_payload_check CHECK ((((theme_id ~~ 'custom-%'::text) AND (custom_theme IS NOT NULL) AND ((custom_theme ->> 'id'::text) = theme_id) AND ((custom_theme ->> 'custom'::text) = 'true'::text) AND (pg_column_size(custom_theme) <= 4096)) OR ((theme_id !~~ 'custom-%'::text) AND (custom_theme IS NULL))));

ALTER TABLE restaurant_dashboard_themes ADD CONSTRAINT restaurant_dashboard_themes_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES restaurants(id) ON DELETE CASCADE;

ALTER TABLE restaurant_dashboard_themes ADD CONSTRAINT restaurant_dashboard_themes_theme_id_check CHECK (((theme_id = ANY (ARRAY['plum-elegance'::text, 'forest-fresh'::text, 'royal-gold'::text, 'ocean-blue'::text, 'terracotta'::text, 'minimal-ivory'::text, 'midnight'::text, 'cherry-red'::text, 'lavender'::text, 'modern-teal'::text])) OR (theme_id ~ '^custom-[a-z0-9]+$'::text)));

ALTER TABLE restaurant_guest_design_drafts ADD CONSTRAINT restaurant_guest_design_drafts_design_config_check CHECK (((jsonb_typeof(design_config) = 'object'::text) AND (pg_column_size(design_config) <= 65536)));

ALTER TABLE restaurant_guest_design_drafts ADD CONSTRAINT restaurant_guest_design_drafts_layout_id_check CHECK ((layout_id ~ '^[a-z][a-z0-9-]{1,49}$'::text));

ALTER TABLE restaurant_guest_design_drafts ADD CONSTRAINT restaurant_guest_design_drafts_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES restaurants(id) ON DELETE CASCADE;

ALTER TABLE restaurant_guest_themes ADD CONSTRAINT restaurant_guest_themes_custom_payload_check CHECK ((((theme_id ~~ 'custom-%'::text) AND (custom_theme IS NOT NULL) AND ((custom_theme ->> 'id'::text) = theme_id) AND ((custom_theme ->> 'custom'::text) = 'true'::text) AND (pg_column_size(custom_theme) <= 4096)) OR ((theme_id !~~ 'custom-%'::text) AND (custom_theme IS NULL))));

ALTER TABLE restaurant_guest_themes ADD CONSTRAINT restaurant_guest_themes_design_config_check CHECK (((jsonb_typeof(design_config) = 'object'::text) AND (pg_column_size(design_config) <= 65536)));

ALTER TABLE restaurant_guest_themes ADD CONSTRAINT restaurant_guest_themes_layout_id_check CHECK ((layout_id ~ '^[a-z][a-z0-9-]{1,49}$'::text));

ALTER TABLE restaurant_guest_themes ADD CONSTRAINT restaurant_guest_themes_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES restaurants(id) ON DELETE CASCADE;

ALTER TABLE restaurant_guest_themes ADD CONSTRAINT restaurant_guest_themes_theme_id_check CHECK (((theme_id = ANY (ARRAY['plum-elegance'::text, 'forest-fresh'::text, 'royal-gold'::text, 'ocean-blue'::text, 'terracotta'::text, 'minimal-ivory'::text, 'midnight'::text, 'cherry-red'::text, 'lavender'::text, 'modern-teal'::text])) OR (theme_id ~ '^custom-[a-z0-9]+$'::text)));

ALTER TABLE restaurant_settings ADD CONSTRAINT restaurant_settings_coordinates_check CHECK ((((latitude IS NULL) AND (longitude IS NULL)) OR (((latitude >= ('-90'::integer)::double precision) AND (latitude <= (90)::double precision)) AND ((longitude >= ('-180'::integer)::double precision) AND (longitude <= (180)::double precision)))));

ALTER TABLE restaurant_settings ADD CONSTRAINT restaurant_settings_heading_background_opacity_check CHECK (((heading_background_opacity >= 0) AND (heading_background_opacity <= 50)));

ALTER TABLE restaurant_settings ADD CONSTRAINT restaurant_settings_order_radius_check CHECK (((order_radius_m >= 20) AND (order_radius_m <= 1000)));

ALTER TABLE restaurant_settings ADD CONSTRAINT restaurant_settings_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES restaurants(id);

ALTER TABLE restaurant_tables ADD CONSTRAINT restaurant_tables_capacity_check CHECK ((capacity > 0));

ALTER TABLE restaurant_tables ADD CONSTRAINT restaurant_tables_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES restaurants(id);

ALTER TABLE restaurant_tables ADD CONSTRAINT restaurant_tables_status_check CHECK ((status = ANY (ARRAY['Available'::text, 'Occupied'::text, 'Reserved'::text])));

ALTER TABLE restaurants ADD CONSTRAINT restaurants_name_check CHECK ((length(TRIM(BOTH FROM name)) > 0));

ALTER TABLE restaurants ADD CONSTRAINT restaurants_slug_check CHECK ((slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'::text));

ALTER TABLE shift_templates ADD CONSTRAINT shift_templates_check CHECK ((start_time <> end_time));

ALTER TABLE shift_templates ADD CONSTRAINT shift_templates_name_check CHECK (((char_length(TRIM(BOTH FROM name)) >= 1) AND (char_length(TRIM(BOTH FROM name)) <= 40)));

ALTER TABLE shift_templates ADD CONSTRAINT shift_templates_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES restaurants(id) ON DELETE RESTRICT;

ALTER TABLE staff_activity ADD CONSTRAINT staff_activity_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE staff_activity ADD CONSTRAINT staff_activity_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES restaurants(id);

ALTER TABLE staff_attendance ADD CONSTRAINT staff_attendance_check CHECK (((checked_out_at IS NULL) OR (checked_in_at IS NOT NULL)));

ALTER TABLE staff_attendance ADD CONSTRAINT staff_attendance_check1 CHECK (((checked_out_at IS NULL) OR (checked_out_at > checked_in_at)));

ALTER TABLE staff_attendance ADD CONSTRAINT staff_attendance_check2 CHECK (((status = ANY (ARRAY['Present'::text, 'Late'::text])) OR ((checked_in_at IS NULL) AND (checked_out_at IS NULL))));

ALTER TABLE staff_attendance ADD CONSTRAINT staff_attendance_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES restaurants(id) ON DELETE RESTRICT;

ALTER TABLE staff_attendance ADD CONSTRAINT staff_attendance_restaurant_id_staff_user_id_fkey FOREIGN KEY (restaurant_id, staff_user_id) REFERENCES staff_members(restaurant_id, user_id) ON DELETE RESTRICT;

ALTER TABLE staff_attendance ADD CONSTRAINT staff_attendance_status_check CHECK ((status = ANY (ARRAY['Present'::text, 'Absent'::text, 'Late'::text, 'On leave'::text, 'Day off'::text])));

ALTER TABLE staff_members ADD CONSTRAINT staff_members_assigned_by_fkey FOREIGN KEY (assigned_by) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE staff_members ADD CONSTRAINT staff_members_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES restaurants(id);

ALTER TABLE staff_members ADD CONSTRAINT staff_members_role_check CHECK ((role = ANY (ARRAY['admin'::text, 'owner'::text, 'kitchen'::text, 'waiter'::text, 'cashier'::text])));

ALTER TABLE staff_members ADD CONSTRAINT staff_members_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE staff_shifts ADD CONSTRAINT staff_shifts_check CHECK ((start_time <> end_time));

ALTER TABLE staff_shifts ADD CONSTRAINT staff_shifts_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES restaurants(id) ON DELETE RESTRICT;

ALTER TABLE staff_shifts ADD CONSTRAINT staff_shifts_restaurant_id_shift_template_id_fkey FOREIGN KEY (restaurant_id, shift_template_id) REFERENCES shift_templates(restaurant_id, id) ON DELETE RESTRICT;

ALTER TABLE staff_shifts ADD CONSTRAINT staff_shifts_restaurant_id_staff_user_id_fkey FOREIGN KEY (restaurant_id, staff_user_id) REFERENCES staff_members(restaurant_id, user_id) ON DELETE CASCADE;

ALTER TABLE supplier_inventory_items ADD CONSTRAINT supplier_inventory_items_inventory_units_per_purchase_uni_check CHECK ((inventory_units_per_purchase_unit > (0)::numeric));

ALTER TABLE supplier_inventory_items ADD CONSTRAINT supplier_inventory_items_last_purchase_unit_cost_check CHECK (((last_purchase_unit_cost IS NULL) OR (last_purchase_unit_cost >= (0)::numeric)));

ALTER TABLE supplier_inventory_items ADD CONSTRAINT supplier_inventory_items_purchase_unit_check CHECK (((length(btrim(purchase_unit)) >= 1) AND (length(btrim(purchase_unit)) <= 48)));

ALTER TABLE supplier_inventory_items ADD CONSTRAINT supplier_inventory_items_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES restaurants(id) ON DELETE RESTRICT;

ALTER TABLE supplier_inventory_items ADD CONSTRAINT supplier_inventory_items_restaurant_id_inventory_item_id_fkey FOREIGN KEY (restaurant_id, inventory_item_id) REFERENCES inventory(restaurant_id, id) ON DELETE RESTRICT;

ALTER TABLE supplier_inventory_items ADD CONSTRAINT supplier_inventory_items_restaurant_id_supplier_id_fkey FOREIGN KEY (restaurant_id, supplier_id) REFERENCES suppliers(restaurant_id, id) ON DELETE RESTRICT;

ALTER TABLE supplier_payments ADD CONSTRAINT supplier_payments_amount_check CHECK ((amount > (0)::numeric));

ALTER TABLE supplier_payments ADD CONSTRAINT supplier_payments_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE supplier_payments ADD CONSTRAINT supplier_payments_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES restaurants(id) ON DELETE RESTRICT;

ALTER TABLE supplier_payments ADD CONSTRAINT supplier_payments_restaurant_id_purchase_order_id_fkey FOREIGN KEY (restaurant_id, purchase_order_id) REFERENCES purchase_orders(restaurant_id, id) ON DELETE RESTRICT;

ALTER TABLE supplier_payments ADD CONSTRAINT supplier_payments_restaurant_id_reverses_payment_id_fkey FOREIGN KEY (restaurant_id, reverses_payment_id) REFERENCES supplier_payments(restaurant_id, id) ON DELETE RESTRICT;

ALTER TABLE supplier_payments ADD CONSTRAINT supplier_payments_restaurant_id_supplier_id_fkey FOREIGN KEY (restaurant_id, supplier_id) REFERENCES suppliers(restaurant_id, id) ON DELETE RESTRICT;

ALTER TABLE suppliers ADD CONSTRAINT suppliers_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE suppliers ADD CONSTRAINT suppliers_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES restaurants(id) ON DELETE RESTRICT;

ALTER TABLE suppliers ADD CONSTRAINT suppliers_supplier_name_check CHECK (((length(btrim(supplier_name)) >= 1) AND (length(btrim(supplier_name)) <= 160)));

ALTER TABLE table_session_visitors ADD CONSTRAINT table_session_visitors_session_id_fkey FOREIGN KEY (session_id) REFERENCES table_sessions(id) ON DELETE CASCADE;

ALTER TABLE table_sessions ADD CONSTRAINT table_sessions_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES restaurants(id);

ALTER TABLE table_sessions ADD CONSTRAINT table_sessions_restaurant_table_id_fkey FOREIGN KEY (restaurant_table_id) REFERENCES restaurant_tables(id) ON DELETE CASCADE;

ALTER TABLE table_sessions ADD CONSTRAINT table_sessions_status_check CHECK ((status = ANY (ARRAY['active'::text, 'closed'::text])));

ALTER TABLE waiter_assignment_history ADD CONSTRAINT waiter_assignment_history_action_check CHECK ((action = ANY (ARRAY['assigned'::text, 'removed'::text])));

ALTER TABLE waiter_table_assignments ADD CONSTRAINT waiter_table_assignments_restaurant_id_fkey FOREIGN KEY (restaurant_id) REFERENCES restaurants(id);

ALTER TABLE waiter_table_assignments ADD CONSTRAINT wta_table_same_restaurant FOREIGN KEY (table_id, restaurant_id) REFERENCES restaurant_tables(id, restaurant_id) ON DELETE CASCADE;

ALTER TABLE waiter_table_assignments ADD CONSTRAINT wta_waiter_same_restaurant FOREIGN KEY (waiter_id, restaurant_id) REFERENCES staff_members(user_id, restaurant_id) ON DELETE CASCADE;

-- ===== triggers =====
CREATE TRIGGER assign_short_order_number_before_insert BEFORE INSERT ON public.orders FOR EACH ROW WHEN (((current_setting('app.order_archive_restore'::text, true) IS DISTINCT FROM 'true'::text) OR (auth.role() IS DISTINCT FROM 'service_role'::text))) EXECUTE FUNCTION assign_short_order_number();

CREATE TRIGGER deduct_inventory_when_order_inserted_ready AFTER INSERT ON public.orders FOR EACH ROW WHEN ((new.status = 'Ready'::text)) EXECUTE FUNCTION deduct_inventory_when_order_ready();

CREATE TRIGGER deduct_inventory_when_order_marked_ready AFTER UPDATE OF status ON public.orders FOR EACH ROW WHEN (((new.status = 'Ready'::text) AND (old.status IS DISTINCT FROM new.status))) EXECUTE FUNCTION deduct_inventory_when_order_ready();

CREATE TRIGGER enforce_inventory_staff_permissions_before_write BEFORE INSERT OR DELETE OR UPDATE ON public.inventory FOR EACH ROW EXECUTE FUNCTION enforce_inventory_staff_permissions();

CREATE TRIGGER enforce_inventory_transaction_staff_permissions_before_insert BEFORE INSERT ON public.inventory_transactions FOR EACH ROW EXECUTE FUNCTION enforce_inventory_transaction_staff_permissions();

CREATE TRIGGER enforce_purchase_tenant_and_role_before_write BEFORE INSERT OR DELETE OR UPDATE ON public.inventory_cost_history FOR EACH ROW EXECUTE FUNCTION enforce_purchase_tenant_and_role();

CREATE TRIGGER enforce_purchase_tenant_and_role_before_write BEFORE INSERT OR DELETE OR UPDATE ON public.purchase_number_counters FOR EACH ROW EXECUTE FUNCTION enforce_purchase_tenant_and_role();

CREATE TRIGGER enforce_purchase_tenant_and_role_before_write BEFORE INSERT OR DELETE OR UPDATE ON public.purchase_order_items FOR EACH ROW EXECUTE FUNCTION enforce_purchase_tenant_and_role();

CREATE TRIGGER enforce_purchase_tenant_and_role_before_write BEFORE INSERT OR DELETE OR UPDATE ON public.purchase_orders FOR EACH ROW EXECUTE FUNCTION enforce_purchase_tenant_and_role();

CREATE TRIGGER enforce_purchase_tenant_and_role_before_write BEFORE INSERT OR DELETE OR UPDATE ON public.purchase_receipt_items FOR EACH ROW EXECUTE FUNCTION enforce_purchase_tenant_and_role();

CREATE TRIGGER enforce_purchase_tenant_and_role_before_write BEFORE INSERT OR DELETE OR UPDATE ON public.purchase_receipt_reversal_items FOR EACH ROW EXECUTE FUNCTION enforce_purchase_tenant_and_role();

CREATE TRIGGER enforce_purchase_tenant_and_role_before_write BEFORE INSERT OR DELETE OR UPDATE ON public.purchase_receipt_reversals FOR EACH ROW EXECUTE FUNCTION enforce_purchase_tenant_and_role();

CREATE TRIGGER enforce_purchase_tenant_and_role_before_write BEFORE INSERT OR DELETE OR UPDATE ON public.purchase_receipts FOR EACH ROW EXECUTE FUNCTION enforce_purchase_tenant_and_role();

CREATE TRIGGER enforce_purchase_tenant_and_role_before_write BEFORE INSERT OR DELETE OR UPDATE ON public.supplier_inventory_items FOR EACH ROW EXECUTE FUNCTION enforce_purchase_tenant_and_role();

CREATE TRIGGER enforce_purchase_tenant_and_role_before_write BEFORE INSERT OR DELETE OR UPDATE ON public.supplier_payments FOR EACH ROW EXECUTE FUNCTION enforce_purchase_tenant_and_role();

CREATE TRIGGER enforce_purchase_tenant_and_role_before_write BEFORE INSERT OR DELETE OR UPDATE ON public.suppliers FOR EACH ROW EXECUTE FUNCTION enforce_purchase_tenant_and_role();

CREATE TRIGGER enforce_recipe_staff_permissions_before_write BEFORE INSERT OR DELETE OR UPDATE ON public.recipe_items FOR EACH ROW EXECUTE FUNCTION enforce_recipe_staff_permissions();

CREATE TRIGGER enforce_staff_order_permissions_before_write BEFORE INSERT OR UPDATE ON public.orders FOR EACH ROW WHEN (((current_setting('app.order_archive_restore'::text, true) IS DISTINCT FROM 'true'::text) OR (auth.role() IS DISTINCT FROM 'service_role'::text))) EXECUTE FUNCTION enforce_staff_order_permissions();

CREATE TRIGGER enforce_waiter_order_item_prices_before_write BEFORE INSERT OR DELETE OR UPDATE ON public.order_items FOR EACH ROW WHEN ((((current_setting('app.order_archive_restore'::text, true) IS DISTINCT FROM 'true'::text) OR (auth.role() IS DISTINCT FROM 'service_role'::text)) AND ((current_setting('app.order_archive_operation'::text, true) IS DISTINCT FROM 'true'::text) OR (auth.role() IS DISTINCT FROM 'service_role'::text)))) EXECUTE FUNCTION enforce_waiter_order_item_prices();

CREATE TRIGGER ensure_table_session_before_order_insert BEFORE INSERT ON public.orders FOR EACH ROW EXECUTE FUNCTION ensure_table_session_for_order();

CREATE TRIGGER occupy_table_after_dine_in_order_insert AFTER INSERT ON public.orders FOR EACH ROW WHEN (((current_setting('app.order_archive_restore'::text, true) IS DISTINCT FROM 'true'::text) OR (auth.role() IS DISTINCT FROM 'service_role'::text))) EXECUTE FUNCTION occupy_table_for_dine_in_order();

CREATE TRIGGER prevent_staff_super_admin_flag_change BEFORE INSERT OR UPDATE OF is_super_admin ON public.staff_members FOR EACH ROW EXECUTE FUNCTION prevent_staff_super_admin_flag_change();

CREATE TRIGGER protect_purchase_receipt_items BEFORE DELETE OR UPDATE ON public.purchase_receipt_items FOR EACH ROW EXECUTE FUNCTION prevent_posted_purchase_mutation();

CREATE TRIGGER protect_purchase_receipt_reversal_items BEFORE DELETE OR UPDATE ON public.purchase_receipt_reversal_items FOR EACH ROW EXECUTE FUNCTION prevent_posted_purchase_mutation();

CREATE TRIGGER protect_purchase_receipt_reversals BEFORE DELETE OR UPDATE ON public.purchase_receipt_reversals FOR EACH ROW EXECUTE FUNCTION prevent_posted_purchase_mutation();

CREATE TRIGGER protect_purchase_receipts BEFORE DELETE OR UPDATE ON public.purchase_receipts FOR EACH ROW EXECUTE FUNCTION prevent_posted_purchase_mutation();

CREATE TRIGGER protect_received_purchase_items BEFORE DELETE OR UPDATE ON public.purchase_order_items FOR EACH ROW EXECUTE FUNCTION prevent_posted_purchase_mutation();

CREATE TRIGGER protect_supplier_payments BEFORE DELETE OR UPDATE ON public.supplier_payments FOR EACH ROW EXECUTE FUNCTION prevent_posted_purchase_mutation();

CREATE TRIGGER record_inventory_staff_activity_after_insert AFTER INSERT ON public.inventory_transactions FOR EACH ROW EXECUTE FUNCTION record_inventory_staff_activity();

CREATE TRIGGER record_order_ready_mark_after_status_change AFTER UPDATE OF status ON public.orders FOR EACH ROW WHEN (((new.status = ANY (ARRAY['Ready'::text, 'Completed'::text])) AND (old.status IS DISTINCT FROM new.status) AND ((current_setting('app.order_archive_restore'::text, true) IS DISTINCT FROM 'true'::text) OR (auth.role() IS DISTINCT FROM 'service_role'::text)) AND ((current_setting('app.order_archive_operation'::text, true) IS DISTINCT FROM 'true'::text) OR (auth.role() IS DISTINCT FROM 'service_role'::text)))) EXECUTE FUNCTION record_order_ready_mark();

CREATE TRIGGER record_order_staff_activity_after_delete AFTER DELETE ON public.orders FOR EACH ROW EXECUTE FUNCTION record_order_staff_activity();

CREATE TRIGGER record_order_staff_activity_after_insert AFTER INSERT ON public.orders FOR EACH ROW EXECUTE FUNCTION record_order_staff_activity();

CREATE TRIGGER record_order_staff_activity_after_update AFTER UPDATE OF status, payment_status ON public.orders FOR EACH ROW EXECUTE FUNCTION record_order_staff_activity();

CREATE TRIGGER refresh_customer_order_totals_after_change AFTER INSERT OR DELETE OR UPDATE ON public.orders FOR EACH ROW EXECUTE FUNCTION refresh_customer_order_totals();

CREATE TRIGGER release_table_after_order_delete AFTER DELETE ON public.orders FOR EACH ROW EXECUTE FUNCTION release_table_after_order_delete();

CREATE TRIGGER release_table_after_order_payment_or_completion AFTER UPDATE OF status, payment_status ON public.orders FOR EACH ROW EXECUTE FUNCTION release_table_after_order_payment_or_completion();

CREATE TRIGGER restore_inventory_when_order_cancelled BEFORE UPDATE OF status ON public.orders FOR EACH ROW EXECUTE FUNCTION restore_inventory_for_order_change();

CREATE TRIGGER restore_inventory_when_order_deleted BEFORE DELETE ON public.orders FOR EACH ROW EXECUTE FUNCTION restore_inventory_for_order_change();

CREATE TRIGGER sync_table_visit_session_after_status_change AFTER UPDATE OF status ON public.restaurant_tables FOR EACH ROW EXECUTE FUNCTION sync_table_visit_session();

CREATE TRIGGER tenant_fill_and_validate BEFORE INSERT OR DELETE OR UPDATE ON public.customers FOR EACH ROW EXECUTE FUNCTION tenant_fill_and_validate();

CREATE TRIGGER tenant_fill_and_validate BEFORE INSERT OR DELETE OR UPDATE ON public.guest_requests FOR EACH ROW EXECUTE FUNCTION tenant_fill_and_validate();

CREATE TRIGGER tenant_fill_and_validate BEFORE INSERT OR DELETE OR UPDATE ON public.inventory FOR EACH ROW EXECUTE FUNCTION tenant_fill_and_validate();

CREATE TRIGGER tenant_fill_and_validate BEFORE INSERT OR DELETE OR UPDATE ON public.inventory_transactions FOR EACH ROW EXECUTE FUNCTION tenant_fill_and_validate();

CREATE TRIGGER tenant_fill_and_validate BEFORE INSERT OR DELETE OR UPDATE ON public.menu_deal_items FOR EACH ROW EXECUTE FUNCTION tenant_fill_and_validate();

CREATE TRIGGER tenant_fill_and_validate BEFORE INSERT OR DELETE OR UPDATE ON public.menu_deals FOR EACH ROW EXECUTE FUNCTION tenant_fill_and_validate();

CREATE TRIGGER tenant_fill_and_validate BEFORE INSERT OR DELETE OR UPDATE ON public.menu_item_modifier_groups FOR EACH ROW EXECUTE FUNCTION tenant_fill_and_validate();

CREATE TRIGGER tenant_fill_and_validate BEFORE INSERT OR DELETE OR UPDATE ON public.menu_item_modifier_options FOR EACH ROW EXECUTE FUNCTION tenant_fill_and_validate();

CREATE TRIGGER tenant_fill_and_validate BEFORE INSERT OR DELETE OR UPDATE ON public.menu_items FOR EACH ROW EXECUTE FUNCTION tenant_fill_and_validate();

CREATE TRIGGER tenant_fill_and_validate BEFORE INSERT OR DELETE OR UPDATE ON public.order_items FOR EACH ROW EXECUTE FUNCTION tenant_fill_and_validate();

CREATE TRIGGER tenant_fill_and_validate BEFORE INSERT OR DELETE OR UPDATE ON public.order_number_counters FOR EACH ROW EXECUTE FUNCTION tenant_fill_and_validate();

CREATE TRIGGER tenant_fill_and_validate BEFORE INSERT OR DELETE OR UPDATE ON public.orders FOR EACH ROW EXECUTE FUNCTION tenant_fill_and_validate();

CREATE TRIGGER tenant_fill_and_validate BEFORE INSERT OR DELETE OR UPDATE ON public.recipe_items FOR EACH ROW EXECUTE FUNCTION tenant_fill_and_validate();

CREATE TRIGGER tenant_fill_and_validate BEFORE INSERT OR DELETE OR UPDATE ON public.restaurant_settings FOR EACH ROW EXECUTE FUNCTION tenant_fill_and_validate();

CREATE TRIGGER tenant_fill_and_validate BEFORE INSERT OR DELETE OR UPDATE ON public.restaurant_tables FOR EACH ROW EXECUTE FUNCTION tenant_fill_and_validate();

CREATE TRIGGER tenant_fill_and_validate BEFORE INSERT OR DELETE OR UPDATE ON public.staff_activity FOR EACH ROW EXECUTE FUNCTION tenant_fill_and_validate();

CREATE TRIGGER tenant_fill_and_validate BEFORE INSERT OR DELETE OR UPDATE ON public.staff_members FOR EACH ROW EXECUTE FUNCTION tenant_fill_and_validate();

CREATE TRIGGER tenant_fill_and_validate BEFORE INSERT OR DELETE OR UPDATE ON public.table_sessions FOR EACH ROW EXECUTE FUNCTION tenant_fill_and_validate();

CREATE TRIGGER wta_before_insert BEFORE INSERT ON public.waiter_table_assignments FOR EACH ROW EXECUTE FUNCTION wta_before_insert();

CREATE TRIGGER wta_before_update BEFORE UPDATE ON public.waiter_table_assignments FOR EACH ROW EXECUTE FUNCTION wta_before_update();

CREATE TRIGGER wta_history_ins AFTER INSERT ON public.waiter_table_assignments FOR EACH ROW EXECUTE FUNCTION wta_write_history();

CREATE TRIGGER wta_history_upd AFTER UPDATE ON public.waiter_table_assignments FOR EACH ROW EXECUTE FUNCTION wta_write_history();

CREATE TRIGGER wta_on_restaurant_deactivate AFTER UPDATE OF is_active ON public.restaurants FOR EACH ROW EXECUTE FUNCTION wta_on_restaurant_deactivate();

CREATE TRIGGER wta_on_staff_delete BEFORE DELETE ON public.staff_members FOR EACH ROW EXECUTE FUNCTION wta_on_staff_delete();

CREATE TRIGGER wta_on_staff_update BEFORE UPDATE OF role, restaurant_id ON public.staff_members FOR EACH ROW EXECUTE FUNCTION wta_on_staff_update();

CREATE TRIGGER wta_on_table_delete BEFORE DELETE ON public.restaurant_tables FOR EACH ROW EXECUTE FUNCTION wta_on_table_delete();

CREATE TRIGGER zz_append_guest_item_description BEFORE INSERT ON public.order_items FOR EACH ROW EXECUTE FUNCTION append_guest_item_description();

-- ===== enable RLS =====
ALTER TABLE public.archived_orders ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.customers ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.guest_requests ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.inventory ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.inventory_cost_history ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.inventory_transactions ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.menu_categories ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.menu_deal_items ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.menu_deals ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.menu_item_modifier_groups ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.menu_item_modifier_options ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.menu_items ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.offline_bill_sync ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.order_archive_events ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.order_archive_period_locks ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.order_archive_runs ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.order_items ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.order_number_counters ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.order_ready_marks ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.platform_access_audit ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.platform_workspace_sessions ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.purchase_number_counters ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.purchase_order_items ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.purchase_orders ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.purchase_receipt_items ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.purchase_receipt_reversal_items ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.purchase_receipt_reversals ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.purchase_receipts ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.recipe_items ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.restaurant_dashboard_themes ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.restaurant_guest_design_drafts ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.restaurant_guest_themes ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.restaurant_settings ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.restaurant_tables ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.restaurants ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.shift_templates ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.staff_activity ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.staff_attendance ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.staff_members ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.staff_shifts ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.supplier_inventory_items ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.supplier_payments ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.suppliers ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.table_session_visitors ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.table_sessions ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.waiter_assignment_history ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.waiter_table_assignments ENABLE ROW LEVEL SECURITY;

-- ===== policies =====
CREATE POLICY customers_admin_manage ON public.customers AS PERMISSIVE FOR ALL TO authenticated USING ((( SELECT current_staff_role() AS current_staff_role) = 'admin'::text)) WITH CHECK ((( SELECT current_staff_role() AS current_staff_role) = 'admin'::text));

CREATE POLICY guest_requests_staff_read ON public.guest_requests AS PERMISSIVE FOR SELECT TO authenticated USING ((( SELECT current_staff_role() AS current_staff_role) = ANY (ARRAY['admin'::text, 'waiter'::text, 'kitchen'::text])));

CREATE POLICY guest_requests_staff_update ON public.guest_requests AS PERMISSIVE FOR UPDATE TO authenticated USING ((( SELECT current_staff_role() AS current_staff_role) = ANY (ARRAY['admin'::text, 'waiter'::text, 'kitchen'::text]))) WITH CHECK ((( SELECT current_staff_role() AS current_staff_role) = ANY (ARRAY['admin'::text, 'waiter'::text, 'kitchen'::text])));

CREATE POLICY inventory_admin_manage ON public.inventory AS PERMISSIVE FOR ALL TO authenticated USING ((( SELECT current_staff_role() AS current_staff_role) = 'admin'::text)) WITH CHECK ((( SELECT current_staff_role() AS current_staff_role) = 'admin'::text));

CREATE POLICY inventory_kitchen_manage ON public.inventory AS PERMISSIVE FOR ALL TO authenticated USING ((( SELECT current_staff_role() AS current_staff_role) = 'kitchen'::text)) WITH CHECK ((( SELECT current_staff_role() AS current_staff_role) = 'kitchen'::text));

CREATE POLICY inventory_transactions_admin_manage ON public.inventory_transactions AS PERMISSIVE FOR ALL TO authenticated USING ((( SELECT current_staff_role() AS current_staff_role) = 'admin'::text)) WITH CHECK ((( SELECT current_staff_role() AS current_staff_role) = 'admin'::text));

CREATE POLICY inventory_transactions_kitchen_insert ON public.inventory_transactions AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK ((( SELECT current_staff_role() AS current_staff_role) = 'kitchen'::text));

CREATE POLICY inventory_transactions_kitchen_read ON public.inventory_transactions AS PERMISSIVE FOR SELECT TO authenticated USING ((( SELECT current_staff_role() AS current_staff_role) = 'kitchen'::text));

CREATE POLICY menu_categories_insert ON public.menu_categories AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK (((restaurant_id = ( SELECT current_restaurant_id() AS current_restaurant_id)) AND (( SELECT current_staff_role() AS current_staff_role) = 'admin'::text)));

CREATE POLICY menu_categories_read ON public.menu_categories AS PERMISSIVE FOR SELECT TO authenticated USING (((restaurant_id = ( SELECT current_restaurant_id() AS current_restaurant_id)) AND (( SELECT current_staff_role() AS current_staff_role) = ANY (ARRAY['admin'::text, 'kitchen'::text, 'waiter'::text]))));

CREATE POLICY menu_deal_items_admin_manage ON public.menu_deal_items AS PERMISSIVE FOR ALL TO authenticated USING ((( SELECT current_staff_role() AS current_staff_role) = 'admin'::text)) WITH CHECK ((( SELECT current_staff_role() AS current_staff_role) = 'admin'::text));

CREATE POLICY menu_deal_items_read_for_staff ON public.menu_deal_items AS PERMISSIVE FOR SELECT TO authenticated USING ((( SELECT current_staff_role() AS current_staff_role) = ANY (ARRAY['admin'::text, 'kitchen'::text, 'waiter'::text, 'cashier'::text])));

CREATE POLICY menu_deals_admin_manage ON public.menu_deals AS PERMISSIVE FOR ALL TO authenticated USING ((( SELECT current_staff_role() AS current_staff_role) = 'admin'::text)) WITH CHECK ((( SELECT current_staff_role() AS current_staff_role) = 'admin'::text));

CREATE POLICY menu_deals_read_for_staff ON public.menu_deals AS PERMISSIVE FOR SELECT TO authenticated USING ((( SELECT current_staff_role() AS current_staff_role) = ANY (ARRAY['admin'::text, 'kitchen'::text, 'waiter'::text, 'cashier'::text])));

CREATE POLICY menu_items_admin_manage ON public.menu_items AS PERMISSIVE FOR ALL TO authenticated USING ((( SELECT current_staff_role() AS current_staff_role) = 'admin'::text)) WITH CHECK ((( SELECT current_staff_role() AS current_staff_role) = 'admin'::text));

CREATE POLICY menu_items_read_for_app_roles ON public.menu_items AS PERMISSIVE FOR SELECT TO authenticated USING ((( SELECT current_staff_role() AS current_staff_role) = ANY (ARRAY['admin'::text, 'kitchen'::text, 'waiter'::text])));

CREATE POLICY menu_modifier_groups_staff_read ON public.menu_item_modifier_groups AS PERMISSIVE FOR SELECT TO authenticated USING ((( SELECT current_staff_role() AS current_staff_role) = ANY (ARRAY['admin'::text, 'waiter'::text, 'cashier'::text, 'kitchen'::text])));

CREATE POLICY menu_modifier_options_staff_read ON public.menu_item_modifier_options AS PERMISSIVE FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM menu_item_modifier_groups g
  WHERE ((g.id = menu_item_modifier_options.group_id) AND (( SELECT current_staff_role() AS current_staff_role) = ANY (ARRAY['admin'::text, 'waiter'::text, 'cashier'::text, 'kitchen'::text]))))));

CREATE POLICY offline_bill_sync_add ON public.offline_bill_sync AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK (((restaurant_id = current_restaurant_id()) AND (created_by = auth.uid())));

CREATE POLICY offline_bill_sync_read ON public.offline_bill_sync AS PERMISSIVE FOR SELECT TO authenticated USING ((restaurant_id = current_restaurant_id()));

CREATE POLICY order_items_admin_manage ON public.order_items AS PERMISSIVE FOR ALL TO authenticated USING ((( SELECT current_staff_role() AS current_staff_role) = 'admin'::text)) WITH CHECK ((( SELECT current_staff_role() AS current_staff_role) = 'admin'::text));

CREATE POLICY order_items_cashier_read ON public.order_items AS PERMISSIVE FOR SELECT TO authenticated USING ((( SELECT current_staff_role() AS current_staff_role) = 'cashier'::text));

CREATE POLICY order_items_waiter_read_own ON public.order_items AS PERMISSIVE FOR SELECT TO authenticated USING (((( SELECT current_staff_role() AS current_staff_role) = 'waiter'::text) AND (EXISTS ( SELECT 1
   FROM orders o
  WHERE ((o.id = order_items.order_id) AND ((o.created_by = ( SELECT auth.uid() AS uid)) OR ((o.created_by IS NULL) AND (o.order_type = 'Dine In'::text))))))));

CREATE POLICY order_ready_marks_same_restaurant_select ON public.order_ready_marks AS PERMISSIVE FOR SELECT TO authenticated USING ((restaurant_id = ( SELECT current_restaurant_id() AS current_restaurant_id)));

CREATE POLICY orders_admin_manage ON public.orders AS PERMISSIVE FOR ALL TO authenticated USING ((( SELECT current_staff_role() AS current_staff_role) = 'admin'::text)) WITH CHECK ((( SELECT current_staff_role() AS current_staff_role) = 'admin'::text));

CREATE POLICY orders_cashier_payment_update ON public.orders AS PERMISSIVE FOR UPDATE TO authenticated USING ((( SELECT current_staff_role() AS current_staff_role) = 'cashier'::text)) WITH CHECK (((( SELECT current_staff_role() AS current_staff_role) = 'cashier'::text) AND (payment_status = ANY (ARRAY['Paid'::text, 'Unpaid'::text])) AND ((payment_method IS NULL) OR (payment_method = ANY (ARRAY['Cash'::text, 'Card'::text, 'Online'::text])))));

CREATE POLICY orders_cashier_read ON public.orders AS PERMISSIVE FOR SELECT TO authenticated USING ((( SELECT current_staff_role() AS current_staff_role) = 'cashier'::text));

CREATE POLICY orders_kitchen_update_status ON public.orders AS PERMISSIVE FOR UPDATE TO authenticated USING ((( SELECT current_staff_role() AS current_staff_role) = 'kitchen'::text)) WITH CHECK ((( SELECT current_staff_role() AS current_staff_role) = 'kitchen'::text));

CREATE POLICY orders_waiter_accept_qr ON public.orders AS PERMISSIVE FOR UPDATE TO authenticated USING (((( SELECT current_staff_role() AS current_staff_role) = 'waiter'::text) AND (created_by IS NULL) AND (order_type = 'Dine In'::text) AND (restaurant_table_id IS NOT NULL) AND (payment_status = 'Unpaid'::text) AND (status = 'Pending'::text))) WITH CHECK (((( SELECT current_staff_role() AS current_staff_role) = 'waiter'::text) AND (created_by IS NULL) AND (order_type = 'Dine In'::text) AND (restaurant_table_id IS NOT NULL) AND (payment_status = 'Unpaid'::text) AND (status = ANY (ARRAY['Preparing'::text, 'Cancelled'::text]))));

CREATE POLICY orders_waiter_read_own ON public.orders AS PERMISSIVE FOR SELECT TO authenticated USING (((( SELECT current_staff_role() AS current_staff_role) = 'waiter'::text) AND ((created_by = ( SELECT auth.uid() AS uid)) OR ((created_by IS NULL) AND (order_type = 'Dine In'::text)))));

CREATE POLICY platform_access_audit_super_admin_read ON public.platform_access_audit AS PERMISSIVE FOR SELECT TO authenticated USING (( SELECT current_staff_is_super_admin() AS current_staff_is_super_admin));

CREATE POLICY recipe_items_admin_manage ON public.recipe_items AS PERMISSIVE FOR ALL TO authenticated USING ((( SELECT current_staff_role() AS current_staff_role) = 'admin'::text)) WITH CHECK ((( SELECT current_staff_role() AS current_staff_role) = 'admin'::text));

CREATE POLICY recipe_items_kitchen_manage ON public.recipe_items AS PERMISSIVE FOR ALL TO authenticated USING ((( SELECT current_staff_role() AS current_staff_role) = 'kitchen'::text)) WITH CHECK ((( SELECT current_staff_role() AS current_staff_role) = 'kitchen'::text));

CREATE POLICY restaurant_admin_write ON public.supplier_inventory_items AS PERMISSIVE FOR ALL TO authenticated USING ((( SELECT current_staff_role() AS current_staff_role) = 'admin'::text)) WITH CHECK ((( SELECT current_staff_role() AS current_staff_role) = 'admin'::text));

CREATE POLICY restaurant_admin_write ON public.suppliers AS PERMISSIVE FOR ALL TO authenticated USING ((( SELECT current_staff_role() AS current_staff_role) = 'admin'::text)) WITH CHECK ((( SELECT current_staff_role() AS current_staff_role) = 'admin'::text));

CREATE POLICY restaurant_dashboard_themes_read_own ON public.restaurant_dashboard_themes AS PERMISSIVE FOR SELECT TO authenticated USING ((restaurant_id = ( SELECT current_restaurant_id() AS current_restaurant_id)));

CREATE POLICY restaurant_guest_themes_read_own ON public.restaurant_guest_themes AS PERMISSIVE FOR SELECT TO authenticated USING ((restaurant_id = ( SELECT current_restaurant_id() AS current_restaurant_id)));

CREATE POLICY restaurant_settings_admin_read ON public.restaurant_settings AS PERMISSIVE FOR SELECT TO authenticated USING ((( SELECT current_staff_role() AS current_staff_role) = 'admin'::text));

CREATE POLICY restaurant_settings_admin_update ON public.restaurant_settings AS PERMISSIVE FOR UPDATE TO authenticated USING ((( SELECT current_staff_role() AS current_staff_role) = 'admin'::text)) WITH CHECK ((( SELECT current_staff_role() AS current_staff_role) = 'admin'::text));

CREATE POLICY restaurant_staff_read ON public.inventory_cost_history AS PERMISSIVE FOR SELECT TO authenticated USING ((( SELECT current_staff_role() AS current_staff_role) = ANY (ARRAY['admin'::text, 'kitchen'::text])));

CREATE POLICY restaurant_staff_read ON public.purchase_number_counters AS PERMISSIVE FOR SELECT TO authenticated USING ((( SELECT current_staff_role() AS current_staff_role) = ANY (ARRAY['admin'::text, 'kitchen'::text])));

CREATE POLICY restaurant_staff_read ON public.purchase_order_items AS PERMISSIVE FOR SELECT TO authenticated USING ((( SELECT current_staff_role() AS current_staff_role) = ANY (ARRAY['admin'::text, 'kitchen'::text])));

CREATE POLICY restaurant_staff_read ON public.purchase_orders AS PERMISSIVE FOR SELECT TO authenticated USING ((( SELECT current_staff_role() AS current_staff_role) = ANY (ARRAY['admin'::text, 'kitchen'::text])));

CREATE POLICY restaurant_staff_read ON public.purchase_receipt_items AS PERMISSIVE FOR SELECT TO authenticated USING ((( SELECT current_staff_role() AS current_staff_role) = ANY (ARRAY['admin'::text, 'kitchen'::text])));

CREATE POLICY restaurant_staff_read ON public.purchase_receipt_reversal_items AS PERMISSIVE FOR SELECT TO authenticated USING ((( SELECT current_staff_role() AS current_staff_role) = ANY (ARRAY['admin'::text, 'kitchen'::text])));

CREATE POLICY restaurant_staff_read ON public.purchase_receipt_reversals AS PERMISSIVE FOR SELECT TO authenticated USING ((( SELECT current_staff_role() AS current_staff_role) = ANY (ARRAY['admin'::text, 'kitchen'::text])));

CREATE POLICY restaurant_staff_read ON public.purchase_receipts AS PERMISSIVE FOR SELECT TO authenticated USING ((( SELECT current_staff_role() AS current_staff_role) = ANY (ARRAY['admin'::text, 'kitchen'::text])));

CREATE POLICY restaurant_staff_read ON public.supplier_inventory_items AS PERMISSIVE FOR SELECT TO authenticated USING ((( SELECT current_staff_role() AS current_staff_role) = ANY (ARRAY['admin'::text, 'kitchen'::text])));

CREATE POLICY restaurant_staff_read ON public.supplier_payments AS PERMISSIVE FOR SELECT TO authenticated USING ((( SELECT current_staff_role() AS current_staff_role) = 'admin'::text));

CREATE POLICY restaurant_staff_read ON public.suppliers AS PERMISSIVE FOR SELECT TO authenticated USING ((( SELECT current_staff_role() AS current_staff_role) = ANY (ARRAY['admin'::text, 'kitchen'::text])));

CREATE POLICY restaurants_super_admin_read ON public.restaurants AS PERMISSIVE FOR SELECT TO authenticated USING (( SELECT current_staff_is_super_admin() AS current_staff_is_super_admin));

CREATE POLICY shift_templates_owner_admin ON public.shift_templates AS PERMISSIVE FOR ALL TO authenticated USING (((restaurant_id = ( SELECT current_restaurant_id() AS current_restaurant_id)) AND (( SELECT current_staff_role() AS current_staff_role) = 'admin'::text))) WITH CHECK (((restaurant_id = ( SELECT current_restaurant_id() AS current_restaurant_id)) AND (( SELECT current_staff_role() AS current_staff_role) = 'admin'::text)));

CREATE POLICY staff_activity_admin_read ON public.staff_activity AS PERMISSIVE FOR SELECT TO authenticated USING ((( SELECT current_staff_role() AS current_staff_role) = 'admin'::text));

CREATE POLICY staff_attendance_owner_admin ON public.staff_attendance AS PERMISSIVE FOR ALL TO authenticated USING (((restaurant_id = ( SELECT current_restaurant_id() AS current_restaurant_id)) AND (( SELECT current_staff_role() AS current_staff_role) = 'admin'::text))) WITH CHECK (((restaurant_id = ( SELECT current_restaurant_id() AS current_restaurant_id)) AND (( SELECT current_staff_role() AS current_staff_role) = 'admin'::text)));

CREATE POLICY staff_members_read_self_or_admin ON public.staff_members AS PERMISSIVE FOR SELECT TO authenticated USING (((user_id = ( SELECT auth.uid() AS uid)) OR ((( SELECT current_staff_role() AS current_staff_role) = 'admin'::text) AND (is_super_admin = false))));

CREATE POLICY staff_shifts_owner_admin ON public.staff_shifts AS PERMISSIVE FOR ALL TO authenticated USING (((restaurant_id = ( SELECT current_restaurant_id() AS current_restaurant_id)) AND (( SELECT current_staff_role() AS current_staff_role) = 'admin'::text))) WITH CHECK (((restaurant_id = ( SELECT current_restaurant_id() AS current_restaurant_id)) AND (( SELECT current_staff_role() AS current_staff_role) = 'admin'::text)));

CREATE POLICY tables_admin_manage ON public.restaurant_tables AS PERMISSIVE FOR ALL TO authenticated USING ((( SELECT current_staff_role() AS current_staff_role) = 'admin'::text)) WITH CHECK ((( SELECT current_staff_role() AS current_staff_role) = 'admin'::text));

CREATE POLICY tables_read_for_app_roles ON public.restaurant_tables AS PERMISSIVE FOR SELECT TO authenticated USING ((( SELECT current_staff_role() AS current_staff_role) = ANY (ARRAY['admin'::text, 'kitchen'::text, 'waiter'::text])));

CREATE POLICY tenant_boundary ON public.customers AS RESTRICTIVE FOR ALL TO authenticated USING ((restaurant_id = ( SELECT current_restaurant_id() AS current_restaurant_id))) WITH CHECK ((restaurant_id = ( SELECT current_restaurant_id() AS current_restaurant_id)));

CREATE POLICY tenant_boundary ON public.guest_requests AS RESTRICTIVE FOR ALL TO authenticated USING ((restaurant_id = ( SELECT current_restaurant_id() AS current_restaurant_id))) WITH CHECK ((restaurant_id = ( SELECT current_restaurant_id() AS current_restaurant_id)));

CREATE POLICY tenant_boundary ON public.inventory AS RESTRICTIVE FOR ALL TO authenticated USING ((restaurant_id = ( SELECT current_restaurant_id() AS current_restaurant_id))) WITH CHECK ((restaurant_id = ( SELECT current_restaurant_id() AS current_restaurant_id)));

CREATE POLICY tenant_boundary ON public.inventory_cost_history AS RESTRICTIVE FOR ALL TO authenticated USING ((restaurant_id = ( SELECT current_restaurant_id() AS current_restaurant_id))) WITH CHECK ((restaurant_id = ( SELECT current_restaurant_id() AS current_restaurant_id)));

CREATE POLICY tenant_boundary ON public.inventory_transactions AS RESTRICTIVE FOR ALL TO authenticated USING ((restaurant_id = ( SELECT current_restaurant_id() AS current_restaurant_id))) WITH CHECK ((restaurant_id = ( SELECT current_restaurant_id() AS current_restaurant_id)));

CREATE POLICY tenant_boundary ON public.menu_deal_items AS RESTRICTIVE FOR ALL TO authenticated USING ((restaurant_id = ( SELECT current_restaurant_id() AS current_restaurant_id))) WITH CHECK ((restaurant_id = ( SELECT current_restaurant_id() AS current_restaurant_id)));

CREATE POLICY tenant_boundary ON public.menu_deals AS RESTRICTIVE FOR ALL TO authenticated USING ((restaurant_id = ( SELECT current_restaurant_id() AS current_restaurant_id))) WITH CHECK ((restaurant_id = ( SELECT current_restaurant_id() AS current_restaurant_id)));

CREATE POLICY tenant_boundary ON public.menu_item_modifier_groups AS RESTRICTIVE FOR ALL TO authenticated USING ((restaurant_id = ( SELECT current_restaurant_id() AS current_restaurant_id))) WITH CHECK ((restaurant_id = ( SELECT current_restaurant_id() AS current_restaurant_id)));

CREATE POLICY tenant_boundary ON public.menu_item_modifier_options AS RESTRICTIVE FOR ALL TO authenticated USING ((restaurant_id = ( SELECT current_restaurant_id() AS current_restaurant_id))) WITH CHECK ((restaurant_id = ( SELECT current_restaurant_id() AS current_restaurant_id)));

CREATE POLICY tenant_boundary ON public.menu_items AS RESTRICTIVE FOR ALL TO authenticated USING ((restaurant_id = ( SELECT current_restaurant_id() AS current_restaurant_id))) WITH CHECK ((restaurant_id = ( SELECT current_restaurant_id() AS current_restaurant_id)));

CREATE POLICY tenant_boundary ON public.order_items AS RESTRICTIVE FOR ALL TO authenticated USING ((restaurant_id = ( SELECT current_restaurant_id() AS current_restaurant_id))) WITH CHECK ((restaurant_id = ( SELECT current_restaurant_id() AS current_restaurant_id)));

CREATE POLICY tenant_boundary ON public.order_number_counters AS RESTRICTIVE FOR ALL TO authenticated USING ((restaurant_id = ( SELECT current_restaurant_id() AS current_restaurant_id))) WITH CHECK ((restaurant_id = ( SELECT current_restaurant_id() AS current_restaurant_id)));

CREATE POLICY tenant_boundary ON public.orders AS RESTRICTIVE FOR ALL TO authenticated USING ((restaurant_id = ( SELECT current_restaurant_id() AS current_restaurant_id))) WITH CHECK ((restaurant_id = ( SELECT current_restaurant_id() AS current_restaurant_id)));

CREATE POLICY tenant_boundary ON public.purchase_number_counters AS RESTRICTIVE FOR ALL TO authenticated USING ((restaurant_id = ( SELECT current_restaurant_id() AS current_restaurant_id))) WITH CHECK ((restaurant_id = ( SELECT current_restaurant_id() AS current_restaurant_id)));

CREATE POLICY tenant_boundary ON public.purchase_order_items AS RESTRICTIVE FOR ALL TO authenticated USING ((restaurant_id = ( SELECT current_restaurant_id() AS current_restaurant_id))) WITH CHECK ((restaurant_id = ( SELECT current_restaurant_id() AS current_restaurant_id)));

CREATE POLICY tenant_boundary ON public.purchase_orders AS RESTRICTIVE FOR ALL TO authenticated USING ((restaurant_id = ( SELECT current_restaurant_id() AS current_restaurant_id))) WITH CHECK ((restaurant_id = ( SELECT current_restaurant_id() AS current_restaurant_id)));

CREATE POLICY tenant_boundary ON public.purchase_receipt_items AS RESTRICTIVE FOR ALL TO authenticated USING ((restaurant_id = ( SELECT current_restaurant_id() AS current_restaurant_id))) WITH CHECK ((restaurant_id = ( SELECT current_restaurant_id() AS current_restaurant_id)));

CREATE POLICY tenant_boundary ON public.purchase_receipt_reversal_items AS RESTRICTIVE FOR ALL TO authenticated USING ((restaurant_id = ( SELECT current_restaurant_id() AS current_restaurant_id))) WITH CHECK ((restaurant_id = ( SELECT current_restaurant_id() AS current_restaurant_id)));

CREATE POLICY tenant_boundary ON public.purchase_receipt_reversals AS RESTRICTIVE FOR ALL TO authenticated USING ((restaurant_id = ( SELECT current_restaurant_id() AS current_restaurant_id))) WITH CHECK ((restaurant_id = ( SELECT current_restaurant_id() AS current_restaurant_id)));

CREATE POLICY tenant_boundary ON public.purchase_receipts AS RESTRICTIVE FOR ALL TO authenticated USING ((restaurant_id = ( SELECT current_restaurant_id() AS current_restaurant_id))) WITH CHECK ((restaurant_id = ( SELECT current_restaurant_id() AS current_restaurant_id)));

CREATE POLICY tenant_boundary ON public.recipe_items AS RESTRICTIVE FOR ALL TO authenticated USING ((restaurant_id = ( SELECT current_restaurant_id() AS current_restaurant_id))) WITH CHECK ((restaurant_id = ( SELECT current_restaurant_id() AS current_restaurant_id)));

CREATE POLICY tenant_boundary ON public.restaurant_settings AS RESTRICTIVE FOR ALL TO authenticated USING ((restaurant_id = ( SELECT current_restaurant_id() AS current_restaurant_id))) WITH CHECK ((restaurant_id = ( SELECT current_restaurant_id() AS current_restaurant_id)));

CREATE POLICY tenant_boundary ON public.restaurant_tables AS RESTRICTIVE FOR ALL TO authenticated USING ((restaurant_id = ( SELECT current_restaurant_id() AS current_restaurant_id))) WITH CHECK ((restaurant_id = ( SELECT current_restaurant_id() AS current_restaurant_id)));

CREATE POLICY tenant_boundary ON public.staff_activity AS RESTRICTIVE FOR ALL TO authenticated USING ((restaurant_id = ( SELECT current_restaurant_id() AS current_restaurant_id))) WITH CHECK ((restaurant_id = ( SELECT current_restaurant_id() AS current_restaurant_id)));

CREATE POLICY tenant_boundary ON public.staff_members AS RESTRICTIVE FOR ALL TO authenticated USING (((restaurant_id = ( SELECT current_restaurant_id() AS current_restaurant_id)) OR ((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT current_staff_is_super_admin() AS current_staff_is_super_admin)))) WITH CHECK ((restaurant_id = ( SELECT current_restaurant_id() AS current_restaurant_id)));

CREATE POLICY tenant_boundary ON public.supplier_inventory_items AS RESTRICTIVE FOR ALL TO authenticated USING ((restaurant_id = ( SELECT current_restaurant_id() AS current_restaurant_id))) WITH CHECK ((restaurant_id = ( SELECT current_restaurant_id() AS current_restaurant_id)));

CREATE POLICY tenant_boundary ON public.supplier_payments AS RESTRICTIVE FOR ALL TO authenticated USING ((restaurant_id = ( SELECT current_restaurant_id() AS current_restaurant_id))) WITH CHECK ((restaurant_id = ( SELECT current_restaurant_id() AS current_restaurant_id)));

CREATE POLICY tenant_boundary ON public.suppliers AS RESTRICTIVE FOR ALL TO authenticated USING ((restaurant_id = ( SELECT current_restaurant_id() AS current_restaurant_id))) WITH CHECK ((restaurant_id = ( SELECT current_restaurant_id() AS current_restaurant_id)));

CREATE POLICY tenant_boundary ON public.table_sessions AS RESTRICTIVE FOR ALL TO authenticated USING ((restaurant_id = ( SELECT current_restaurant_id() AS current_restaurant_id))) WITH CHECK ((restaurant_id = ( SELECT current_restaurant_id() AS current_restaurant_id)));

CREATE POLICY wah_delete ON public.waiter_assignment_history AS PERMISSIVE FOR DELETE TO authenticated USING (((restaurant_id = current_restaurant_id()) AND (current_staff_role() = ANY (ARRAY['owner'::text, 'admin'::text]))));

CREATE POLICY wah_select ON public.waiter_assignment_history AS PERMISSIVE FOR SELECT TO authenticated USING (((restaurant_id = current_restaurant_id()) AND (current_staff_role() = ANY (ARRAY['owner'::text, 'admin'::text]))));

CREATE POLICY wta_insert ON public.waiter_table_assignments AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK (((restaurant_id = current_restaurant_id()) AND (current_staff_role() = ANY (ARRAY['owner'::text, 'admin'::text]))));

CREATE POLICY wta_select ON public.waiter_table_assignments AS PERMISSIVE FOR SELECT TO authenticated USING (((restaurant_id = current_restaurant_id()) AND ((current_staff_role() = ANY (ARRAY['owner'::text, 'admin'::text])) OR ((waiter_id = auth.uid()) AND (removed_at IS NULL)))));

CREATE POLICY wta_update ON public.waiter_table_assignments AS PERMISSIVE FOR UPDATE TO authenticated USING (((removed_at IS NULL) AND (restaurant_id = current_restaurant_id()) AND (current_staff_role() = ANY (ARRAY['owner'::text, 'admin'::text])))) WITH CHECK ((restaurant_id = current_restaurant_id()));

-- ===== grants =====
GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE ON public.restaurant_settings TO service_role;

GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE ON public.staff_members TO service_role;

GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON public.archived_orders TO service_role;

GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON public.customers TO authenticated;

GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON public.menu_deal_items TO authenticated;

GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON public.menu_deals TO authenticated;

GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON public.menu_items TO authenticated;

GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON public.order_archive_events TO service_role;

GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON public.order_archive_period_locks TO service_role;

GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON public.order_archive_runs TO service_role;

GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON public.order_items TO authenticated;

GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON public.orders TO authenticated;

GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON public.recipe_items TO authenticated;

GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON public.restaurant_tables TO authenticated;

GRANT DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON public.restaurants TO service_role;

GRANT DELETE, INSERT, SELECT, UPDATE ON public.inventory TO authenticated;

GRANT DELETE, INSERT, SELECT, UPDATE ON public.inventory_transactions TO authenticated;

GRANT DELETE, INSERT, SELECT, UPDATE ON public.restaurant_guest_design_drafts TO service_role;

GRANT DELETE, INSERT, SELECT, UPDATE ON public.shift_templates TO authenticated;

GRANT DELETE, INSERT, SELECT, UPDATE ON public.staff_attendance TO authenticated;

GRANT DELETE, INSERT, SELECT, UPDATE ON public.staff_shifts TO authenticated;

GRANT DELETE, INSERT, SELECT, UPDATE ON public.supplier_inventory_items TO authenticated;

GRANT DELETE, INSERT, SELECT, UPDATE ON public.suppliers TO authenticated;

GRANT DELETE, REFERENCES, SELECT, TRIGGER, TRUNCATE ON public.waiter_assignment_history TO authenticated;

GRANT INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE ON public.table_session_visitors TO service_role;

GRANT INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON public.table_sessions TO service_role;

GRANT INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON public.waiter_table_assignments TO authenticated;

GRANT INSERT, SELECT ON public.menu_categories TO authenticated;

GRANT INSERT, SELECT ON public.offline_bill_sync TO authenticated;

GRANT INSERT, SELECT, UPDATE ON public.restaurant_dashboard_themes TO service_role;

GRANT INSERT, SELECT, UPDATE ON public.restaurant_guest_themes TO service_role;

GRANT REFERENCES, SELECT, TRIGGER, TRUNCATE ON public.menu_deal_items TO service_role;

GRANT REFERENCES, SELECT, TRIGGER, TRUNCATE ON public.menu_deals TO service_role;

GRANT REFERENCES, SELECT, TRIGGER, TRUNCATE ON public.menu_item_modifier_groups TO authenticated;

GRANT REFERENCES, SELECT, TRIGGER, TRUNCATE ON public.menu_item_modifier_groups TO service_role;

GRANT REFERENCES, SELECT, TRIGGER, TRUNCATE ON public.menu_item_modifier_options TO authenticated;

GRANT REFERENCES, SELECT, TRIGGER, TRUNCATE ON public.menu_item_modifier_options TO service_role;

GRANT REFERENCES, SELECT, TRIGGER, TRUNCATE ON public.menu_items TO service_role;

GRANT REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE ON public.guest_requests TO authenticated;

GRANT REFERENCES, TRIGGER, TRUNCATE ON public.customers TO anon;

GRANT REFERENCES, TRIGGER, TRUNCATE ON public.customers TO service_role;

GRANT REFERENCES, TRIGGER, TRUNCATE ON public.guest_requests TO anon;

GRANT REFERENCES, TRIGGER, TRUNCATE ON public.guest_requests TO service_role;

GRANT REFERENCES, TRIGGER, TRUNCATE ON public.inventory TO service_role;

GRANT REFERENCES, TRIGGER, TRUNCATE ON public.inventory_cost_history TO service_role;

GRANT REFERENCES, TRIGGER, TRUNCATE ON public.inventory_transactions TO service_role;

GRANT REFERENCES, TRIGGER, TRUNCATE ON public.menu_categories TO service_role;

GRANT REFERENCES, TRIGGER, TRUNCATE ON public.menu_deal_items TO anon;

GRANT REFERENCES, TRIGGER, TRUNCATE ON public.menu_deals TO anon;

GRANT REFERENCES, TRIGGER, TRUNCATE ON public.menu_item_modifier_groups TO anon;

GRANT REFERENCES, TRIGGER, TRUNCATE ON public.menu_item_modifier_options TO anon;

GRANT REFERENCES, TRIGGER, TRUNCATE ON public.menu_items TO anon;

GRANT REFERENCES, TRIGGER, TRUNCATE ON public.offline_bill_sync TO service_role;

GRANT REFERENCES, TRIGGER, TRUNCATE ON public.order_items TO anon;

GRANT REFERENCES, TRIGGER, TRUNCATE ON public.order_items TO service_role;

GRANT REFERENCES, TRIGGER, TRUNCATE ON public.order_number_counters TO service_role;

GRANT REFERENCES, TRIGGER, TRUNCATE ON public.order_ready_marks TO service_role;

GRANT REFERENCES, TRIGGER, TRUNCATE ON public.orders TO anon;

GRANT REFERENCES, TRIGGER, TRUNCATE ON public.orders TO service_role;

GRANT REFERENCES, TRIGGER, TRUNCATE ON public.platform_access_audit TO service_role;

GRANT REFERENCES, TRIGGER, TRUNCATE ON public.platform_workspace_sessions TO service_role;

GRANT REFERENCES, TRIGGER, TRUNCATE ON public.purchase_number_counters TO service_role;

GRANT REFERENCES, TRIGGER, TRUNCATE ON public.purchase_order_items TO service_role;

GRANT REFERENCES, TRIGGER, TRUNCATE ON public.purchase_orders TO service_role;

GRANT REFERENCES, TRIGGER, TRUNCATE ON public.purchase_receipt_items TO service_role;

GRANT REFERENCES, TRIGGER, TRUNCATE ON public.purchase_receipt_reversal_items TO service_role;

GRANT REFERENCES, TRIGGER, TRUNCATE ON public.purchase_receipt_reversals TO service_role;

GRANT REFERENCES, TRIGGER, TRUNCATE ON public.purchase_receipts TO service_role;

GRANT REFERENCES, TRIGGER, TRUNCATE ON public.recipe_items TO anon;

GRANT REFERENCES, TRIGGER, TRUNCATE ON public.recipe_items TO service_role;

GRANT REFERENCES, TRIGGER, TRUNCATE ON public.restaurant_tables TO anon;

GRANT REFERENCES, TRIGGER, TRUNCATE ON public.restaurant_tables TO service_role;

GRANT REFERENCES, TRIGGER, TRUNCATE ON public.staff_activity TO service_role;

GRANT REFERENCES, TRIGGER, TRUNCATE ON public.supplier_inventory_items TO service_role;

GRANT REFERENCES, TRIGGER, TRUNCATE ON public.supplier_payments TO service_role;

GRANT REFERENCES, TRIGGER, TRUNCATE ON public.suppliers TO service_role;

GRANT REFERENCES, TRIGGER, TRUNCATE ON public.waiter_assignment_history TO service_role;

GRANT REFERENCES, TRIGGER, TRUNCATE ON public.waiter_table_assignments TO service_role;

GRANT SELECT ON public.inventory_cost_history TO authenticated;

GRANT SELECT ON public.order_ready_marks TO authenticated;

GRANT SELECT ON public.platform_access_audit TO authenticated;

GRANT SELECT ON public.purchase_number_counters TO authenticated;

GRANT SELECT ON public.purchase_order_items TO authenticated;

GRANT SELECT ON public.purchase_orders TO authenticated;

GRANT SELECT ON public.purchase_receipt_items TO authenticated;

GRANT SELECT ON public.purchase_receipt_reversal_items TO authenticated;

GRANT SELECT ON public.purchase_receipt_reversals TO authenticated;

GRANT SELECT ON public.purchase_receipts TO authenticated;

GRANT SELECT ON public.restaurant_dashboard_themes TO authenticated;

GRANT SELECT ON public.restaurant_guest_themes TO authenticated;

GRANT SELECT ON public.restaurants TO authenticated;

GRANT SELECT ON public.staff_activity TO authenticated;

GRANT SELECT ON public.staff_members TO authenticated;

GRANT SELECT ON public.supplier_payments TO authenticated;

GRANT SELECT, UPDATE ON public.restaurant_settings TO authenticated;

