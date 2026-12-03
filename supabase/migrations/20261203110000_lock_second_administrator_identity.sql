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
    RAISE EXCEPTION 'Only an administrator can assign staff roles.';
  END IF;
  IF p_role NOT IN ('admin', 'kitchen', 'waiter', 'cashier') THEN
    RAISE EXCEPTION 'Choose an existing administrator, Kitchen Staff, Waiter, or Cashier.';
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

  IF p_role = 'admin' AND NOT public.current_staff_can_manage_admins() THEN
    RAISE EXCEPTION 'The Second Administrator cannot change Administrator access.';
  END IF;
  IF p_role = 'admin' AND v_existing_role IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'Additional Administrator logins are disabled. The existing Second Administrator keeps full access.';
  END IF;
  IF v_existing_role = 'admin' AND NOT public.current_staff_can_manage_admins() THEN
    RAISE EXCEPTION 'The Second Administrator cannot change or remove the First Administrator role.';
  END IF;

  IF v_user_id = auth.uid()
     AND p_role <> 'admin'
     AND (SELECT count(*) FROM public.staff_members WHERE role = 'admin') <= 1 THEN
    RAISE EXCEPTION 'Assign another administrator before changing your own role.';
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

REVOKE ALL ON FUNCTION public.assign_staff_role(text, text, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.assign_staff_role(text, text, text, boolean) TO authenticated;

NOTIFY pgrst, 'reload schema';
