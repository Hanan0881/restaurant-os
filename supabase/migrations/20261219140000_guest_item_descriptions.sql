-- Review and apply separately. QR descriptions are appended after existing price validation.
CREATE OR REPLACE FUNCTION public.append_guest_item_description()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE v_note text;
BEGIN
  IF auth.role() = 'service_role' THEN
    v_note := nullif(btrim(current_setting('restaurant_os.guest_item_description', true)), '');
    IF v_note IS NOT NULL THEN
      NEW.item_name := NEW.item_name || ' · Description: ' || left(v_note, 250);
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

-- PostgreSQL runs same-event triggers alphabetically, after the price validator.
CREATE TRIGGER zz_append_guest_item_description
BEFORE INSERT ON public.order_items
FOR EACH ROW EXECUTE FUNCTION public.append_guest_item_description();

CREATE OR REPLACE FUNCTION public.place_guest_qr_order_with_descriptions(
  p_qr_token uuid, p_session_token uuid, p_items jsonb,
  p_latitude double precision, p_longitude double precision
)
RETURNS TABLE(order_id bigint, order_number text, total numeric, status text, merged boolean, created_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_line jsonb; v_note text; v_result record; v_first boolean := true; v_merged boolean;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Guest orders must be processed by the restaurant server.'; END IF;
  IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR jsonb_array_length(p_items) NOT BETWEEN 1 AND 30 THEN
    RAISE EXCEPTION 'Add between 1 and 30 menu items.';
  END IF;
  FOR v_line IN SELECT value FROM jsonb_array_elements(p_items) LOOP
    v_note := btrim(coalesce(v_line->>'guest_description', ''));
    IF char_length(v_note) > 250 THEN RAISE EXCEPTION 'Description must be at most 250 characters.'; END IF;
    PERFORM set_config('restaurant_os.guest_item_description', v_note, true);
    SELECT * INTO v_result FROM public.place_guest_qr_order_for_session(
      p_qr_token, p_session_token, jsonb_build_array(v_line - 'guest_description'), p_latitude, p_longitude
    );
    IF v_first THEN v_merged := v_result.merged; v_first := false; END IF;
  END LOOP;
  PERFORM set_config('restaurant_os.guest_item_description', '', true);
  RETURN QUERY SELECT v_result.order_id::bigint, v_result.order_number::text, v_result.total::numeric,
    v_result.status::text, v_merged, v_result.created_at::timestamptz;
END;
$$;
REVOKE ALL ON FUNCTION public.place_guest_qr_order_with_descriptions(uuid,uuid,jsonb,double precision,double precision) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.place_guest_qr_order_with_descriptions(uuid,uuid,jsonb,double precision,double precision) TO service_role;
NOTIFY pgrst, 'reload schema';
