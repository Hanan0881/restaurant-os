-- Phase 1 tenant isolation verification for Supabase SQL Editor.
-- Run ONLY on restaurant-os-staging: aqnkooaumbmrvrstdvey.
-- Uses the existing legacy-restaurant and another active restaurant with an owner.
-- Test writes are inside this transaction and are rolled back at the end.

BEGIN;

DO $setup$
DECLARE
  v_tenant_a uuid;
  v_owner_a uuid;
  v_tenant_b uuid;
  v_owner_b uuid;
  v_owner_b_email text;
  v_super_admin uuid;
  v_menu_a bigint;
  v_menu_b bigint;
  v_qr_a uuid;
  v_qr_b uuid;
BEGIN
  SELECT restaurant.id INTO v_tenant_a
  FROM public.restaurants AS restaurant
  WHERE restaurant.slug = 'legacy-restaurant' AND restaurant.is_active;
  IF v_tenant_a IS NULL THEN RAISE EXCEPTION 'FAIL: active legacy-restaurant was not found.'; END IF;

  SELECT staff.user_id INTO v_owner_a
  FROM public.staff_members AS staff
  WHERE staff.restaurant_id = v_tenant_a
    AND (staff.role = 'owner' OR (staff.role = 'admin' AND staff.can_manage_admins))
  ORDER BY (staff.role = 'owner') DESC, staff.can_manage_admins DESC
  LIMIT 1;
  IF v_owner_a IS NULL THEN RAISE EXCEPTION 'FAIL: no owner or First Administrator login is assigned to the legacy restaurant.'; END IF;

  SELECT restaurant.id, staff.user_id, staff.email
    INTO v_tenant_b, v_owner_b, v_owner_b_email
  FROM public.restaurants AS restaurant
  JOIN public.staff_members AS staff ON staff.restaurant_id = restaurant.id AND staff.role = 'owner'
  WHERE restaurant.is_active AND restaurant.id <> v_tenant_a
    AND EXISTS (SELECT 1 FROM public.menu_items AS item WHERE item.restaurant_id = restaurant.id AND item.is_available)
    AND EXISTS (SELECT 1 FROM public.restaurant_tables AS tbl WHERE tbl.restaurant_id = restaurant.id AND tbl.qr_token IS NOT NULL)
    AND EXISTS (SELECT 1 FROM public.orders AS order_row WHERE order_row.restaurant_id = restaurant.id)
  ORDER BY restaurant.created_at DESC
  LIMIT 1;
  IF v_tenant_b IS NULL THEN
    RAISE EXCEPTION 'FAIL: second active restaurant needs an owner, an available menu item, a table with QR, and an order.';
  END IF;

  SELECT staff.user_id INTO v_super_admin
  FROM public.staff_members AS staff
  WHERE staff.is_super_admin AND staff.role = 'admin'
  LIMIT 1;
  IF v_super_admin IS NULL THEN RAISE EXCEPTION 'FAIL: the platform Super Admin account was not found.'; END IF;

  SELECT item.id INTO v_menu_a FROM public.menu_items AS item
  WHERE item.restaurant_id = v_tenant_a AND item.is_available LIMIT 1;
  SELECT item.id INTO v_menu_b FROM public.menu_items AS item
  WHERE item.restaurant_id = v_tenant_b AND item.is_available LIMIT 1;
  SELECT tbl.qr_token INTO v_qr_a FROM public.restaurant_tables AS tbl
  WHERE tbl.restaurant_id = v_tenant_a AND tbl.qr_token IS NOT NULL LIMIT 1;
  SELECT tbl.qr_token INTO v_qr_b FROM public.restaurant_tables AS tbl
  WHERE tbl.restaurant_id = v_tenant_b AND tbl.qr_token IS NOT NULL LIMIT 1;

  PERFORM set_config('test.tenant_a_id', v_tenant_a::text, true);
  PERFORM set_config('test.tenant_a_user', v_owner_a::text, true);
  PERFORM set_config('test.tenant_b_id', v_tenant_b::text, true);
  PERFORM set_config('test.tenant_b_user', v_owner_b::text, true);
  PERFORM set_config('test.tenant_b_email', v_owner_b_email, true);
  PERFORM set_config('test.super_admin_user', v_super_admin::text, true);
  PERFORM set_config('test.super_admin_session', gen_random_uuid()::text, true);
  PERFORM set_config('test.menu_a', v_menu_a::text, true);
  PERFORM set_config('test.menu_b', v_menu_b::text, true);
  PERFORM set_config('test.qr_a', v_qr_a::text, true);
  PERFORM set_config('test.qr_b', v_qr_b::text, true);
END;
$setup$;

