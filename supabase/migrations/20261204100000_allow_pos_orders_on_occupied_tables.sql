-- Waiters can add another POS order to a table that is already occupied.
-- Reserved tables remain unavailable for new dine-in orders.
CREATE OR REPLACE FUNCTION public.create_waiter_dine_in_order(
  p_table_id bigint, p_customer_name text, p_customer_phone text, p_items jsonb
)
RETURNS TABLE (order_id bigint, order_number text, total_amount numeric)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_table_status text; v_line jsonb; v_menu_item_id bigint; v_deal_id bigint; v_size text; v_quantity integer;
  v_item_name text; v_base_name text; v_price numeric; v_menu_price numeric; v_medium numeric; v_large numeric;
  v_xl numeric; v_discount_percentage numeric; v_available boolean; v_component record;
  v_option_ids bigint[]; v_addon numeric; v_mod_summary text;
  v_subtotal numeric := 0; v_new_order_id bigint; v_new_order_number text;
BEGIN
  IF public.current_staff_role() IS DISTINCT FROM 'waiter' THEN RAISE EXCEPTION 'Only a waiter can use waiter order entry.'; END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN RAISE EXCEPTION 'Add at least one menu item to the order.'; END IF;
  SELECT restaurant_table.status INTO v_table_status FROM public.restaurant_tables AS restaurant_table WHERE restaurant_table.id = p_table_id FOR UPDATE;
  IF NOT FOUND OR v_table_status NOT IN ('Available', 'Occupied') THEN RAISE EXCEPTION 'That table is not available for a new order. Refresh the table list and choose an available or occupied table.'; END IF;

  FOR v_line IN SELECT value FROM jsonb_array_elements(p_items) LOOP
    v_quantity := (v_line->>'quantity')::integer;
    IF v_quantity IS NULL OR v_quantity < 1 OR v_quantity > 20 THEN RAISE EXCEPTION 'Each order quantity must be from 1 to 20.'; END IF;
    IF NULLIF(v_line->>'deal_id', '') IS NOT NULL THEN
      v_deal_id := (v_line->>'deal_id')::bigint;
      v_subtotal := v_subtotal + public.menu_deal_total(v_deal_id, v_quantity);
    ELSE
      v_menu_item_id := (v_line->>'menu_item_id')::bigint; v_size := COALESCE(NULLIF(trim(v_line->>'size'), ''), '');
      SELECT menu_item.name, menu_item.price, menu_item.price_medium, menu_item.price_large, menu_item.price_xl, menu_item.discount_percentage, menu_item.is_available
      INTO v_base_name, v_menu_price, v_medium, v_large, v_xl, v_discount_percentage, v_available FROM public.menu_items AS menu_item WHERE menu_item.id = v_menu_item_id;
      IF NOT FOUND OR NOT v_available THEN RAISE EXCEPTION 'A selected menu item is unavailable.'; END IF;
      v_item_name := v_base_name;
      CASE v_size
        WHEN '' THEN v_price := v_menu_price;
        WHEN 'Small' THEN v_price := v_menu_price; v_item_name := v_base_name || ' (Small)';
        WHEN 'Medium' THEN v_price := v_medium; v_item_name := v_base_name || ' (Medium)';
        WHEN 'Large' THEN v_price := v_large; v_item_name := v_base_name || ' (Large)';
        WHEN 'XL' THEN v_price := v_xl; v_item_name := v_base_name || ' (XL)';
        ELSE RAISE EXCEPTION 'Choose a valid menu size.';
      END CASE;
      IF v_price IS NULL OR v_price <= 0 THEN RAISE EXCEPTION 'The selected size is not available for menu item "%".', v_base_name; END IF;
      v_price := round(v_price * (100 - COALESCE(v_discount_percentage, 0)) / 100, 2);
      SELECT COALESCE(array_agg(value::bigint), '{}'::bigint[]) INTO v_option_ids FROM jsonb_array_elements_text(COALESCE(v_line->'modifier_option_ids', '[]'::jsonb));
      SELECT additional_price, option_summary INTO v_addon, v_mod_summary FROM public.resolve_menu_item_modifiers(v_menu_item_id, v_option_ids);
      v_price := v_price + v_addon; v_subtotal := v_subtotal + v_price * v_quantity;
    END IF;
  END LOOP;

  INSERT INTO public.orders AS inserted_order (order_number, customer_name, customer_phone, customer_id, order_type, status, payment_method, payment_status, subtotal, tax, discount, total_amount, restaurant_table_id, created_by)
  VALUES ('POS-WAITER', COALESCE(NULLIF(trim(p_customer_name), ''), 'Walk-in Customer'), NULLIF(trim(p_customer_phone), ''), NULL, 'Dine In', 'Pending', NULL, 'Unpaid', v_subtotal, 0, 0, v_subtotal, p_table_id, auth.uid())
  RETURNING inserted_order.id, inserted_order.order_number INTO v_new_order_id, v_new_order_number;

  FOR v_line IN SELECT value FROM jsonb_array_elements(p_items) LOOP
    v_quantity := (v_line->>'quantity')::integer;
    IF NULLIF(v_line->>'deal_id', '') IS NOT NULL THEN
      v_deal_id := (v_line->>'deal_id')::bigint;
      PERFORM public.menu_deal_total(v_deal_id, v_quantity);
      FOR v_component IN SELECT deal.name AS deal_name, deal.discount_percentage, menu_item.id AS item_id, menu_item.name AS item_name, menu_item.price, deal_item.quantity AS bundle_quantity
        FROM public.menu_deals AS deal JOIN public.menu_deal_items AS deal_item ON deal_item.deal_id = deal.id JOIN public.menu_items AS menu_item ON menu_item.id = deal_item.menu_item_id AND menu_item.is_available
        WHERE deal.id = v_deal_id AND deal.is_available LOOP
        v_price := round(v_component.price * (100 - v_component.discount_percentage) / 100, 2);
        INSERT INTO public.order_items(order_id, menu_item_id, deal_id, item_name, quantity, unit_price, total_price)
        VALUES(v_new_order_id, v_component.item_id, v_deal_id, v_component.deal_name || ' · ' || v_component.item_name, v_component.bundle_quantity * v_quantity, v_price, v_price * v_component.bundle_quantity * v_quantity);
      END LOOP;
    ELSE
      v_menu_item_id := (v_line->>'menu_item_id')::bigint; v_size := COALESCE(NULLIF(trim(v_line->>'size'), ''), '');
      SELECT menu_item.name, menu_item.price, menu_item.price_medium, menu_item.price_large, menu_item.price_xl, menu_item.discount_percentage INTO v_base_name, v_menu_price, v_medium, v_large, v_xl, v_discount_percentage FROM public.menu_items AS menu_item WHERE menu_item.id = v_menu_item_id AND menu_item.is_available;
      IF NOT FOUND THEN RAISE EXCEPTION 'A selected menu item became unavailable while saving the order.'; END IF;
      v_item_name := v_base_name;
      CASE v_size
        WHEN '' THEN v_price := v_menu_price;
        WHEN 'Small' THEN v_price := v_menu_price; v_item_name := v_base_name || ' (Small)';
        WHEN 'Medium' THEN v_price := v_medium; v_item_name := v_base_name || ' (Medium)';
        WHEN 'Large' THEN v_price := v_large; v_item_name := v_base_name || ' (Large)';
        WHEN 'XL' THEN v_price := v_xl; v_item_name := v_base_name || ' (XL)';
        ELSE RAISE EXCEPTION 'Choose a valid menu size.';
      END CASE;
      IF v_price IS NULL OR v_price <= 0 THEN RAISE EXCEPTION 'The selected size is not available for menu item "%".', v_base_name; END IF;
      v_price := round(v_price * (100 - COALESCE(v_discount_percentage, 0)) / 100, 2);
      SELECT COALESCE(array_agg(value::bigint), '{}'::bigint[]) INTO v_option_ids FROM jsonb_array_elements_text(COALESCE(v_line->'modifier_option_ids', '[]'::jsonb));
      SELECT additional_price, option_summary INTO v_addon, v_mod_summary FROM public.resolve_menu_item_modifiers(v_menu_item_id, v_option_ids);
      v_price := v_price + v_addon;
      IF v_mod_summary IS NOT NULL THEN v_item_name := v_base_name || ' · ' || v_mod_summary || CASE WHEN v_size = '' THEN '' ELSE ' (' || v_size || ')' END; END IF;
      INSERT INTO public.order_items(order_id, menu_item_id, modifier_option_ids, item_name, quantity, unit_price, total_price) VALUES(v_new_order_id, v_menu_item_id, v_option_ids, v_item_name, v_quantity, v_price, v_price * v_quantity);
    END IF;
  END LOOP;
  UPDATE public.orders SET status = 'Preparing', updated_at = now() WHERE id = v_new_order_id;
  RETURN QUERY SELECT v_new_order_id, v_new_order_number, v_subtotal;
END;
$$;

REVOKE ALL ON FUNCTION public.create_waiter_dine_in_order(bigint, text, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_waiter_dine_in_order(bigint, text, text, jsonb) TO authenticated;
NOTIFY pgrst, 'reload schema';
