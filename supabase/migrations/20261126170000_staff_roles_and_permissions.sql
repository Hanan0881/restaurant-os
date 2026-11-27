-- Add role-based access for administrators, kitchen/inventory staff and waiters.
-- The oldest existing Supabase Auth account becomes the initial administrator.

CREATE TABLE IF NOT EXISTS public.staff_members (
  user_id uuid PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
  email text NOT NULL UNIQUE,
  display_name text,
  role text NOT NULL CHECK (role IN ('admin', 'kitchen', 'waiter')),
  assigned_by uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  assigned_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.staff_members ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.staff_members FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.staff_members TO authenticated;

INSERT INTO public.staff_members (user_id, email, display_name, role, assigned_by)
SELECT
  auth_user.id,
  auth_user.email,
  COALESCE(NULLIF(auth_user.raw_user_meta_data ->> 'full_name', ''), split_part(auth_user.email, '@', 1)),
  'admin',
  auth_user.id
FROM auth.users AS auth_user
WHERE auth_user.email IS NOT NULL
ORDER BY auth_user.created_at, auth_user.id
LIMIT 1
ON CONFLICT (user_id) DO NOTHING;

CREATE OR REPLACE FUNCTION public.current_staff_role()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT staff.role
  FROM public.staff_members AS staff
  WHERE staff.user_id = (SELECT auth.uid())
  LIMIT 1
$$;

REVOKE ALL ON FUNCTION public.current_staff_role() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_staff_role() TO authenticated;

CREATE OR REPLACE FUNCTION public.deduct_inventory_for_ready_or_completed_order(
  p_order_id bigint,
  p_require_recipe boolean DEFAULT false
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_order_status text;
BEGIN
  IF public.current_staff_role() IS DISTINCT FROM 'admin'
     AND public.current_staff_role() IS DISTINCT FROM 'kitchen' THEN
    RAISE EXCEPTION 'Only administrators or kitchen/inventory staff can apply recipe deductions.';
  END IF;

  SELECT restaurant_order.status INTO v_order_status
  FROM public.orders AS restaurant_order
  WHERE restaurant_order.id = p_order_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order % was not found.', p_order_id;
  END IF;
  IF v_order_status NOT IN ('Ready', 'Completed') THEN
    RAISE EXCEPTION 'Inventory can only be deducted when an order is Ready or Completed.';
  END IF;

  RETURN public.deduct_inventory_for_order(p_order_id, p_require_recipe);
END;
$$;

REVOKE ALL ON FUNCTION public.deduct_inventory_for_ready_order(bigint, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.deduct_inventory_for_ready_or_completed_order(bigint, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.deduct_inventory_for_ready_or_completed_order(bigint, boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.assign_staff_role(
  p_email text,
  p_role text,
  p_display_name text DEFAULT NULL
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
BEGIN
  IF public.current_staff_role() IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'Only an administrator can assign staff roles.';
  END IF;
  IF p_role NOT IN ('admin', 'kitchen', 'waiter') THEN
    RAISE EXCEPTION 'Choose Admin, Kitchen Staff, or Waiter.';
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

  IF v_user_id = auth.uid()
     AND p_role <> 'admin'
     AND (SELECT count(*) FROM public.staff_members WHERE role = 'admin') <= 1 THEN
    RAISE EXCEPTION 'Assign another administrator before changing your own role.';
  END IF;

  INSERT INTO public.staff_members (user_id, email, display_name, role, assigned_by)
  VALUES (v_user_id, v_email, v_name, p_role, auth.uid())
  ON CONFLICT (user_id) DO UPDATE
    SET email = EXCLUDED.email,
        display_name = EXCLUDED.display_name,
        role = EXCLUDED.role,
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

  IF v_target_role = 'admin'
     AND (SELECT count(*) FROM public.staff_members WHERE role = 'admin') <= 1 THEN
    RAISE EXCEPTION 'The restaurant must keep at least one administrator.';
  END IF;

  DELETE FROM public.staff_members WHERE user_id = p_user_id;
END;
$$;

REVOKE ALL ON FUNCTION public.assign_staff_role(text, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.remove_staff_role(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.assign_staff_role(text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.remove_staff_role(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.kitchen_orders_for_app()
RETURNS TABLE (
  id bigint,
  order_number text,
  order_type text,
  status text,
  restaurant_table_id bigint,
  created_at timestamptz,
  updated_at timestamptz,
  notes text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF public.current_staff_role() IS DISTINCT FROM 'kitchen' THEN
    RAISE EXCEPTION 'This view is only available to kitchen staff.';
  END IF;
  RETURN QUERY
  SELECT restaurant_order.id, restaurant_order.order_number, restaurant_order.order_type,
         restaurant_order.status, restaurant_order.restaurant_table_id,
         restaurant_order.created_at, restaurant_order.updated_at, restaurant_order.notes
  FROM public.orders AS restaurant_order
  ORDER BY restaurant_order.created_at DESC;
END;
$$;

CREATE OR REPLACE FUNCTION public.kitchen_order_items_for_app()
RETURNS TABLE (
  order_id bigint,
  menu_item_id bigint,
  item_name text,
  quantity integer
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF public.current_staff_role() IS DISTINCT FROM 'kitchen' THEN
    RAISE EXCEPTION 'This view is only available to kitchen staff.';
  END IF;
  RETURN QUERY
  SELECT order_item.order_id, order_item.menu_item_id, order_item.item_name, order_item.quantity
  FROM public.order_items AS order_item
  JOIN public.orders AS restaurant_order ON restaurant_order.id = order_item.order_id
  ORDER BY order_item.order_id, order_item.id;
END;
$$;

CREATE OR REPLACE FUNCTION public.create_waiter_dine_in_order(
  p_table_id bigint,
  p_customer_name text,
  p_customer_phone text,
  p_items jsonb
)
RETURNS TABLE (order_id bigint, order_number text, total_amount numeric)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_table_status text;
  v_line jsonb;
  v_menu_item_id bigint;
  v_size text;
  v_quantity integer;
  v_item_name text;
  v_base_name text;
  v_price numeric;
  v_menu_price numeric;
  v_medium numeric;
  v_large numeric;
  v_xl numeric;
  v_available boolean;
  v_subtotal numeric := 0;
  v_new_order_id bigint;
  v_new_order_number text;
BEGIN
  IF public.current_staff_role() IS DISTINCT FROM 'waiter' THEN
    RAISE EXCEPTION 'Only a waiter can use waiter order entry.';
  END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Add at least one menu item to the order.';
  END IF;

  SELECT restaurant_table.status INTO v_table_status
  FROM public.restaurant_tables AS restaurant_table
  WHERE restaurant_table.id = p_table_id
  FOR UPDATE;
  IF NOT FOUND OR v_table_status <> 'Available' THEN
    RAISE EXCEPTION 'That table is no longer available. Refresh the table list and choose another.';
  END IF;

  FOR v_line IN SELECT value FROM jsonb_array_elements(p_items)
  LOOP
    v_menu_item_id := (v_line ->> 'menu_item_id')::bigint;
    v_quantity := (v_line ->> 'quantity')::integer;
    v_size := COALESCE(NULLIF(trim(v_line ->> 'size'), ''), '');
    IF v_quantity IS NULL OR v_quantity <= 0 THEN
      RAISE EXCEPTION 'Each order quantity must be greater than zero.';
    END IF;

    SELECT menu_item.name, menu_item.price, menu_item.price_medium,
           menu_item.price_large, menu_item.price_xl, menu_item.is_available
      INTO v_base_name, v_menu_price, v_medium, v_large, v_xl, v_available
    FROM public.menu_items AS menu_item
    WHERE menu_item.id = v_menu_item_id;
    IF NOT FOUND OR NOT v_available THEN
      RAISE EXCEPTION 'A selected menu item is unavailable.';
    END IF;

    v_item_name := v_base_name;
    CASE v_size
      WHEN '' THEN v_price := v_menu_price;
      WHEN 'Small' THEN v_price := v_menu_price; v_item_name := v_base_name || ' (Small)';
      WHEN 'Medium' THEN v_price := v_medium; v_item_name := v_base_name || ' (Medium)';
      WHEN 'Large' THEN v_price := v_large; v_item_name := v_base_name || ' (Large)';
      WHEN 'XL' THEN v_price := v_xl; v_item_name := v_base_name || ' (XL)';
      ELSE RAISE EXCEPTION 'Choose a valid menu size.';
    END CASE;
    IF v_price IS NULL OR v_price <= 0 THEN
      RAISE EXCEPTION 'The selected size is not available for menu item "%".', v_base_name;
    END IF;
    v_subtotal := v_subtotal + (v_price * v_quantity);
  END LOOP;

  INSERT INTO public.orders AS inserted_order (
    order_number, customer_name, customer_phone, customer_id,
    order_type, status, payment_method, payment_status,
    subtotal, tax, discount, total_amount, restaurant_table_id, created_by
  ) VALUES (
    'POS-WAITER', COALESCE(NULLIF(trim(p_customer_name), ''), 'Walk-in Customer'),
    NULLIF(trim(p_customer_phone), ''), NULL,
    'Dine In', 'Pending', NULL, 'Unpaid',
    v_subtotal, 0, 0, v_subtotal, p_table_id, auth.uid()
  ) RETURNING inserted_order.id, inserted_order.order_number INTO v_new_order_id, v_new_order_number;

  FOR v_line IN SELECT value FROM jsonb_array_elements(p_items)
  LOOP
    v_menu_item_id := (v_line ->> 'menu_item_id')::bigint;
    v_quantity := (v_line ->> 'quantity')::integer;
    v_size := COALESCE(NULLIF(trim(v_line ->> 'size'), ''), '');

    SELECT menu_item.name, menu_item.price, menu_item.price_medium,
           menu_item.price_large, menu_item.price_xl
      INTO v_base_name, v_menu_price, v_medium, v_large, v_xl
    FROM public.menu_items AS menu_item
    WHERE menu_item.id = v_menu_item_id AND menu_item.is_available;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'A selected menu item became unavailable while saving the order.';
    END IF;

    v_item_name := v_base_name;
    CASE v_size
      WHEN '' THEN v_price := v_menu_price;
      WHEN 'Small' THEN v_price := v_menu_price; v_item_name := v_base_name || ' (Small)';
      WHEN 'Medium' THEN v_price := v_medium; v_item_name := v_base_name || ' (Medium)';
      WHEN 'Large' THEN v_price := v_large; v_item_name := v_base_name || ' (Large)';
      WHEN 'XL' THEN v_price := v_xl; v_item_name := v_base_name || ' (XL)';
    END CASE;

    INSERT INTO public.order_items (
      order_id, menu_item_id, item_name, quantity, unit_price, total_price
    ) VALUES (
      v_new_order_id, v_menu_item_id, v_item_name, v_quantity, v_price, v_price * v_quantity
    );
  END LOOP;

  RETURN QUERY SELECT v_new_order_id, v_new_order_number, v_subtotal;
END;
$$;

REVOKE ALL ON FUNCTION public.kitchen_orders_for_app() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.kitchen_order_items_for_app() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.create_waiter_dine_in_order(bigint, text, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.kitchen_orders_for_app() TO authenticated;
GRANT EXECUTE ON FUNCTION public.kitchen_order_items_for_app() TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_waiter_dine_in_order(bigint, text, text, jsonb) TO authenticated;

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS created_by uuid REFERENCES auth.users (id) ON DELETE SET NULL;
ALTER TABLE public.orders
  ALTER COLUMN created_by SET DEFAULT auth.uid();

UPDATE public.orders AS restaurant_order
SET created_by = initial_admin.user_id
FROM (
  SELECT user_id
  FROM public.staff_members
  WHERE role = 'admin'
  ORDER BY assigned_at, user_id
  LIMIT 1
) AS initial_admin
WHERE restaurant_order.created_by IS NULL;

CREATE INDEX IF NOT EXISTS orders_created_by_idx ON public.orders (created_by);

-- Remove the earlier broad authenticated policies before adding role-specific ones.
DO $$
DECLARE
  policy_row record;
BEGIN
  FOR policy_row IN
    SELECT schemaname, tablename, policyname
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename IN (
        'staff_members', 'customers', 'inventory', 'inventory_transactions',
        'menu_items', 'order_items', 'orders', 'recipe_items', 'restaurant_tables'
      )
  LOOP
    EXECUTE format('DROP POLICY %I ON %I.%I', policy_row.policyname, policy_row.schemaname, policy_row.tablename);
  END LOOP;
END;
$$;

ALTER TABLE public.customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.menu_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recipe_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.restaurant_tables ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.customers, public.inventory, public.inventory_transactions,
  public.menu_items, public.order_items, public.orders,
  public.recipe_items, public.restaurant_tables
TO authenticated;

CREATE POLICY staff_members_read_self_or_admin
  ON public.staff_members FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR (SELECT public.current_staff_role()) = 'admin');

CREATE POLICY menu_items_read_for_app_roles
  ON public.menu_items FOR SELECT TO authenticated
  USING ((SELECT public.current_staff_role()) IN ('admin', 'kitchen', 'waiter'));
CREATE POLICY menu_items_admin_manage
  ON public.menu_items FOR ALL TO authenticated
  USING ((SELECT public.current_staff_role()) = 'admin')
  WITH CHECK ((SELECT public.current_staff_role()) = 'admin');

CREATE POLICY orders_admin_manage
  ON public.orders FOR ALL TO authenticated
  USING ((SELECT public.current_staff_role()) = 'admin')
  WITH CHECK ((SELECT public.current_staff_role()) = 'admin');
CREATE POLICY orders_kitchen_update_status
  ON public.orders FOR UPDATE TO authenticated
  USING ((SELECT public.current_staff_role()) = 'kitchen')
  WITH CHECK ((SELECT public.current_staff_role()) = 'kitchen');
CREATE POLICY orders_waiter_read_own
  ON public.orders FOR SELECT TO authenticated
  USING ((SELECT public.current_staff_role()) = 'waiter' AND created_by = (SELECT auth.uid()));

CREATE POLICY order_items_admin_manage
  ON public.order_items FOR ALL TO authenticated
  USING ((SELECT public.current_staff_role()) = 'admin')
  WITH CHECK ((SELECT public.current_staff_role()) = 'admin');
CREATE POLICY order_items_waiter_read_own
  ON public.order_items FOR SELECT TO authenticated
  USING (
    (SELECT public.current_staff_role()) = 'waiter'
    AND EXISTS (
      SELECT 1 FROM public.orders AS restaurant_order
      WHERE restaurant_order.id = order_id AND restaurant_order.created_by = (SELECT auth.uid())
    )
  );

CREATE POLICY tables_read_for_app_roles
  ON public.restaurant_tables FOR SELECT TO authenticated
  USING ((SELECT public.current_staff_role()) IN ('admin', 'kitchen', 'waiter'));
CREATE POLICY tables_admin_manage
  ON public.restaurant_tables FOR ALL TO authenticated
  USING ((SELECT public.current_staff_role()) = 'admin')
  WITH CHECK ((SELECT public.current_staff_role()) = 'admin');

CREATE POLICY customers_admin_manage
  ON public.customers FOR ALL TO authenticated
  USING ((SELECT public.current_staff_role()) = 'admin')
  WITH CHECK ((SELECT public.current_staff_role()) = 'admin');

CREATE POLICY inventory_admin_manage
  ON public.inventory FOR ALL TO authenticated
  USING ((SELECT public.current_staff_role()) = 'admin')
  WITH CHECK ((SELECT public.current_staff_role()) = 'admin');
CREATE POLICY inventory_kitchen_manage
  ON public.inventory FOR ALL TO authenticated
  USING ((SELECT public.current_staff_role()) = 'kitchen')
  WITH CHECK ((SELECT public.current_staff_role()) = 'kitchen');

CREATE POLICY inventory_transactions_admin_manage
  ON public.inventory_transactions FOR ALL TO authenticated
  USING ((SELECT public.current_staff_role()) = 'admin')
  WITH CHECK ((SELECT public.current_staff_role()) = 'admin');
CREATE POLICY inventory_transactions_kitchen_read
  ON public.inventory_transactions FOR SELECT TO authenticated
  USING ((SELECT public.current_staff_role()) = 'kitchen');
CREATE POLICY inventory_transactions_kitchen_insert
  ON public.inventory_transactions FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.current_staff_role()) = 'kitchen');

CREATE POLICY recipe_items_admin_manage
  ON public.recipe_items FOR ALL TO authenticated
  USING ((SELECT public.current_staff_role()) = 'admin')
  WITH CHECK ((SELECT public.current_staff_role()) = 'admin');
CREATE POLICY recipe_items_kitchen_manage
  ON public.recipe_items FOR ALL TO authenticated
  USING ((SELECT public.current_staff_role()) = 'kitchen')
  WITH CHECK ((SELECT public.current_staff_role()) = 'kitchen');

CREATE OR REPLACE FUNCTION public.enforce_staff_order_permissions()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_role text := public.current_staff_role();
BEGIN
  IF v_role IS NULL THEN
    RAISE EXCEPTION 'This login has no restaurant role.';
  END IF;

  IF v_role = 'admin' THEN
    IF TG_OP = 'INSERT' AND NEW.created_by IS NULL THEN
      NEW.created_by := auth.uid();
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' AND v_role = 'waiter' THEN
    IF NEW.created_by IS DISTINCT FROM auth.uid()
       OR NEW.order_type <> 'Dine In'
       OR NEW.status <> 'Pending'
       OR NEW.payment_status <> 'Unpaid'
       OR NEW.payment_method IS NOT NULL
       OR NEW.customer_id IS NOT NULL
       OR NEW.restaurant_table_id IS NULL THEN
      RAISE EXCEPTION 'Waiters can create only unpaid dine-in orders for an available table.';
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' AND v_role = 'kitchen' THEN
    IF (to_jsonb(NEW) - ARRAY['status', 'updated_at'])
       IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'updated_at']) THEN
      RAISE EXCEPTION 'Kitchen staff can update only an order status.';
    END IF;
    IF NEW.status NOT IN ('Preparing', 'Ready', 'Completed') THEN
      RAISE EXCEPTION 'Kitchen staff can move orders to Preparing, Ready, or Completed.';
    END IF;
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'This staff role is not allowed to perform that order action.';
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_staff_order_permissions() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS enforce_staff_order_permissions_before_write ON public.orders;
CREATE TRIGGER enforce_staff_order_permissions_before_write
BEFORE INSERT OR UPDATE ON public.orders
FOR EACH ROW EXECUTE FUNCTION public.enforce_staff_order_permissions();

CREATE OR REPLACE FUNCTION public.enforce_waiter_order_item_prices()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_order_owner uuid;
  v_order_status text;
  v_payment_status text;
  v_menu_name text;
  v_expected_name text;
  v_expected_price numeric;
  v_variant text;
  v_available boolean;
  v_medium numeric;
  v_large numeric;
  v_xl numeric;
BEGIN
  IF public.current_staff_role() = 'admin' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF public.current_staff_role() IS DISTINCT FROM 'waiter' OR TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Only administrators can change saved order items.';
  END IF;

  SELECT restaurant_order.created_by, restaurant_order.status, restaurant_order.payment_status
    INTO v_order_owner, v_order_status, v_payment_status
  FROM public.orders AS restaurant_order
  WHERE restaurant_order.id = NEW.order_id;
  IF NOT FOUND OR v_order_owner IS DISTINCT FROM auth.uid()
     OR v_order_status <> 'Pending' OR v_payment_status <> 'Unpaid' THEN
    RAISE EXCEPTION 'Waiters can add items only to their own unpaid pending order.';
  END IF;

  SELECT menu_item.name, menu_item.price, menu_item.price_medium,
         menu_item.price_large, menu_item.price_xl, menu_item.is_available
    INTO v_menu_name, v_expected_price, v_medium, v_large, v_xl, v_available
  FROM public.menu_items AS menu_item
  WHERE menu_item.id = NEW.menu_item_id;
  IF NOT FOUND OR NOT v_available THEN
    RAISE EXCEPTION 'This menu item is not available.';
  END IF;

  v_variant := COALESCE(substring(NEW.item_name FROM '\((Small|Medium|Large|XL)\)$'), '');
  v_expected_name := v_menu_name;
  CASE v_variant
    WHEN '' THEN NULL;
    WHEN 'Small' THEN v_expected_price := v_expected_price; v_expected_name := v_menu_name || ' (Small)';
    WHEN 'Medium' THEN v_expected_price := v_medium; v_expected_name := v_menu_name || ' (Medium)';
    WHEN 'Large' THEN v_expected_price := v_large; v_expected_name := v_menu_name || ' (Large)';
    WHEN 'XL' THEN v_expected_price := v_xl; v_expected_name := v_menu_name || ' (XL)';
  END CASE;

  IF NEW.item_name IS DISTINCT FROM v_expected_name
     OR NEW.unit_price IS DISTINCT FROM v_expected_price
     OR NEW.total_price IS DISTINCT FROM v_expected_price * NEW.quantity THEN
    RAISE EXCEPTION 'Order item prices must match the current menu price.';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_waiter_order_item_prices() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS enforce_waiter_order_item_prices_before_write ON public.order_items;
CREATE TRIGGER enforce_waiter_order_item_prices_before_write
BEFORE INSERT OR UPDATE OR DELETE ON public.order_items
FOR EACH ROW EXECUTE FUNCTION public.enforce_waiter_order_item_prices();

CREATE OR REPLACE FUNCTION public.occupy_table_for_dine_in_order()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role text := public.current_staff_role();
BEGIN
  IF NEW.order_type = 'Dine In' AND NEW.restaurant_table_id IS NOT NULL THEN
    IF v_role = 'waiter' THEN
      UPDATE public.restaurant_tables
      SET status = 'Occupied', updated_at = now()
      WHERE id = NEW.restaurant_table_id AND status = 'Available';
    ELSE
      UPDATE public.restaurant_tables
      SET status = 'Occupied', updated_at = now()
      WHERE id = NEW.restaurant_table_id;
    END IF;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'That table is no longer available. Refresh the table list and choose another.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.occupy_table_for_dine_in_order() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS occupy_table_after_dine_in_order_insert ON public.orders;
CREATE TRIGGER occupy_table_after_dine_in_order_insert
AFTER INSERT ON public.orders
FOR EACH ROW EXECUTE FUNCTION public.occupy_table_for_dine_in_order();

CREATE OR REPLACE FUNCTION public.release_table_after_order_delete()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF OLD.restaurant_table_id IS NOT NULL THEN
    UPDATE public.restaurant_tables AS restaurant_table
    SET status = 'Available', updated_at = now()
    WHERE restaurant_table.id = OLD.restaurant_table_id
      AND NOT EXISTS (
        SELECT 1 FROM public.orders AS remaining_order
        WHERE remaining_order.restaurant_table_id = OLD.restaurant_table_id
          AND (
            remaining_order.status IN ('Pending', 'Preparing', 'Ready')
            OR (remaining_order.status = 'Completed' AND remaining_order.payment_status <> 'Paid')
          )
      );
  END IF;
  RETURN OLD;
END;
$$;

REVOKE ALL ON FUNCTION public.release_table_after_order_delete() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS release_table_after_order_delete ON public.orders;
CREATE TRIGGER release_table_after_order_delete
AFTER DELETE ON public.orders
FOR EACH ROW EXECUTE FUNCTION public.release_table_after_order_delete();

CREATE OR REPLACE FUNCTION public.release_table_after_order_payment_or_completion()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF OLD.restaurant_table_id IS NOT NULL
     AND (NEW.status = 'Cancelled' OR (NEW.status = 'Completed' AND NEW.payment_status = 'Paid')) THEN
    UPDATE public.restaurant_tables AS restaurant_table
    SET status = 'Available', updated_at = now()
    WHERE restaurant_table.id = NEW.restaurant_table_id
      AND NOT EXISTS (
        SELECT 1 FROM public.orders AS remaining_order
        WHERE remaining_order.id <> NEW.id
          AND remaining_order.restaurant_table_id = NEW.restaurant_table_id
          AND (
            remaining_order.status IN ('Pending', 'Preparing', 'Ready')
            OR (remaining_order.status = 'Completed' AND remaining_order.payment_status <> 'Paid')
          )
      );
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.release_table_after_order_payment_or_completion() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS release_table_after_order_payment_or_completion ON public.orders;
CREATE TRIGGER release_table_after_order_payment_or_completion
AFTER UPDATE OF status, payment_status ON public.orders
FOR EACH ROW EXECUTE FUNCTION public.release_table_after_order_payment_or_completion();

CREATE OR REPLACE FUNCTION public.refresh_customer_order_totals()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_customer_id bigint;
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') AND OLD.customer_id IS NOT NULL THEN
    v_customer_id := OLD.customer_id;
    UPDATE public.customers AS customer
    SET total_orders = (
          SELECT count(*)::integer FROM public.orders AS restaurant_order
          WHERE restaurant_order.customer_id = v_customer_id AND restaurant_order.status <> 'Cancelled'
        ),
        total_spent = (
          SELECT COALESCE(sum(restaurant_order.total_amount), 0) FROM public.orders AS restaurant_order
          WHERE restaurant_order.customer_id = v_customer_id
            AND restaurant_order.status <> 'Cancelled'
            AND restaurant_order.payment_status = 'Paid'
        ),
        updated_at = now()
    WHERE customer.id = v_customer_id;
  END IF;

  IF TG_OP IN ('INSERT', 'UPDATE')
     AND NEW.customer_id IS NOT NULL
     AND (TG_OP = 'INSERT' OR NEW.customer_id IS DISTINCT FROM OLD.customer_id) THEN
    v_customer_id := NEW.customer_id;
    UPDATE public.customers AS customer
    SET total_orders = (
          SELECT count(*)::integer FROM public.orders AS restaurant_order
          WHERE restaurant_order.customer_id = v_customer_id AND restaurant_order.status <> 'Cancelled'
        ),
        total_spent = (
          SELECT COALESCE(sum(restaurant_order.total_amount), 0) FROM public.orders AS restaurant_order
          WHERE restaurant_order.customer_id = v_customer_id
            AND restaurant_order.status <> 'Cancelled'
            AND restaurant_order.payment_status = 'Paid'
        ),
        updated_at = now()
    WHERE customer.id = v_customer_id;
  END IF;

  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.enforce_inventory_staff_permissions()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  IF public.current_staff_role() IS DISTINCT FROM 'admin'
     AND public.current_staff_role() IS DISTINCT FROM 'kitchen' THEN
    RAISE EXCEPTION 'Only administrators and kitchen/inventory staff can change stock.';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_inventory_staff_permissions() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS enforce_inventory_staff_permissions_before_write ON public.inventory;
CREATE TRIGGER enforce_inventory_staff_permissions_before_write
BEFORE INSERT OR UPDATE OR DELETE ON public.inventory
FOR EACH ROW EXECUTE FUNCTION public.enforce_inventory_staff_permissions();

CREATE OR REPLACE FUNCTION public.enforce_inventory_transaction_staff_permissions()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  IF public.current_staff_role() IS DISTINCT FROM 'admin'
     AND public.current_staff_role() IS DISTINCT FROM 'kitchen' THEN
    RAISE EXCEPTION 'Only administrators and kitchen/inventory staff can record stock transactions.';
  END IF;
  NEW.created_by := auth.uid();
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_inventory_transaction_staff_permissions() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS enforce_inventory_transaction_staff_permissions_before_insert ON public.inventory_transactions;
CREATE TRIGGER enforce_inventory_transaction_staff_permissions_before_insert
BEFORE INSERT ON public.inventory_transactions
FOR EACH ROW EXECUTE FUNCTION public.enforce_inventory_transaction_staff_permissions();

CREATE OR REPLACE FUNCTION public.enforce_recipe_staff_permissions()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  IF public.current_staff_role() IS DISTINCT FROM 'admin'
     AND public.current_staff_role() IS DISTINCT FROM 'kitchen' THEN
    RAISE EXCEPTION 'Only administrators and kitchen/inventory staff can edit recipes.';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.refresh_customer_order_totals() FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.enforce_recipe_staff_permissions() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS enforce_recipe_staff_permissions_before_write ON public.recipe_items;
CREATE TRIGGER enforce_recipe_staff_permissions_before_write
BEFORE INSERT OR UPDATE OR DELETE ON public.recipe_items
FOR EACH ROW EXECUTE FUNCTION public.enforce_recipe_staff_permissions();

-- Menu photos remain public to read, but only administrators can upload them.
DROP POLICY IF EXISTS "Authenticated users can upload menu item photos" ON storage.objects;
CREATE POLICY "Administrators can upload menu item photos"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'product-images' AND (SELECT public.current_staff_role()) = 'admin');