-- Tenant A owner: test cross-tenant row reads, updates, deletes, modified IDs,
-- duplicate-login assignment, and restaurant-specific public QR menu output.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.role', 'authenticated', true);
SELECT set_config('request.jwt.claim.sub', current_setting('test.tenant_a_user'), true);
SELECT set_config('request.jwt.claims', jsonb_build_object(
  'role', 'authenticated', 'sub', current_setting('test.tenant_a_user')
)::text, true);

DO $tenant_a$
DECLARE
  v_other uuid := current_setting('test.tenant_b_id')::uuid;
  v_self uuid := current_setting('test.tenant_a_id')::uuid;
  v_seen bigint;
  v_changed bigint;
  v_table text;
  v_menu_a jsonb;
  v_menu_b jsonb;
BEGIN
  IF public.current_restaurant_id() IS DISTINCT FROM v_self THEN
    RAISE EXCEPTION 'FAIL: legacy owner resolved to the wrong restaurant.';
  END IF;

  FOREACH v_table IN ARRAY ARRAY[
    'customers', 'inventory', 'inventory_transactions', 'menu_items',
    'order_items', 'orders', 'recipe_items', 'restaurant_tables',
    'restaurant_settings', 'guest_requests', 'staff_activity',
    'table_sessions', 'menu_deals', 'menu_deal_items',
    'menu_item_modifier_groups', 'menu_item_modifier_options',
    'order_number_counters', 'staff_members'
  ] LOOP
    IF has_table_privilege(current_user, format('public.%I', v_table), 'SELECT') THEN
      EXECUTE format('SELECT count(*) FROM public.%I WHERE restaurant_id = $1', v_table)
        INTO v_seen USING v_other;
      IF v_seen <> 0 THEN RAISE EXCEPTION 'FAIL: legacy owner read % rows from the other restaurant in %.', v_seen, v_table; END IF;
    END IF;

    IF has_table_privilege(current_user, format('public.%I', v_table), 'UPDATE') THEN
      BEGIN
        EXECUTE format('UPDATE public.%I SET restaurant_id = $1 WHERE restaurant_id = $2', v_table)
          USING v_self, v_other;
        GET DIAGNOSTICS v_changed = ROW_COUNT;
        IF v_changed <> 0 THEN RAISE EXCEPTION 'FAIL: legacy owner changed % rows in the other restaurant table %.', v_changed, v_table; END IF;
      EXCEPTION WHEN OTHERS THEN
        IF SQLERRM NOT ILIKE '%Cross-restaurant%' AND SQLERRM NOT ILIKE '%belongs to another restaurant%' THEN RAISE; END IF;
      END;
    END IF;

    IF has_table_privilege(current_user, format('public.%I', v_table), 'DELETE') THEN
      BEGIN
        EXECUTE format('DELETE FROM public.%I WHERE restaurant_id = $1', v_table) USING v_other;
        GET DIAGNOSTICS v_changed = ROW_COUNT;
        IF v_changed <> 0 THEN RAISE EXCEPTION 'FAIL: legacy owner deleted % rows from the other restaurant table %.', v_changed, v_table; END IF;
      EXCEPTION WHEN OTHERS THEN
        IF SQLERRM NOT ILIKE '%Cross-restaurant%' AND SQLERRM NOT ILIKE '%belongs to another restaurant%' THEN RAISE; END IF;
      END;
    END IF;
  END LOOP;

  IF EXISTS (SELECT 1 FROM public.menu_items WHERE id = current_setting('test.menu_b')::bigint) THEN
    RAISE EXCEPTION 'FAIL: legacy owner read the other restaurant menu item by changing its ID.';
  END IF;
  UPDATE public.menu_items SET name = name WHERE id = current_setting('test.menu_b')::bigint;
  GET DIAGNOSTICS v_changed = ROW_COUNT;
  IF v_changed <> 0 THEN RAISE EXCEPTION 'FAIL: legacy owner changed the other restaurant menu item by ID.'; END IF;

  IF (SELECT count(*) FROM public.restaurants) <> 0 THEN
    RAISE EXCEPTION 'FAIL: ordinary restaurant staff can read the platform restaurant registry.';
  END IF;
  IF has_table_privilege(current_user, 'public.restaurants', 'INSERT')
     OR has_table_privilege(current_user, 'public.restaurants', 'UPDATE')
     OR has_table_privilege(current_user, 'public.restaurants', 'DELETE') THEN
    RAISE EXCEPTION 'FAIL: ordinary restaurant staff have platform restaurant-management privileges.';
  END IF;
  IF has_function_privilege(current_user, 'public.deduct_inventory_for_order(bigint,boolean)', 'EXECUTE') THEN
    RAISE EXCEPTION 'FAIL: staff can directly execute the unscoped inventory worker.';
  END IF;
  IF NOT has_function_privilege(current_user, 'public.deduct_inventory_for_ready_order(bigint,boolean)', 'EXECUTE') THEN
    RAISE EXCEPTION 'FAIL: tenant-checked inventory RPC is not executable by staff.';
  END IF;

  BEGIN
    PERFORM public.assign_staff_role(current_setting('test.tenant_b_email'), 'waiter', NULL, false);
    RAISE EXCEPTION 'FAIL: a login assigned to the second restaurant could also be assigned to the legacy restaurant.';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE 'This login is already assigned to another restaurant.%' THEN RAISE; END IF;
  END;

  v_menu_a := public.guest_menu_for_qr(current_setting('test.qr_a')::uuid);
  v_menu_b := public.guest_menu_for_qr(current_setting('test.qr_b')::uuid);
  IF NOT (v_menu_a->'items' @> jsonb_build_array(jsonb_build_object('id', current_setting('test.menu_a')::bigint))) THEN RAISE EXCEPTION 'FAIL: legacy QR did not return its own menu item.'; END IF;
  IF v_menu_a->'items' @> jsonb_build_array(jsonb_build_object('id', current_setting('test.menu_b')::bigint)) THEN RAISE EXCEPTION 'FAIL: legacy QR returned the other restaurant menu item.'; END IF;
  IF NOT (v_menu_b->'items' @> jsonb_build_array(jsonb_build_object('id', current_setting('test.menu_b')::bigint))) THEN RAISE EXCEPTION 'FAIL: second restaurant QR did not return its own menu item.'; END IF;
  IF v_menu_b->'items' @> jsonb_build_array(jsonb_build_object('id', current_setting('test.menu_a')::bigint)) THEN RAISE EXCEPTION 'FAIL: second restaurant QR returned the legacy menu item.'; END IF;
