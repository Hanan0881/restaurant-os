ALTER POLICY menu_items_read_for_app_roles
ON public.menu_items
TO authenticated
USING (
    (SELECT public.current_staff_role())
    IN ('admin', 'kitchen', 'waiter', 'cashier')
);
