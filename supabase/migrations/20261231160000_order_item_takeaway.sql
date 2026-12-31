BEGIN;

ALTER TABLE public.order_items
  ADD COLUMN IF NOT EXISTS is_takeaway boolean NOT NULL DEFAULT false;

-- Waiter function ka jo version abhi database mein chal raha hai, usi mein takeaway flag jodna.
DO $do$
DECLARE
  v_def text;
  v_new text;
BEGIN
  SELECT pg_get_functiondef('public.create_waiter_dine_in_order(bigint, text, text, jsonb)'::regprocedure) INTO v_def;
  IF position('is_takeaway' in v_def) > 0 THEN RETURN; END IF;

  v_new := regexp_replace(v_def, 'INSERT INTO public\.order_items\(order_id, menu_item_id, deal_id,', 'INSERT INTO public.order_items(is_takeaway, order_id, menu_item_id, deal_id,');
  IF v_new = v_def THEN RAISE EXCEPTION 'Deal wala insert nahi mila'; END IF;
  v_def := v_new;

  v_new := regexp_replace(v_def, 'VALUES\(v_new_order_id, v_component\.item_id', 'VALUES(COALESCE((v_line->>''is_takeaway'')::boolean, false), v_new_order_id, v_component.item_id');
  IF v_new = v_def THEN RAISE EXCEPTION 'Deal VALUES nahi mila'; END IF;
  v_def := v_new;

  v_new := regexp_replace(v_def, 'INSERT INTO public\.order_items\(order_id, menu_item_id, modifier_option_ids,', 'INSERT INTO public.order_items(is_takeaway, order_id, menu_item_id, modifier_option_ids,');
  IF v_new = v_def THEN RAISE EXCEPTION 'Item wala insert nahi mila'; END IF;
  v_def := v_new;

  v_new := regexp_replace(v_def, 'VALUES\(v_new_order_id, v_menu_item_id, v_option_ids,', 'VALUES(COALESCE((v_line->>''is_takeaway'')::boolean, false), v_new_order_id, v_menu_item_id, v_option_ids,');
  IF v_new = v_def THEN RAISE EXCEPTION 'Item VALUES nahi mila'; END IF;

  EXECUTE v_new;
END
$do$;

DROP FUNCTION IF EXISTS public.kitchen_order_items_for_app();
CREATE FUNCTION public.kitchen_order_items_for_app()
RETURNS TABLE (id bigint, order_id bigint, menu_item_id bigint, item_name text, quantity integer, is_takeaway boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF public.current_staff_role() IS DISTINCT FROM 'kitchen' THEN RAISE EXCEPTION 'This view is only available to kitchen staff.'; END IF;
  RETURN QUERY SELECT item.id, item.order_id, item.menu_item_id, item.item_name, item.quantity, item.is_takeaway
  FROM public.order_items item
  JOIN public.orders o ON o.id = item.order_id AND o.restaurant_id = public.current_restaurant_id()
  WHERE item.restaurant_id = public.current_restaurant_id()
  ORDER BY item.order_id, item.id;
END;
$$;
REVOKE ALL ON FUNCTION public.kitchen_order_items_for_app() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.kitchen_order_items_for_app() TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;