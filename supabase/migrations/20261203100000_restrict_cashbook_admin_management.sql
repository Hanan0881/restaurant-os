ALTER TABLE public.staff_members
  ADD COLUMN IF NOT EXISTS can_manage_admins boolean NOT NULL DEFAULT true;

-- Cashbook keeps administrator page/data access, but cannot administer admin accounts.
UPDATE public.staff_members
SET can_manage_admins = false
WHERE role = 'admin'
  AND lower(trim(COALESCE(display_name, ''))) = 'cashbook';

CREATE OR REPLACE FUNCTION public.current_staff_can_manage_admins()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE((
    SELECT staff.can_manage_admins
    FROM public.staff_members AS staff
    WHERE staff.user_id = (SELECT auth.uid())
      AND staff.role = 'admin'
  ), false);
$$;
REVOKE ALL ON FUNCTION public.current_staff_can_manage_admins() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_staff_can_manage_admins() TO authenticated;

DROP FUNCTION IF EXISTS public.assign_staff_role(text, text, text);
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
BEGIN
  IF public.current_staff_role() IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'Only an administrator can assign staff roles.';
  END IF;
  IF p_role NOT IN ('admin', 'kitchen', 'waiter', 'cashier') THEN
    RAISE EXCEPTION 'Choose Administrator, Kitchen Staff, Waiter, or Cashier.';
  END IF;
  IF p_role = 'admin' AND NOT public.current_staff_can_manage_admins() THEN
    RAISE EXCEPTION 'This account cannot grant Administrator access.';
  END IF;
  IF p_role = 'admin' AND p_can_manage_admins AND NOT public.current_staff_can_manage_admins() THEN
    RAISE EXCEPTION 'This account cannot grant administrator-management access.';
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

  SELECT staff.role INTO v_existing_role
  FROM public.staff_members AS staff
  WHERE staff.user_id = v_user_id;

  IF v_existing_role = 'admin' AND NOT public.current_staff_can_manage_admins() THEN
    RAISE EXCEPTION 'This account cannot change an Administrator role.';
  END IF;

  IF v_user_id = auth.uid()
     AND p_role <> 'admin'
     AND (SELECT count(*) FROM public.staff_members WHERE role = 'admin') <= 1 THEN
    RAISE EXCEPTION 'Assign another administrator before changing your own role.';
  END IF;

  INSERT INTO public.staff_members (user_id, email, display_name, role, assigned_by, can_manage_admins)
  VALUES (v_user_id, v_email, v_name, p_role, auth.uid(), p_role = 'admin' AND p_can_manage_admins)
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
BEGIN
  IF public.current_staff_role() IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'Only an administrator can remove staff access.';
  END IF;
  IF p_user_id = auth.uid() THEN
    RAISE EXCEPTION 'You cannot remove your own administrator access.';
  END IF;

  SELECT role INTO v_target_role
  FROM public.staff_members
  WHERE user_id = p_user_id;

  IF v_target_role = 'admin' AND NOT public.current_staff_can_manage_admins() THEN
    RAISE EXCEPTION 'This account cannot remove Administrator access.';
  END IF;
  IF v_target_role = 'admin'
     AND (SELECT count(*) FROM public.staff_members WHERE role = 'admin') <= 1 THEN
    RAISE EXCEPTION 'The restaurant must keep at least one administrator.';
  END IF;

  DELETE FROM public.staff_members WHERE user_id = p_user_id;
END;
$$;

REVOKE ALL ON FUNCTION public.assign_staff_role(text, text, text, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.remove_staff_role(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.assign_staff_role(text, text, text, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.remove_staff_role(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
