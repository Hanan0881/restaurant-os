-- Modifier groups are optional choices. The `required` field is retained as
-- saved menu metadata, but it must not prevent the base item being ordered.
CREATE OR REPLACE FUNCTION public.resolve_menu_item_modifiers(p_menu_item_id bigint, p_option_ids bigint[])
RETURNS TABLE(additional_price numeric, option_summary text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_ids bigint[] := COALESCE(p_option_ids, '{}'::bigint[]);
  v_group record;
BEGIN
  IF cardinality(v_ids) <> (SELECT count(DISTINCT option_id) FROM unnest(v_ids) AS selected(option_id)) THEN
    RAISE EXCEPTION 'A menu choice was selected more than once.';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM unnest(v_ids) AS chosen(id)
    LEFT JOIN public.menu_item_modifier_options AS option_row ON option_row.id = chosen.id
    LEFT JOIN public.menu_item_modifier_groups AS grp ON grp.id = option_row.group_id
    WHERE option_row.id IS NULL OR grp.menu_item_id <> p_menu_item_id
  ) THEN
    RAISE EXCEPTION 'A selected choice does not belong to this menu item.';
  END IF;
  FOR v_group IN SELECT id, selection_mode FROM public.menu_item_modifier_groups WHERE menu_item_id = p_menu_item_id LOOP
    IF v_group.selection_mode = 'single' AND (
      SELECT count(*)
      FROM public.menu_item_modifier_options AS option_row
      WHERE option_row.group_id = v_group.id AND option_row.id = ANY(v_ids)
    ) > 1 THEN
      RAISE EXCEPTION 'Choose only one option for this item.';
    END IF;
  END LOOP;
  RETURN QUERY
  SELECT COALESCE(sum(option_row.price_delta), 0), string_agg(option_row.name, ', ' ORDER BY grp.sort_order, option_row.sort_order)
  FROM public.menu_item_modifier_options AS option_row
  JOIN public.menu_item_modifier_groups AS grp ON grp.id = option_row.group_id
  WHERE option_row.id = ANY(v_ids) AND grp.menu_item_id = p_menu_item_id;
END;
$$;

REVOKE ALL ON FUNCTION public.resolve_menu_item_modifiers(bigint, bigint[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.resolve_menu_item_modifiers(bigint, bigint[]) TO authenticated, service_role;
NOTIFY pgrst, 'reload schema';