END;
$tenant_a$;

-- Tenant B owner: repeat bidirectional row checks in the opposite direction.
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.role', 'authenticated', true);
SELECT set_config('request.jwt.claim.sub', current_setting('test.tenant_b_user'), true);
SELECT set_config('request.jwt.claims', jsonb_build_object(
  'role', 'authenticated', 'sub', current_setting('test.tenant_b_user')
)::text, true);

DO $tenant_b$
DECLARE
  v_other uuid := current_setting('test.tenant_a_id')::uuid;
  v_self uuid := current_setting('test.tenant_b_id')::uuid;
  v_seen bigint;
  v_changed bigint;
  v_table text;
BEGIN
  IF public.current_restaurant_id() IS DISTINCT FROM v_self THEN
    RAISE EXCEPTION 'FAIL: second owner resolved to the wrong restaurant.';
  END IF;
  FOREACH v_table IN ARRAY ARRAY[
    'customers', 'inventory', 'inventory_transactions', 'menu_items',
    'order_items', 'orders', 'recipe_items', 'restaurant_tables',
    'restaurant_settings', 'guest_requests', 'staff_activity',
    'table_sessions', 'menu_deals', 'menu_deal_items',
    'menu_item_modifier_groups', 'menu_item_modifier_options',
    'order_number_counters', 'staff_members'
  ] LOOP
    IF has_table_privilege(current_user, format('public.%I', v_table), 'SELECT') THEN
      EXECUTE format('SELECT count(*) FROM public.%I WHERE restaurant_id = $1', v_table)
        INTO v_seen USING v_other;
      IF v_seen <> 0 THEN RAISE EXCEPTION 'FAIL: second owner read % rows from the legacy restaurant in %.', v_seen, v_table; END IF;
    END IF;
    IF has_table_privilege(current_user, format('public.%I', v_table), 'UPDATE') THEN
      BEGIN
        EXECUTE format('UPDATE public.%I SET restaurant_id = $1 WHERE restaurant_id = $2', v_table)
          USING v_self, v_other;
        GET DIAGNOSTICS v_changed = ROW_COUNT;
        IF v_changed <> 0 THEN RAISE EXCEPTION 'FAIL: second owner changed % rows in legacy table %.', v_changed, v_table; END IF;
      EXCEPTION WHEN OTHERS THEN
        IF SQLERRM NOT ILIKE '%Cross-restaurant%' AND SQLERRM NOT ILIKE '%belongs to another restaurant%' THEN RAISE; END IF;
      END;
    END IF;
    IF has_table_privilege(current_user, format('public.%I', v_table), 'DELETE') THEN
      BEGIN
        EXECUTE format('DELETE FROM public.%I WHERE restaurant_id = $1', v_table) USING v_other;
        GET DIAGNOSTICS v_changed = ROW_COUNT;
        IF v_changed <> 0 THEN RAISE EXCEPTION 'FAIL: second owner deleted % rows from legacy table %.', v_changed, v_table; END IF;
      EXCEPTION WHEN OTHERS THEN
        IF SQLERRM NOT ILIKE '%Cross-restaurant%' AND SQLERRM NOT ILIKE '%belongs to another restaurant%' THEN RAISE; END IF;
      END;
    END IF;
  END LOOP;

  IF EXISTS (SELECT 1 FROM public.menu_items WHERE id = current_setting('test.menu_a')::bigint) THEN
    RAISE EXCEPTION 'FAIL: second owner read the legacy menu item by changing its ID.';
  END IF;
  UPDATE public.menu_items SET name = name WHERE id = current_setting('test.menu_a')::bigint;
  GET DIAGNOSTICS v_changed = ROW_COUNT;
  IF v_changed <> 0 THEN RAISE EXCEPTION 'FAIL: second owner changed the legacy menu item by ID.'; END IF;
