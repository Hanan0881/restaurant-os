-- Read-only checks to run in the STAGING project's Supabase SQL Editor after
-- applying PHASE1_STAGING_EXECUTION.sql. Do not run against production.

WITH expected(data_type, expected_rows) AS (
  VALUES
    ('customers', 1::bigint),
    ('guest_requests', 42::bigint),
    ('inventory', 3::bigint),
    ('inventory_transactions', 148::bigint),
    ('menu_deal_items', 4::bigint),
    ('menu_deals', 1::bigint),
    ('menu_item_modifier_groups', 1::bigint),
    ('menu_item_modifier_options', 2::bigint),
    ('menu_items', 9::bigint),
    ('order_items', 249::bigint),
    ('order_number_counters', 20::bigint),
    ('orders', 136::bigint),
    ('recipe_items', 4::bigint),
    ('restaurant_settings', 1::bigint),
    ('restaurant_tables', 9::bigint),
    ('staff_activity', 807::bigint),
    ('staff_members', 6::bigint),
    ('table_sessions', 45::bigint)
), actual(data_type, row_count) AS (
  SELECT 'customers', count(*) FROM public.customers UNION ALL
  SELECT 'guest_requests', count(*) FROM public.guest_requests UNION ALL
  SELECT 'inventory', count(*) FROM public.inventory UNION ALL
  SELECT 'inventory_transactions', count(*) FROM public.inventory_transactions UNION ALL
  SELECT 'menu_deal_items', count(*) FROM public.menu_deal_items UNION ALL
  SELECT 'menu_deals', count(*) FROM public.menu_deals UNION ALL
  SELECT 'menu_item_modifier_groups', count(*) FROM public.menu_item_modifier_groups UNION ALL
  SELECT 'menu_item_modifier_options', count(*) FROM public.menu_item_modifier_options UNION ALL
  SELECT 'menu_items', count(*) FROM public.menu_items UNION ALL
  SELECT 'order_items', count(*) FROM public.order_items UNION ALL
  SELECT 'order_number_counters', count(*) FROM public.order_number_counters UNION ALL
  SELECT 'orders', count(*) FROM public.orders UNION ALL
  SELECT 'recipe_items', count(*) FROM public.recipe_items UNION ALL
  SELECT 'restaurant_settings', count(*) FROM public.restaurant_settings UNION ALL
  SELECT 'restaurant_tables', count(*) FROM public.restaurant_tables UNION ALL
  SELECT 'staff_activity', count(*) FROM public.staff_activity UNION ALL
  SELECT 'staff_members', count(*) FROM public.staff_members UNION ALL
  SELECT 'table_sessions', count(*) FROM public.table_sessions
)
SELECT expected.data_type, expected.expected_rows, actual.row_count AS actual_rows,
       actual.row_count = expected.expected_rows AS count_matches
FROM expected JOIN actual USING (data_type)
ORDER BY expected.data_type;

-- The 9 original table QR values must remain present and distinct.
SELECT count(*) AS table_count,
       count(qr_token) AS qr_token_count,
       count(DISTINCT qr_token) AS distinct_qr_token_count
FROM public.restaurant_tables;

-- The exact verified bootstrap account must be the only platform Super Admin.
SELECT user_id, email, display_name, role, can_manage_admins,
       is_super_admin, restaurant_id
FROM public.staff_members
WHERE lower(trim(email)) = 'alhananyasir5@gmail.com';
SELECT count(*) AS super_admin_count
FROM public.staff_members
WHERE is_super_admin;

-- Legacy historical data must still be assigned to the same tenant.
SELECT r.slug, r.name, count(DISTINCT s.id) AS settings_rows,
       (SELECT count(*) FROM public.orders o WHERE o.restaurant_id = r.id) AS order_rows,
       (SELECT count(*) FROM public.order_items i WHERE i.restaurant_id = r.id) AS order_item_rows,
       (SELECT count(*) FROM public.inventory_transactions t WHERE t.restaurant_id = r.id) AS inventory_transaction_rows
