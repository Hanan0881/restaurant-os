ALTER TABLE public.staff_members
  DROP CONSTRAINT IF EXISTS staff_members_role_check;
ALTER TABLE public.staff_members
  ADD CONSTRAINT staff_members_role_check
  CHECK (role IN ('admin', 'owner', 'kitchen', 'waiter', 'cashier'));

CREATE OR REPLACE FUNCTION public.current_staff_role()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE WHEN staff.role = 'owner' THEN 'admin' ELSE staff.role END
  FROM public.staff_members AS staff
  WHERE staff.user_id = (SELECT auth.uid())
  LIMIT 1
$$;
REVOKE ALL ON FUNCTION public.current_staff_role() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_staff_role() TO authenticated;

CREATE OR REPLACE FUNCTION public.assign_staff_role(
  p_email text,
  p_role text,
  p_display_name text DEFAULT NULL,
  p_can_manage_admins boolean DEFAULT false
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid;
  v_email text;
  v_name text;
  v_existing_role text;
  v_existing_can_manage_admins boolean;
BEGIN
  IF public.current_staff_role() IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'Only a restaurant administrator can assign staff roles.';
  END IF;
  IF p_role NOT IN ('admin', 'owner', 'kitchen', 'waiter', 'cashier') THEN
    RAISE EXCEPTION 'Choose Restaurant Owner, Kitchen Staff, Waiter, or Cashier.';
  END IF;

  SELECT auth_user.id, auth_user.email,
         COALESCE(NULLIF(trim(p_display_name), ''), NULLIF(auth_user.raw_user_meta_data ->> 'full_name', ''), split_part(auth_user.email, '@', 1))
    INTO v_user_id, v_email, v_name
  FROM auth.users AS auth_user
  WHERE lower(auth_user.email) = lower(trim(p_email))
  LIMIT 1;

  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'No Supabase login exists for that email. Create the login in Authentication → Users first.';
  END IF;

  SELECT staff.role, staff.can_manage_admins
    INTO v_existing_role, v_existing_can_manage_admins
  FROM public.staff_members AS staff
  WHERE staff.user_id = v_user_id;

  IF (p_role IN ('admin', 'owner') OR v_existing_role IN ('admin', 'owner'))
     AND NOT public.current_staff_can_manage_admins() THEN
    RAISE EXCEPTION 'Only the First Administrator can create or manage Restaurant Owner and Administrator access.';
  END IF;
  IF p_role = 'admin' AND v_existing_role IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'Additional Administrator logins are disabled.';
  END IF;
  IF v_existing_role = 'admin' AND COALESCE(v_existing_can_manage_admins, false) AND p_role <> 'admin' THEN
    RAISE EXCEPTION 'The First Administrator role cannot be changed.';
  END IF;

  IF v_user_id = auth.uid()
     AND p_role NOT IN ('admin', 'owner')
     AND (SELECT count(*) FROM public.staff_members WHERE role = 'admin') <= 1 THEN
    RAISE EXCEPTION 'The restaurant must keep its First Administrator.';
  END IF;

  INSERT INTO public.staff_members (user_id, email, display_name, role, assigned_by, can_manage_admins)
  VALUES (
    v_user_id,
    v_email,
    v_name,
    p_role,
    auth.uid(),
    CASE WHEN p_role = 'admin' AND v_existing_role = 'admin'
      THEN COALESCE(v_existing_can_manage_admins, p_can_manage_admins)
      ELSE false
    END
  )
  ON CONFLICT (user_id) DO UPDATE
    SET email = EXCLUDED.email,
        display_name = EXCLUDED.display_name,
        role = EXCLUDED.role,
        can_manage_admins = EXCLUDED.can_manage_admins,
        assigned_by = auth.uid(),
        assigned_at = now();
END;
$$;

CREATE OR REPLACE FUNCTION public.remove_staff_role(p_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_target_role text;
  v_target_can_manage_admins boolean;
BEGIN
  IF public.current_staff_role() IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'Only a restaurant administrator can remove staff access.';
  END IF;
  IF p_user_id = auth.uid() THEN
    RAISE EXCEPTION 'You cannot remove your own login.';
  END IF;

  SELECT role, can_manage_admins INTO v_target_role, v_target_can_manage_admins
  FROM public.staff_members
  WHERE user_id = p_user_id;

  IF v_target_role IN ('admin', 'owner') AND NOT public.current_staff_can_manage_admins() THEN
    RAISE EXCEPTION 'Only the First Administrator can remove Restaurant Owner or Administrator access.';
  END IF;
  IF v_target_role = 'admin' AND COALESCE(v_target_can_manage_admins, false) THEN
    RAISE EXCEPTION 'The First Administrator login cannot be removed.';
  END IF;
  IF v_target_role = 'admin'
     AND (SELECT count(*) FROM public.staff_members WHERE role = 'admin') <= 1 THEN
    RAISE EXCEPTION 'The restaurant must keep its First Administrator.';
  END IF;

  DELETE FROM public.staff_members WHERE user_id = p_user_id;
END;
$$;

REVOKE ALL ON FUNCTION public.assign_staff_role(text, text, text, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.remove_staff_role(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.assign_staff_role(text, text, text, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.remove_staff_role(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