END;
$tenant_b$;

-- Platform Super Admin: registry visibility is separate from tenant access;
-- each selected workspace must still be isolated and access is audited.
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.role', 'authenticated', true);
SELECT set_config('request.jwt.claim.sub', current_setting('test.super_admin_user'), true);
SELECT set_config('request.jwt.claims', jsonb_build_object(
  'role', 'authenticated',
  'sub', current_setting('test.super_admin_user'),
  'session_id', current_setting('test.super_admin_session')
)::text, true);

DO $platform$
DECLARE
  v_a uuid := current_setting('test.tenant_a_id')::uuid;
  v_b uuid := current_setting('test.tenant_b_id')::uuid;
  v_selected uuid;
  v_current uuid;
  v_seen bigint;
  v_changed bigint;
BEGIN
  IF NOT public.current_staff_is_super_admin() THEN RAISE EXCEPTION 'FAIL: platform administrator did not resolve as Super Admin.'; END IF;
  IF public.current_restaurant_id() IS NOT NULL THEN RAISE EXCEPTION 'FAIL: Super Admin has tenant access without selecting a workspace.'; END IF;
  IF (SELECT count(*) FROM public.restaurants) < 2 THEN RAISE EXCEPTION 'FAIL: Super Admin cannot see both restaurants.'; END IF;

  v_selected := public.platform_switch_workspace(v_a);
  IF v_selected IS DISTINCT FROM v_a THEN RAISE EXCEPTION 'FAIL: Super Admin workspace RPC returned the wrong legacy restaurant.'; END IF;
  v_current := public.current_restaurant_id();
  IF v_current IS DISTINCT FROM v_a THEN RAISE EXCEPTION 'FAIL: current_restaurant_id did not resolve the selected legacy workspace.'; END IF;
  SELECT count(*) INTO v_seen FROM public.menu_items WHERE restaurant_id = v_a;
  IF v_seen = 0 THEN RAISE EXCEPTION 'FAIL: Super Admin legacy workspace menu is empty.'; END IF;
  UPDATE public.menu_items SET name = name WHERE restaurant_id = v_b;
  GET DIAGNOSTICS v_changed = ROW_COUNT;
  IF v_changed <> 0 THEN RAISE EXCEPTION 'FAIL: Super Admin legacy workspace changed the second restaurant menu.'; END IF;

  v_selected := public.platform_switch_workspace(v_b);
  IF v_selected IS DISTINCT FROM v_b THEN RAISE EXCEPTION 'FAIL: Super Admin workspace RPC returned the wrong second restaurant.'; END IF;
  v_current := public.current_restaurant_id();
  IF v_current IS DISTINCT FROM v_b THEN RAISE EXCEPTION 'FAIL: current_restaurant_id did not resolve the selected second workspace.'; END IF;
  SELECT count(*) INTO v_seen FROM public.menu_items WHERE restaurant_id = v_b;
  IF v_seen = 0 THEN RAISE EXCEPTION 'FAIL: Super Admin second workspace menu is empty.'; END IF;
  UPDATE public.menu_items SET name = name WHERE restaurant_id = v_a;
  GET DIAGNOSTICS v_changed = ROW_COUNT;
  IF v_changed <> 0 THEN RAISE EXCEPTION 'FAIL: Super Admin second workspace changed the legacy restaurant menu.'; END IF;

  PERFORM public.platform_clear_workspace();
  IF public.current_restaurant_id() IS NOT NULL THEN RAISE EXCEPTION 'FAIL: closing workspace did not clear tenant context.'; END IF;
  IF (SELECT count(*) FROM public.platform_access_audit
      WHERE actor_user_id = current_setting('test.super_admin_user')::uuid AND action = 'workspace.opened') < 2 THEN
    RAISE EXCEPTION 'FAIL: workspace opens were not recorded in the audit log.';
  END IF;
END;
$platform$;

ROLLBACK;
SELECT 'PASS: both owners are isolated in both directions; ID-based access, QR menu separation, platform workspace scoping and audit checks passed. All test writes were rolled back.' AS result;
