-- Live Supabase par lagi hui policy change. Repo migration: 20270101185700_allow_cashier_read_menu_items.sql
ALTER POLICY menu_items_read_for_app_roles
ON public.menu_items
TO authenticated
USING (
    (SELECT public.current_staff_role())
    IN ('admin', 'kitchen', 'waiter', 'cashier')
);
