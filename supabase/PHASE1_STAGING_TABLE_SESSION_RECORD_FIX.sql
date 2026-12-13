-- Staging repair: safely validate guest_requests and table_sessions separately.
-- Run only on restaurant-os-staging (aqnkooaumbmrvrstdvey).
-- This replaces a SECURITY DEFINER trigger function; it preserves the current
-- tenant checks and avoids reading fields absent from table_sessions rows.

CREATE OR REPLACE FUNCTION public.tenant_fill_and_validate()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_expected uuid; v_related uuid; v_creator_restaurant_id uuid; v_creator_is_super_admin boolean;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF (SELECT auth.uid()) IS NOT NULL
       AND OLD.restaurant_id IS DISTINCT FROM public.current_restaurant_id() THEN
      RAISE EXCEPTION 'Cross-restaurant data access is not allowed.';
    END IF;
    RETURN OLD;
  END IF;
  v_expected := NEW.restaurant_id;
  IF TG_TABLE_NAME = 'orders' THEN
    IF NEW.restaurant_table_id IS NOT NULL THEN
      SELECT restaurant_id INTO v_related FROM public.restaurant_tables WHERE id = NEW.restaurant_table_id;
      IF v_related IS NULL OR (v_expected IS NOT NULL AND v_expected <> v_related) THEN RAISE EXCEPTION 'Order table belongs to another restaurant.'; END IF;
      v_expected := v_related;
    END IF;
    IF NEW.table_session_id IS NOT NULL THEN
      SELECT restaurant_id INTO v_related FROM public.table_sessions
      WHERE id = NEW.table_session_id AND restaurant_table_id = NEW.restaurant_table_id;
      IF v_related IS NULL OR (v_expected IS NOT NULL AND v_expected <> v_related) THEN RAISE EXCEPTION 'Table visit belongs to another restaurant or table.'; END IF;
      v_expected := v_related;
    END IF;
    IF NEW.customer_id IS NOT NULL THEN
      PERFORM 1 FROM public.customers WHERE id = NEW.customer_id AND restaurant_id = v_expected;
      IF NOT FOUND THEN RAISE EXCEPTION 'Customer belongs to another restaurant.'; END IF;
    END IF;
    IF TG_OP = 'UPDATE' AND NEW.created_by IS DISTINCT FROM OLD.created_by AND NEW.created_by IS NULL THEN
      RAISE EXCEPTION 'Order creator attribution cannot be cleared after order creation.';
    END IF;
    IF NEW.created_by IS NOT NULL THEN
      SELECT staff.restaurant_id, staff.is_super_admin
      INTO v_creator_restaurant_id, v_creator_is_super_admin
      FROM public.staff_members AS staff WHERE staff.user_id = NEW.created_by;
      IF NOT FOUND THEN
        IF TG_OP = 'INSERT' OR NEW.created_by IS DISTINCT FROM OLD.created_by THEN
          RAISE EXCEPTION 'A new or changed order creator must be an assigned restaurant staff login.';
        END IF;
        -- Existing orphaned attribution is immutable historical data.
      ELSIF v_creator_restaurant_id IS DISTINCT FROM v_expected
         AND NOT (v_creator_is_super_admin AND v_expected = public.current_restaurant_id()) THEN
        RAISE EXCEPTION 'Order creator belongs to another restaurant.';
      END IF;
    END IF;
  ELSIF TG_TABLE_NAME = 'order_items' THEN
    SELECT restaurant_id INTO v_related FROM public.orders WHERE id = NEW.order_id;
    IF v_related IS NULL OR (v_expected IS NOT NULL AND v_expected <> v_related) THEN RAISE EXCEPTION 'Order item belongs to another restaurant.'; END IF;
    v_expected := v_related;
    IF NEW.menu_item_id IS NOT NULL THEN
      PERFORM 1 FROM public.menu_items WHERE id = NEW.menu_item_id AND restaurant_id = v_expected;
      IF NOT FOUND THEN RAISE EXCEPTION 'Menu item belongs to another restaurant.'; END IF;
      IF EXISTS (
        SELECT 1
        FROM unnest(COALESCE(NEW.modifier_option_ids, '{}'::bigint[])) selected(option_id)
        LEFT JOIN public.menu_item_modifier_options option_row ON option_row.id = selected.option_id
        LEFT JOIN public.menu_item_modifier_groups grp ON grp.id = option_row.group_id
        WHERE option_row.id IS NOT NULL
          AND (grp.restaurant_id IS DISTINCT FROM v_expected OR grp.menu_item_id IS DISTINCT FROM NEW.menu_item_id)
      ) THEN RAISE EXCEPTION 'Modifier choice belongs to another restaurant or menu item.'; END IF;
    END IF;
    IF NEW.deal_id IS NOT NULL THEN
      PERFORM 1 FROM public.menu_deals WHERE id = NEW.deal_id AND restaurant_id = v_expected;
      IF NOT FOUND THEN RAISE EXCEPTION 'Deal belongs to another restaurant.'; END IF;
    END IF;
  ELSIF TG_TABLE_NAME = 'guest_requests' THEN
    SELECT restaurant_id INTO v_related FROM public.restaurant_tables WHERE id = NEW.restaurant_table_id;
    IF v_related IS NULL OR (v_expected IS NOT NULL AND v_expected <> v_related) THEN RAISE EXCEPTION 'Table belongs to another restaurant.'; END IF;
    v_expected := v_related;
    IF NEW.table_session_id IS NOT NULL THEN
      PERFORM 1 FROM public.table_sessions
      WHERE id = NEW.table_session_id AND restaurant_id = v_expected AND restaurant_table_id = NEW.restaurant_table_id;
      IF NOT FOUND THEN RAISE EXCEPTION 'Table visit belongs to another restaurant or table.'; END IF;
    END IF;
    IF NEW.handled_by IS NOT NULL AND NOT EXISTS (
         SELECT 1 FROM public.staff_members AS handler
         WHERE handler.user_id = NEW.handled_by
           AND (handler.restaurant_id = v_expected OR (handler.is_super_admin AND v_expected = public.current_restaurant_id()))
       ) THEN
      RAISE EXCEPTION 'Guest request handler belongs to another restaurant.';
    END IF;
  ELSIF TG_TABLE_NAME = 'table_sessions' THEN
    SELECT restaurant_id INTO v_related FROM public.restaurant_tables WHERE id = NEW.restaurant_table_id;
    IF v_related IS NULL OR (v_expected IS NOT NULL AND v_expected <> v_related) THEN RAISE EXCEPTION 'Table belongs to another restaurant.'; END IF;
    v_expected := v_related;
  ELSIF TG_TABLE_NAME = 'menu_deal_items' THEN
    SELECT restaurant_id INTO v_related FROM public.menu_deals WHERE id = NEW.deal_id;
    IF v_related IS NULL OR (v_expected IS NOT NULL AND v_expected <> v_related) THEN RAISE EXCEPTION 'Deal belongs to another restaurant.'; END IF;
    v_expected := v_related;
    PERFORM 1 FROM public.menu_items WHERE id = NEW.menu_item_id AND restaurant_id = v_expected;
    IF NOT FOUND THEN RAISE EXCEPTION 'Deal item belongs to another restaurant.'; END IF;
  ELSIF TG_TABLE_NAME = 'menu_item_modifier_groups' THEN
    SELECT restaurant_id INTO v_related FROM public.menu_items WHERE id = NEW.menu_item_id;
    IF v_related IS NULL OR (v_expected IS NOT NULL AND v_expected <> v_related) THEN RAISE EXCEPTION 'Menu item belongs to another restaurant.'; END IF;
    v_expected := v_related;
  ELSIF TG_TABLE_NAME = 'menu_item_modifier_options' THEN
    SELECT restaurant_id INTO v_related FROM public.menu_item_modifier_groups WHERE id = NEW.group_id;
    IF v_related IS NULL OR (v_expected IS NOT NULL AND v_expected <> v_related) THEN RAISE EXCEPTION 'Modifier group belongs to another restaurant.'; END IF;
    v_expected := v_related;
  ELSIF TG_TABLE_NAME = 'inventory_transactions' THEN
    IF NEW.inventory_item_id IS NOT NULL THEN
      SELECT restaurant_id INTO v_related FROM public.inventory WHERE id = NEW.inventory_item_id;
      IF v_related IS NULL OR (v_expected IS NOT NULL AND v_expected <> v_related) THEN RAISE EXCEPTION 'Inventory item belongs to another restaurant.'; END IF;
      v_expected := v_related;
    END IF;
    IF NEW.order_id IS NOT NULL THEN
      SELECT restaurant_id INTO v_related FROM public.orders WHERE id = NEW.order_id;
      IF v_related IS NULL OR (v_expected IS NOT NULL AND v_expected <> v_related) THEN RAISE EXCEPTION 'Order belongs to another restaurant.'; END IF;
      v_expected := v_related;
    END IF;
  ELSIF TG_TABLE_NAME = 'staff_activity' THEN
    IF NEW.actor_user_id IS NOT NULL THEN
      SELECT restaurant_id INTO v_related FROM public.staff_members WHERE user_id = NEW.actor_user_id;
      IF v_expected IS NOT NULL AND v_related IS NOT NULL AND v_expected <> v_related
         AND NOT EXISTS (
           SELECT 1 FROM public.staff_members AS actor
           WHERE actor.user_id = NEW.actor_user_id AND actor.is_super_admin
             AND v_expected = public.current_restaurant_id()
         ) THEN
        RAISE EXCEPTION 'Activity actor belongs to another restaurant.';
      END IF;
      v_expected := COALESCE(v_expected, v_related);
    END IF;
    IF v_expected IS NULL AND NEW.entity_type = 'order' THEN
      SELECT restaurant_id INTO v_expected FROM public.orders WHERE id = NULLIF(NEW.entity_id, '')::bigint;
    ELSIF v_expected IS NULL AND NEW.entity_type = 'inventory' THEN
      SELECT restaurant_id INTO v_expected FROM public.inventory WHERE id = NULLIF(NEW.entity_id, '')::bigint;
    END IF;
  ELSIF TG_TABLE_NAME = 'recipe_items' THEN
    IF NEW.menu_item_id IS NOT NULL THEN SELECT restaurant_id INTO v_related FROM public.menu_items WHERE id = NEW.menu_item_id; END IF;
    IF NEW.inventory_item_id IS NOT NULL THEN
      SELECT restaurant_id INTO v_expected FROM public.inventory WHERE id = NEW.inventory_item_id;
      IF v_related IS NOT NULL AND v_expected <> v_related THEN RAISE EXCEPTION 'Recipe references items from different restaurants.'; END IF;
      v_related := v_expected;
    END IF;
    IF v_related IS NULL OR (NEW.restaurant_id IS NOT NULL AND NEW.restaurant_id <> v_related) THEN RAISE EXCEPTION 'Recipe item belongs to another restaurant.'; END IF;
    v_expected := v_related;
  END IF;

  v_expected := COALESCE(v_expected, public.current_restaurant_id());
  IF v_expected IS NULL THEN RAISE EXCEPTION 'A restaurant tenant is required for this record.'; END IF;
  IF NEW.restaurant_id IS NOT NULL AND NEW.restaurant_id <> v_expected THEN RAISE EXCEPTION 'Cross-restaurant data access is not allowed.'; END IF;
  IF (SELECT auth.uid()) IS NOT NULL
     AND v_expected IS DISTINCT FROM public.current_restaurant_id() THEN
    RAISE EXCEPTION 'Cross-restaurant data access is not allowed.';
  END IF;
  NEW.restaurant_id := v_expected;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.tenant_fill_and_validate() FROM PUBLIC, anon, authenticated;