FROM public.restaurants r
LEFT JOIN public.restaurant_settings s ON s.restaurant_id = r.id
WHERE r.slug = 'legacy-restaurant'
GROUP BY r.id, r.slug, r.name;

-- Any unassigned rows are a failure.
SELECT 'customers' AS table_name, count(*) AS rows_without_tenant FROM public.customers WHERE restaurant_id IS NULL UNION ALL
SELECT 'guest_requests', count(*) FROM public.guest_requests WHERE restaurant_id IS NULL UNION ALL
SELECT 'inventory', count(*) FROM public.inventory WHERE restaurant_id IS NULL UNION ALL
SELECT 'inventory_transactions', count(*) FROM public.inventory_transactions WHERE restaurant_id IS NULL UNION ALL
SELECT 'menu_deal_items', count(*) FROM public.menu_deal_items WHERE restaurant_id IS NULL UNION ALL
SELECT 'menu_deals', count(*) FROM public.menu_deals WHERE restaurant_id IS NULL UNION ALL
SELECT 'menu_item_modifier_groups', count(*) FROM public.menu_item_modifier_groups WHERE restaurant_id IS NULL UNION ALL
SELECT 'menu_item_modifier_options', count(*) FROM public.menu_item_modifier_options WHERE restaurant_id IS NULL UNION ALL
SELECT 'menu_items', count(*) FROM public.menu_items WHERE restaurant_id IS NULL UNION ALL
SELECT 'order_items', count(*) FROM public.order_items WHERE restaurant_id IS NULL UNION ALL
SELECT 'order_number_counters', count(*) FROM public.order_number_counters WHERE restaurant_id IS NULL UNION ALL
SELECT 'orders', count(*) FROM public.orders WHERE restaurant_id IS NULL UNION ALL
SELECT 'recipe_items', count(*) FROM public.recipe_items WHERE restaurant_id IS NULL UNION ALL
SELECT 'restaurant_settings', count(*) FROM public.restaurant_settings WHERE restaurant_id IS NULL UNION ALL
SELECT 'restaurant_tables', count(*) FROM public.restaurant_tables WHERE restaurant_id IS NULL UNION ALL
SELECT 'staff_activity', count(*) FROM public.staff_activity WHERE restaurant_id IS NULL UNION ALL
SELECT 'staff_members', count(*) FROM public.staff_members WHERE restaurant_id IS NULL UNION ALL
SELECT 'table_sessions', count(*) FROM public.table_sessions WHERE restaurant_id IS NULL
ORDER BY table_name;

-- Core tenant RLS and counter/settings key checks.
SELECT c.relname AS table_name, c.relrowsecurity AS rls_enabled,
       c.relforcerowsecurity AS rls_forced,
       EXISTS (
         SELECT 1 FROM pg_catalog.pg_policy p
         WHERE p.polrelid = c.oid AND p.polname = 'tenant_boundary' AND NOT p.polpermissive
       ) AS restrictive_tenant_policy_present
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname IN (
    'customers', 'inventory', 'inventory_transactions', 'menu_items', 'order_items',
    'orders', 'recipe_items', 'restaurant_tables', 'restaurant_settings',
    'guest_requests', 'staff_activity', 'table_sessions', 'menu_deals',
    'menu_deal_items', 'menu_item_modifier_groups', 'menu_item_modifier_options',
    'order_number_counters', 'staff_members'
  )
ORDER BY c.relname;

SELECT conrelid::regclass AS table_name, conname, pg_catalog.pg_get_constraintdef(oid) AS definition
FROM pg_catalog.pg_constraint
WHERE (conrelid = 'public.order_number_counters'::regclass AND contype = 'p')
   OR (conrelid = 'public.restaurant_settings'::regclass AND contype = 'p');

-- Compare the following breakdown with the saved pre-migration snapshot.
SELECT order_type, status, payment_method, payment_status,
       count(*)::bigint AS order_count, COALESCE(sum(total_amount), 0) AS total_amount
FROM public.orders
GROUP BY order_type, status, payment_method, payment_status
ORDER BY order_type, status, payment_method, payment_status;
