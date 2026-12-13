-- Run only against a disposable/staging Supabase project after the migration.
-- Connect as the database owner (usually postgres). Everything rolls back.
\set ON_ERROR_STOP on
BEGIN;

-- The data snapshots are collected before switching to the authenticated role,
-- so the checks below can prove a second tenant actually has data to protect.
SELECT r.id AS tenant_a_id
FROM public.restaurants r
WHERE r.slug = 'legacy-restaurant' AND r.is_active
\gset

SELECT sm.user_id AS tenant_a_owner
FROM public.staff_members sm
WHERE sm.restaurant_id = :'tenant_a_id'::uuid AND sm.role = 'owner'
LIMIT 1
\gset

SELECT r.id AS tenant_b_id, sm.user_id AS tenant_b_owner, sm.email AS tenant_b_email
FROM public.restaurants r
JOIN public.staff_members sm ON sm.restaurant_id = r.id AND sm.role = 'owner'
WHERE r.is_active AND r.id <> :'tenant_a_id'::uuid
LIMIT 1
\gset

SELECT sm.user_id AS super_admin_user
FROM public.staff_members sm
WHERE sm.is_super_admin AND sm.role = 'admin'
LIMIT 1
\gset

\if :{?tenant_a_owner}
\else
  \echo 'FAIL: assign a Restaurant Owner login to the legacy restaurant before running this test.'
  ROLLBACK;
  \quit 3
\endif
\if :{?tenant_b_id}
\else
  \echo 'FAIL: create a second active restaurant and assign its Restaurant Owner before running this test.'
  ROLLBACK;
  \quit 3
\endif
\if :{?super_admin_user}
\else
  \echo 'FAIL: the verified initial Super Admin was not found.'
  ROLLBACK;
  \quit 3
\endif

SELECT count(*) FILTER (WHERE is_available) > 0 AS tenant_a_has_menu FROM public.menu_items WHERE restaurant_id = :'tenant_a_id'::uuid \gset
SELECT count(*) FILTER (WHERE is_available) > 0 AS tenant_b_has_menu FROM public.menu_items WHERE restaurant_id = :'tenant_b_id'::uuid \gset
SELECT count(*) > 0 AS tenant_a_has_table FROM public.restaurant_tables WHERE restaurant_id = :'tenant_a_id'::uuid \gset
SELECT count(*) > 0 AS tenant_b_has_table FROM public.restaurant_tables WHERE restaurant_id = :'tenant_b_id'::uuid \gset
SELECT count(*) > 0 AS tenant_a_has_order FROM public.orders WHERE restaurant_id = :'tenant_a_id'::uuid \gset
SELECT count(*) > 0 AS tenant_b_has_order FROM public.orders WHERE restaurant_id = :'tenant_b_id'::uuid \gset
SELECT count(qr_token) > 0 AS tenant_a_has_qr FROM public.restaurant_tables WHERE restaurant_id = :'tenant_a_id'::uuid \gset
SELECT count(qr_token) > 0 AS tenant_b_has_qr FROM public.restaurant_tables WHERE restaurant_id = :'tenant_b_id'::uuid \gset

\if :tenant_a_has_menu
\else
  \echo 'FAIL: add at least one menu item to the legacy restaurant.'
  ROLLBACK;
  \quit 3
\endif
\if :tenant_b_has_menu
\else
  \echo 'FAIL: add at least one menu item to the second restaurant.'
  ROLLBACK;
  \quit 3
\endif
\if :tenant_a_has_table
\else
  \echo 'FAIL: add at least one table to the legacy restaurant.'
  ROLLBACK;
  \quit 3
\endif
\if :tenant_b_has_table
\else
  \echo 'FAIL: add at least one table to the second restaurant.'
  ROLLBACK;
  \quit 3
\endif
\if :tenant_a_has_order
\else
  \echo 'FAIL: place one test order in the legacy restaurant.'
  ROLLBACK;
  \quit 3
\endif
\if :tenant_b_has_order
\else
  \echo 'FAIL: place one test order in the second restaurant.'
  ROLLBACK;
  \quit 3
\endif
\if :tenant_a_has_qr
\else
  \echo 'FAIL: make sure the legacy restaurant has a table with a QR token.'
  ROLLBACK;
  \quit 3
\endif
\if :tenant_b_has_qr
\else
  \echo 'FAIL: make sure the second restaurant has a table with a QR token.'
  ROLLBACK;
  \quit 3
\endif

