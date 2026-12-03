-- A guest may append items to the active table-session order while it is
-- Pending or Preparing. Keep validating menu availability, prices, add-ons,
-- and active visit ownership before accepting each inserted order item.
CREATE OR REPLACE FUNCTION public.enforce_waiter_order_item_prices()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
  v_role text := public.current_staff_role(); v_order public.orders; v_menu public.menu_items;
  v_deal public.menu_deals; v_bundle_quantity integer; v_variant text; v_expected_name text; v_expected_price numeric;
  v_modifier_price numeric; v_modifier_summary text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF v_role = 'admin' THEN RETURN OLD; END IF;
    IF v_role = 'cashier' THEN
      SELECT * INTO v_order FROM public.orders WHERE id = OLD.order_id;
      IF v_order.created_by = auth.uid() AND v_order.status = 'Preparing' AND v_order.payment_status = 'Paid' THEN RETURN OLD; END IF;
      RAISE EXCEPTION 'Cashiers can remove items only while cleaning up their own new POS order.';
    END IF;
    RAISE EXCEPTION 'Only administrators can change saved order items.';
  END IF;
  IF v_role = 'admin' THEN RETURN NEW; END IF;

  SELECT * INTO v_order FROM public.orders WHERE id = NEW.order_id;
  IF NEW.deal_id IS NOT NULL THEN
    SELECT * INTO v_deal FROM public.menu_deals WHERE id = NEW.deal_id AND is_available;
    SELECT * INTO v_menu FROM public.menu_items WHERE id = NEW.menu_item_id AND is_available;
    SELECT quantity INTO v_bundle_quantity FROM public.menu_deal_items WHERE deal_id = NEW.deal_id AND menu_item_id = NEW.menu_item_id;
    IF NOT FOUND OR v_deal.id IS NULL OR v_menu.id IS NULL OR v_bundle_quantity IS NULL
       OR NEW.quantity < v_bundle_quantity OR mod(NEW.quantity, v_bundle_quantity) <> 0
       OR NEW.item_name IS DISTINCT FROM v_deal.name || ' · ' || v_menu.name THEN
      RAISE EXCEPTION 'This deal or one of its items is no longer available.';
    END IF;
    v_expected_price := round(v_menu.price * (100 - v_deal.discount_percentage) / 100, 2);
    IF NEW.unit_price IS DISTINCT FROM v_expected_price OR NEW.total_price IS DISTINCT FROM v_expected_price * NEW.quantity THEN
      RAISE EXCEPTION 'Deal item prices must match the current deal price.';
    END IF;
    IF v_role IS NULL AND auth.role() IN ('anon', 'service_role') AND TG_OP = 'INSERT' THEN
      IF v_order.status IN ('Pending', 'Preparing') AND v_order.payment_status = 'Unpaid' AND v_order.order_type = 'Dine In'
         AND v_order.created_by IS NULL AND v_order.restaurant_table_id IS NOT NULL AND v_order.table_session_id IS NOT NULL
         AND EXISTS (SELECT 1 FROM public.table_sessions AS visit WHERE visit.id = v_order.table_session_id AND visit.status = 'active') THEN RETURN NEW; END IF;
      RAISE EXCEPTION 'Invalid guest order item.';
    ELSIF v_role = 'waiter' THEN
      IF v_order.created_by = auth.uid() AND v_order.status = 'Pending' AND v_order.payment_status = 'Unpaid' THEN RETURN NEW; END IF;
      RAISE EXCEPTION 'Waiters can add items only to their own unpaid pending order.';
    ELSIF v_role = 'cashier' THEN
      IF v_order.created_by = auth.uid() AND v_order.status = 'Preparing' AND v_order.payment_status = 'Paid' THEN RETURN NEW; END IF;
      RAISE EXCEPTION 'Cashiers can add items only while creating their own POS order.';
    END IF;
    RAISE EXCEPTION 'This staff role is not allowed to add deal items.';
  END IF;

  IF v_role IS NULL AND auth.role() IN ('anon', 'service_role') AND TG_OP = 'INSERT' THEN
    SELECT * INTO v_menu FROM public.menu_items WHERE id = NEW.menu_item_id;
    IF v_order.status IN ('Pending', 'Preparing') AND v_order.payment_status = 'Unpaid' AND v_order.order_type = 'Dine In'
       AND v_order.created_by IS NULL AND v_order.restaurant_table_id IS NOT NULL AND v_order.table_session_id IS NOT NULL
       AND EXISTS (SELECT 1 FROM public.table_sessions AS visit WHERE visit.id = v_order.table_session_id AND visit.status = 'active') AND v_menu.is_available THEN
      v_variant := COALESCE(substring(NEW.item_name FROM '\((Small|Medium|Large|XL)\)'), '');
      v_expected_name := v_menu.name; v_expected_price := v_menu.price;
      CASE v_variant
        WHEN '' THEN NULL;
        WHEN 'Small' THEN v_expected_name := v_menu.name || ' (Small)';
        WHEN 'Medium' THEN v_expected_price := v_menu.price_medium; v_expected_name := v_menu.name || ' (Medium)';
        WHEN 'Large' THEN v_expected_price := v_menu.price_large; v_expected_name := v_menu.name || ' (Large)';
        WHEN 'XL' THEN v_expected_price := v_menu.price_xl; v_expected_name := v_menu.name || ' (XL)';
      END CASE;
      v_expected_price := round(v_expected_price * (100 - v_menu.discount_percentage) / 100, 2);
      SELECT additional_price, option_summary INTO v_modifier_price, v_modifier_summary FROM public.resolve_menu_item_modifiers(v_menu.id, NEW.modifier_option_ids);
      v_expected_price := v_expected_price + v_modifier_price;
      IF v_modifier_summary IS NOT NULL THEN v_expected_name := v_menu.name || ' · ' || v_modifier_summary || CASE WHEN v_variant = '' THEN '' ELSE ' (' || v_variant || ')' END; END IF;
      IF NEW.item_name IS DISTINCT FROM v_expected_name OR NEW.unit_price IS DISTINCT FROM v_expected_price OR NEW.total_price IS DISTINCT FROM v_expected_price * NEW.quantity THEN RAISE EXCEPTION 'Order item prices must match the current menu price after discount.'; END IF;
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Invalid guest order item.';
  END IF;
  IF v_role NOT IN ('waiter', 'cashier') THEN RAISE EXCEPTION 'Only administrators can change saved order items.'; END IF;
  SELECT * INTO v_menu FROM public.menu_items WHERE id = NEW.menu_item_id;
  IF NOT FOUND OR NOT v_menu.is_available THEN RAISE EXCEPTION 'This menu item is not available.'; END IF;
  IF v_role = 'waiter' THEN
    IF v_order.created_by IS DISTINCT FROM auth.uid() OR v_order.status <> 'Pending' OR v_order.payment_status <> 'Unpaid' THEN RAISE EXCEPTION 'Waiters can add items only to their own unpaid pending order.'; END IF;
  ELSIF v_order.created_by IS DISTINCT FROM auth.uid() OR v_order.status <> 'Preparing' OR v_order.payment_status <> 'Paid' THEN RAISE EXCEPTION 'Cashiers can add items only while creating their own POS order.';
  END IF;
  v_variant := COALESCE(substring(NEW.item_name FROM '\((Small|Medium|Large|XL)\)'), '');
  v_expected_name := v_menu.name; v_expected_price := v_menu.price;
  CASE v_variant
    WHEN '' THEN NULL;
    WHEN 'Small' THEN v_expected_name := v_menu.name || ' (Small)';
    WHEN 'Medium' THEN v_expected_price := v_menu.price_medium; v_expected_name := v_menu.name || ' (Medium)';
    WHEN 'Large' THEN v_expected_price := v_menu.price_large; v_expected_name := v_menu.name || ' (Large)';
    WHEN 'XL' THEN v_expected_price := v_menu.price_xl; v_expected_name := v_menu.name || ' (XL)';
  END CASE;
  v_expected_price := round(v_expected_price * (100 - v_menu.discount_percentage) / 100, 2);
  SELECT additional_price, option_summary INTO v_modifier_price, v_modifier_summary FROM public.resolve_menu_item_modifiers(v_menu.id, NEW.modifier_option_ids);
  v_expected_price := v_expected_price + v_modifier_price;
  IF v_modifier_summary IS NOT NULL THEN v_expected_name := v_menu.name || ' · ' || v_modifier_summary || CASE WHEN v_variant = '' THEN '' ELSE ' (' || v_variant || ')' END; END IF;
  IF NEW.item_name IS DISTINCT FROM v_expected_name OR NEW.unit_price IS DISTINCT FROM v_expected_price OR NEW.total_price IS DISTINCT FROM v_expected_price * NEW.quantity THEN RAISE EXCEPTION 'Order item prices must match the current menu price after discount.'; END IF;
  RETURN NEW;
END;
$$;

NOTIFY pgrst, 'reload schema';
