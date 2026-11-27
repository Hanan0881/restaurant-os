-- Cashiers can review orders and change only Paid/Unpaid status.
ALTER TABLE public.staff_members
  DROP CONSTRAINT IF EXISTS staff_members_role_check;
ALTER TABLE public.staff_members
  ADD CONSTRAINT staff_members_role_check
  CHECK (role IN ('admin', 'kitchen', 'waiter', 'cashier'));

CREATE OR REPLACE FUNCTION public.assign_staff_role(
  p_email text,
  p_role text,
  p_display_name text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_user_id uuid; v_email text; v_name text;
BEGIN
  IF public.current_staff_role() IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'Only an administrator can assign staff roles.';
  END IF;
  IF p_role NOT IN ('admin', 'kitchen', 'waiter', 'cashier') THEN
    RAISE EXCEPTION 'Choose Administrator, Kitchen Staff, Waiter, or Cashier.';
  END IF;
  SELECT auth_user.id, auth_user.email,
    COALESCE(NULLIF(trim(p_display_name), ''), NULLIF(auth_user.raw_user_meta_data ->> 'full_name', ''), split_part(auth_user.email, '@', 1))
    INTO v_user_id, v_email, v_name
  FROM auth.users AS auth_user WHERE lower(auth_user.email) = lower(trim(p_email)) LIMIT 1;
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'No Supabase login exists for that email. Create the login in Authentication → Users first.';
  END IF;
  IF v_user_id = auth.uid() AND p_role <> 'admin'
     AND (SELECT count(*) FROM public.staff_members WHERE role = 'admin') <= 1 THEN
    RAISE EXCEPTION 'Assign another administrator before changing your own role.';
  END IF;
  INSERT INTO public.staff_members (user_id, email, display_name, role, assigned_by)
  VALUES (v_user_id, v_email, v_name, p_role, auth.uid())
  ON CONFLICT (user_id) DO UPDATE SET email = EXCLUDED.email, display_name = EXCLUDED.display_name,
    role = EXCLUDED.role, assigned_by = auth.uid(), assigned_at = now();
END; $$;
REVOKE ALL ON FUNCTION public.assign_staff_role(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.assign_staff_role(text, text, text) TO authenticated;

DROP POLICY IF EXISTS orders_cashier_read ON public.orders;
CREATE POLICY orders_cashier_read ON public.orders FOR SELECT TO authenticated
  USING ((SELECT public.current_staff_role()) = 'cashier');
DROP POLICY IF EXISTS orders_cashier_payment_update ON public.orders;
CREATE POLICY orders_cashier_payment_update ON public.orders FOR UPDATE TO authenticated
  USING ((SELECT public.current_staff_role()) = 'cashier')
  WITH CHECK ((SELECT public.current_staff_role()) = 'cashier' AND payment_status IN ('Paid', 'Unpaid'));
DROP POLICY IF EXISTS order_items_cashier_read ON public.order_items;
CREATE POLICY order_items_cashier_read ON public.order_items FOR SELECT TO authenticated
  USING ((SELECT public.current_staff_role()) = 'cashier');
GRANT SELECT ON public.orders, public.order_items TO authenticated;
GRANT UPDATE ON public.orders TO authenticated;

CREATE OR REPLACE FUNCTION public.enforce_staff_order_permissions()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE v_role text := public.current_staff_role();
BEGIN
  IF v_role IS NULL THEN
    IF auth.role() IN ('anon', 'service_role') AND TG_OP = 'INSERT'
       AND NEW.order_type = 'Dine In' AND NEW.status = 'Pending'
       AND NEW.payment_status = 'Unpaid' AND NEW.payment_method IS NULL
       AND NEW.customer_id IS NULL AND NEW.restaurant_table_id IS NOT NULL
       AND NEW.created_by IS NULL THEN RETURN NEW; END IF;
    RAISE EXCEPTION 'This login has no restaurant role.';
  END IF;
  IF v_role = 'admin' THEN
    IF TG_OP = 'INSERT' AND NEW.created_by IS NULL THEN NEW.created_by := auth.uid(); END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' AND v_role = 'waiter' THEN
    IF NEW.created_by IS DISTINCT FROM auth.uid() OR NEW.order_type <> 'Dine In'
       OR NEW.status <> 'Pending' OR NEW.payment_status <> 'Unpaid'
       OR NEW.payment_method IS NOT NULL OR NEW.customer_id IS NOT NULL
       OR NEW.restaurant_table_id IS NULL THEN
      RAISE EXCEPTION 'Waiters can create only unpaid dine-in orders for an available table.';
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND v_role = 'waiter' THEN
    IF OLD.created_by IS NULL AND OLD.order_type = 'Dine In' AND OLD.status = 'Pending'
       AND NEW.status = 'Preparing'
       AND (to_jsonb(NEW) - ARRAY['status', 'updated_at']) IS NOT DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'updated_at']) THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Waiters can only send a new QR order to the kitchen.';
  END IF;
  IF TG_OP = 'UPDATE' AND v_role = 'cashier' THEN
    IF NEW.payment_status IN ('Paid', 'Unpaid')
       AND (to_jsonb(NEW) - ARRAY['payment_status', 'updated_at']) IS NOT DISTINCT FROM (to_jsonb(OLD) - ARRAY['payment_status', 'updated_at']) THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Cashiers can only change payment status to Paid or Unpaid.';
  END IF;
  IF TG_OP = 'UPDATE' AND v_role = 'kitchen' THEN
    IF (to_jsonb(NEW) - ARRAY['status', 'updated_at']) IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'updated_at'])
       OR NEW.status NOT IN ('Preparing', 'Ready', 'Completed') THEN
      RAISE EXCEPTION 'Kitchen staff can update only order status.';
    END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'This staff role is not allowed to perform that order action.';
END; $$;
REVOKE ALL ON FUNCTION public.enforce_staff_order_permissions() FROM PUBLIC, anon, authenticated;