SELECT set_config('test.tenant_a_id', :'tenant_a_id', true);
SELECT set_config('test.tenant_b_id', :'tenant_b_id', true);
SELECT set_config('test.tenant_a_user', :'tenant_a_owner', true);
SELECT set_config('test.tenant_b_user', :'tenant_b_owner', true);
SELECT set_config('test.tenant_b_email', :'tenant_b_email', true);
SELECT set_config('test.super_admin_user', :'super_admin_user', true);
SELECT set_config('test.super_admin_session', gen_random_uuid()::text, true);
SELECT set_config('test.qr_a', (SELECT qr_token::text FROM public.restaurant_tables WHERE restaurant_id = :'tenant_a_id'::uuid LIMIT 1), true);
SELECT set_config('test.qr_b', (SELECT qr_token::text FROM public.restaurant_tables WHERE restaurant_id = :'tenant_b_id'::uuid LIMIT 1), true);
SELECT set_config('test.menu_a', (SELECT id::text FROM public.menu_items WHERE restaurant_id = :'tenant_a_id'::uuid AND is_available LIMIT 1), true);
SELECT set_config('test.menu_b', (SELECT id::text FROM public.menu_items WHERE restaurant_id = :'tenant_b_id'::uuid AND is_available LIMIT 1), true);

-- Store visible tenant row counts before applying the authenticated role.
CREATE TEMP TABLE tenant_test_counts (tenant_id uuid, table_name text, row_count bigint) ON COMMIT DROP;
DO $$
DECLARE v_table text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY[
    'customers', 'inventory', 'inventory_transactions', 'menu_items',
    'order_items', 'orders', 'recipe_items', 'restaurant_tables',
    'restaurant_settings', 'guest_requests', 'staff_activity',
    'table_sessions', 'menu_deals', 'menu_deal_items',
    'menu_item_modifier_groups', 'menu_item_modifier_options',
    'order_number_counters', 'staff_members'
  ] LOOP
    EXECUTE format('INSERT INTO tenant_test_counts SELECT restaurant_id, %L, count(*) FROM public.%I GROUP BY restaurant_id', v_table, v_table);
  END LOOP;
END;
$$;

-- Tenant A owner: only A's data is readable/updatable. Tenant B's QR returns
-- only B's public menu; the QR is intentionally a public credential by design.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.role', 'authenticated', true);
SELECT set_config('request.jwt.claim.sub', current_setting('test.tenant_a_user'), true);
SELECT set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub', current_setting('test.tenant_a_user'))::text, true);
DO $$
DECLARE v_other uuid := current_setting('test.tenant_b_id')::uuid; v_expected bigint; v_seen bigint; v_changed bigint; v_table text;
  v_menu_a jsonb; v_menu_b jsonb;
