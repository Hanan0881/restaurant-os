-- Read-only inventory. Run before and after the migration in the Supabase SQL
-- Editor. Compare the counts; this query makes no changes and prints no secrets.

-- Review these rows and decide which account you personally verified is the
-- existing First Administrator before setting the migration email placeholder.
SELECT user_id, email, display_name, role, can_manage_admins, assigned_at
FROM public.staff_members
WHERE role IN ('admin', 'owner')
ORDER BY can_manage_admins DESC, email;

-- Core and related restaurant data. Payments are fields on orders in this app,
-- so orders count plus the status breakdown below tracks those records.
SELECT 'customers' AS data_type, count(*)::bigint AS row_count FROM public.customers
UNION ALL SELECT 'inventory', count(*) FROM public.inventory
UNION ALL SELECT 'inventory_transactions', count(*) FROM public.inventory_transactions
UNION ALL SELECT 'menu_items', count(*) FROM public.menu_items
UNION ALL SELECT 'order_items', count(*) FROM public.order_items
UNION ALL SELECT 'orders', count(*) FROM public.orders
UNION ALL SELECT 'recipe_items', count(*) FROM public.recipe_items
UNION ALL SELECT 'restaurant_tables', count(*) FROM public.restaurant_tables
UNION ALL SELECT 'restaurant_settings', count(*) FROM public.restaurant_settings
UNION ALL SELECT 'guest_requests', count(*) FROM public.guest_requests
UNION ALL SELECT 'staff_activity', count(*) FROM public.staff_activity
UNION ALL SELECT 'table_sessions', count(*) FROM public.table_sessions
UNION ALL SELECT 'menu_deals', count(*) FROM public.menu_deals
UNION ALL SELECT 'menu_deal_items', count(*) FROM public.menu_deal_items
UNION ALL SELECT 'menu_item_modifier_groups', count(*) FROM public.menu_item_modifier_groups
UNION ALL SELECT 'menu_item_modifier_options', count(*) FROM public.menu_item_modifier_options
UNION ALL SELECT 'order_number_counters', count(*) FROM public.order_number_counters
UNION ALL SELECT 'staff_members', count(*) FROM public.staff_members
ORDER BY data_type;

SELECT order_type, status, payment_method, payment_status, count(*)::bigint AS order_count,
       COALESCE(sum(total_amount), 0) AS total_amount
FROM public.orders
GROUP BY order_type, status, payment_method, payment_status
ORDER BY order_type, status, payment_method, payment_status;

-- Verify that the existing QR tokens are present. Do not publish token values.
SELECT count(*) AS table_count,
       count(qr_token) AS qr_token_count,
       count(DISTINCT qr_token) AS distinct_qr_token_count
FROM public.restaurant_tables;
