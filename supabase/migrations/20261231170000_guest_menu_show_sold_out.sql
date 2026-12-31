BEGIN;

CREATE OR REPLACE FUNCTION public.guest_menu_for_qr(p_qr_token uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_table public.restaurant_tables; v_items jsonb;
BEGIN
  SELECT * INTO v_table FROM public.restaurant_tables WHERE qr_token = p_qr_token;
  IF NOT FOUND THEN RAISE EXCEPTION 'This table QR code is not valid.'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.restaurants WHERE id = v_table.restaurant_id AND is_active) THEN
    RAISE EXCEPTION 'This restaurant is currently unavailable.';
  END IF;
  SELECT COALESCE(jsonb_agg(to_jsonb(m) - 'restaurant_id' ORDER BY m.category, m.name), '[]'::jsonb)
  INTO v_items FROM public.menu_items m
  WHERE m.restaurant_id = v_table.restaurant_id;
  RETURN jsonb_build_object('table', jsonb_build_object('id', v_table.id, 'name', v_table.table_number), 'items', v_items);
END;
$$;

NOTIFY pgrst, 'reload schema';

COMMIT;