BEGIN
  IF public.current_restaurant_id() IS DISTINCT FROM current_setting('test.tenant_a_id')::uuid THEN RAISE EXCEPTION 'Tenant A owner resolved to the wrong restaurant.'; END IF;
  FOR v_table IN SELECT DISTINCT table_name FROM tenant_test_counts LOOP
    IF NOT has_table_privilege(current_user, format('public.%I', v_table), 'SELECT') THEN CONTINUE; END IF;
    SELECT COALESCE(row_count, 0) INTO v_expected FROM tenant_test_counts WHERE tenant_id = v_other AND table_name = v_table;
    v_expected := COALESCE(v_expected, 0);
    EXECUTE format('SELECT count(*) FROM public.%I WHERE restaurant_id = $1', v_table) INTO v_seen USING v_other;
    IF v_seen <> 0 THEN RAISE EXCEPTION 'Tenant A can read % rows from tenant B table %.', v_seen, v_table; END IF;
    IF v_expected > 0 AND has_table_privilege(current_user, format('public.%I', v_table), 'UPDATE') THEN
      EXECUTE format('UPDATE public.%I SET restaurant_id = $1 WHERE restaurant_id = $2', v_table)
        USING current_setting('test.tenant_a_id')::uuid, v_other;
      GET DIAGNOSTICS v_changed = ROW_COUNT;
      IF v_changed <> 0 THEN RAISE EXCEPTION 'Tenant A modified % rows in tenant B table %.', v_changed, v_table; END IF;
    END IF;
  END LOOP;
  IF (SELECT count(*) FROM public.restaurant_settings) <> 1 THEN RAISE EXCEPTION 'Tenant A should see exactly its own settings.'; END IF;
  IF EXISTS (SELECT 1 FROM public.menu_items WHERE id = current_setting('test.menu_b')::bigint) THEN
    RAISE EXCEPTION 'Tenant A can read tenant B menu data by changing the menu item ID.';
  END IF;
  UPDATE public.menu_items SET name = name WHERE id = current_setting('test.menu_b')::bigint;
  GET DIAGNOSTICS v_changed = ROW_COUNT;
  IF v_changed <> 0 THEN RAISE EXCEPTION 'Tenant A modified tenant B menu data through a direct item ID.'; END IF;
  IF (SELECT count(*) FROM public.restaurants) <> 0 THEN RAISE EXCEPTION 'A restaurant owner can view the platform registry.'; END IF;
  IF has_table_privilege(current_user, 'public.restaurants', 'INSERT')
     OR has_table_privilege(current_user, 'public.restaurants', 'UPDATE')
     OR has_table_privilege(current_user, 'public.restaurants', 'DELETE') THEN
    RAISE EXCEPTION 'A restaurant owner has platform restaurant-management privileges.';
  END IF;
  IF has_function_privilege(current_user, 'public.deduct_inventory_for_order(bigint,boolean)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Authenticated restaurant staff can directly call the unscoped inventory worker.';
  END IF;
  IF NOT has_function_privilege(current_user, 'public.deduct_inventory_for_ready_order(bigint,boolean)', 'EXECUTE') THEN
    RAISE EXCEPTION 'The tenant-checked kitchen inventory RPC is not executable by restaurant staff.';
  END IF;
  BEGIN
    PERFORM public.assign_staff_role(current_setting('test.tenant_b_email'), 'waiter', NULL, false);
    RAISE EXCEPTION 'A login already assigned to tenant B was assignable to tenant A.';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE 'This login is already assigned to another restaurant.%' THEN RAISE; END IF;
  END;

  v_menu_a := public.guest_menu_for_qr(current_setting('test.qr_a')::uuid);
  v_menu_b := public.guest_menu_for_qr(current_setting('test.qr_b')::uuid);
  IF NOT (v_menu_a->'items' @> jsonb_build_array(jsonb_build_object('id', current_setting('test.menu_a')::bigint))) THEN RAISE EXCEPTION 'Tenant A QR did not return its own menu item.'; END IF;
  IF v_menu_a->'items' @> jsonb_build_array(jsonb_build_object('id', current_setting('test.menu_b')::bigint)) THEN RAISE EXCEPTION 'Tenant A QR returned tenant B menu data.'; END IF;
  IF NOT (v_menu_b->'items' @> jsonb_build_array(jsonb_build_object('id', current_setting('test.menu_b')::bigint))) THEN RAISE EXCEPTION 'Tenant B QR did not return its own menu item.'; END IF;
  IF v_menu_b->'items' @> jsonb_build_array(jsonb_build_object('id', current_setting('test.menu_a')::bigint)) THEN RAISE EXCEPTION 'Tenant B QR returned tenant A menu data.'; END IF;
END;
$$;

-- Tenant B owner: repeat the checks in the opposite direction.
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.role', 'authenticated', true);
SELECT set_config('request.jwt.claim.sub', current_setting('test.tenant_b_user'), true);
SELECT set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub', current_setting('test.tenant_b_user'))::text, true);
DO $$
DECLARE v_other uuid := current_setting('test.tenant_a_id')::uuid; v_expected bigint; v_seen bigint; v_changed bigint; v_table text;
BEGIN
  IF public.current_restaurant_id() IS DISTINCT FROM current_setting('test.tenant_b_id')::uuid THEN RAISE EXCEPTION 'Tenant B owner resolved to the wrong restaurant.'; END IF;
  FOR v_table IN SELECT DISTINCT table_name FROM tenant_test_counts LOOP
    IF NOT has_table_privilege(current_user, format('public.%I', v_table), 'SELECT') THEN CONTINUE; END IF;
    SELECT COALESCE(row_count, 0) INTO v_expected FROM tenant_test_counts WHERE tenant_id = v_other AND table_name = v_table;
    v_expected := COALESCE(v_expected, 0);
    EXECUTE format('SELECT count(*) FROM public.%I WHERE restaurant_id = $1', v_table) INTO v_seen USING v_other;
    IF v_seen <> 0 THEN RAISE EXCEPTION 'Tenant B can read % rows from tenant A table %.', v_seen, v_table; END IF;
    IF v_expected > 0 AND has_table_privilege(current_user, format('public.%I', v_table), 'UPDATE') THEN
      EXECUTE format('UPDATE public.%I SET restaurant_id = $1 WHERE restaurant_id = $2', v_table)
        USING current_setting('test.tenant_b_id')::uuid, v_other;
      GET DIAGNOSTICS v_changed = ROW_COUNT;
      IF v_changed <> 0 THEN RAISE EXCEPTION 'Tenant B modified % rows in tenant A table %.', v_changed, v_table; END IF;
    END IF;
  END LOOP;
  IF (SELECT count(*) FROM public.restaurant_settings) <> 1 THEN RAISE EXCEPTION 'Tenant B should see exactly its own settings.'; END IF;
  IF EXISTS (SELECT 1 FROM public.menu_items WHERE id = current_setting('test.menu_a')::bigint) THEN
    RAISE EXCEPTION 'Tenant B can read tenant A menu data by changing the menu item ID.';
  END IF;
  UPDATE public.menu_items SET name = name WHERE id = current_setting('test.menu_a')::bigint;
  GET DIAGNOSTICS v_changed = ROW_COUNT;
  IF v_changed <> 0 THEN RAISE EXCEPTION 'Tenant B modified tenant A menu data through a direct item ID.'; END IF;
  IF (SELECT count(*) FROM public.restaurants) <> 0 THEN RAISE EXCEPTION 'A restaurant owner can view the platform registry.'; END IF;
END;
$$;

-- The platform account is separately verified for registry access.
RESET ROLE;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.role', 'authenticated', true);
SELECT set_config('request.jwt.claim.sub', current_setting('test.super_admin_user'), true);
SELECT set_config('request.jwt.claims', jsonb_build_object('role', 'authenticated', 'sub', current_setting('test.super_admin_user'), 'session_id', current_setting('test.super_admin_session'))::text, true);
DO $$
DECLARE v_a uuid := current_setting('test.tenant_a_id')::uuid; v_b uuid := current_setting('test.tenant_b_id')::uuid; v_seen bigint; v_changed bigint; v_selected uuid; v_current uuid;
BEGIN
  IF NOT public.current_staff_is_super_admin() THEN RAISE EXCEPTION 'The platform administrator did not resolve as Super Admin.'; END IF;
  IF public.current_restaurant_id() IS NOT NULL THEN RAISE EXCEPTION 'Super Admin must have no tenant context until explicitly selecting a workspace.'; END IF;
  IF (SELECT count(*) FROM public.restaurants) < 2 THEN RAISE EXCEPTION 'Super Admin cannot see both restaurant records.'; END IF;

  v_selected := public.platform_switch_workspace(v_a);
  IF v_selected IS DISTINCT FROM v_a THEN RAISE EXCEPTION 'Super Admin workspace RPC returned the wrong tenant A.'; END IF;
  v_current := public.current_restaurant_id();
  IF v_current IS DISTINCT FROM v_a THEN RAISE EXCEPTION 'Super Admin could not open tenant A through the audited workspace RPC.'; END IF;
  SELECT count(*) INTO v_seen FROM public.menu_items WHERE restaurant_id = v_a;
  IF v_seen = 0 THEN RAISE EXCEPTION 'Super Admin workspace A does not expose its menu.'; END IF;
  UPDATE public.menu_items SET name = name WHERE restaurant_id = v_b;
  GET DIAGNOSTICS v_changed = ROW_COUNT;
  IF v_changed <> 0 THEN RAISE EXCEPTION 'Super Admin workspace A modified tenant B menu data.'; END IF;

  v_selected := public.platform_switch_workspace(v_b);
  IF v_selected IS DISTINCT FROM v_b THEN RAISE EXCEPTION 'Super Admin workspace RPC returned the wrong tenant B.'; END IF;
  v_current := public.current_restaurant_id();
  IF v_current IS DISTINCT FROM v_b THEN RAISE EXCEPTION 'Super Admin could not switch to tenant B through the audited workspace RPC.'; END IF;
  SELECT count(*) INTO v_seen FROM public.menu_items WHERE restaurant_id = v_b;
  IF v_seen = 0 THEN RAISE EXCEPTION 'Super Admin workspace B does not expose its menu.'; END IF;
  UPDATE public.menu_items SET name = name WHERE restaurant_id = v_a;
  GET DIAGNOSTICS v_changed = ROW_COUNT;
  IF v_changed <> 0 THEN RAISE EXCEPTION 'Super Admin workspace B modified tenant A menu data.'; END IF;

  PERFORM public.platform_clear_workspace();
  IF public.current_restaurant_id() IS NOT NULL THEN RAISE EXCEPTION 'Closing the platform workspace did not clear tenant context.'; END IF;
  IF (SELECT count(*) FROM public.platform_access_audit WHERE actor_user_id = current_setting('test.super_admin_user')::uuid AND action = 'workspace.opened') < 2 THEN
    RAISE EXCEPTION 'Platform workspace access was not recorded in the audit log.';
  END IF;
END;
$$;

ROLLBACK;
\echo 'PASS: two restaurant owners, bidirectional row isolation and update denial, QR menu separation, explicit/audited Super Admin workspace selection, and Super Admin registry access.'
