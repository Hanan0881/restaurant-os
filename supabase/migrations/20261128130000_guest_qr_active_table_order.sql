CREATE OR REPLACE FUNCTION public.guest_active_table_order(p_qr_token uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_table_id bigint;
  v_order public.orders;
BEGIN
  SELECT id INTO v_table_id
  FROM public.restaurant_tables
  WHERE qr_token = p_qr_token;
  IF v_table_id IS NULL THEN
    RAISE EXCEPTION 'This table QR code is not valid.';
  END IF;

  SELECT * INTO v_order
  FROM public.orders
  WHERE restaurant_table_id = v_table_id
    AND status IN ('Pending', 'Preparing', 'Ready')
  ORDER BY created_at DESC, id DESC
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  RETURN jsonb_build_object(
    'order_number', v_order.order_number,
    'status', v_order.status,
    'created_at', v_order.created_at,
    'estimated_minutes', v_order.estimated_minutes,
    'ready_at', v_order.ready_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.guest_active_table_order(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.guest_active_table_order(uuid) TO service_role;

NOTIFY pgrst, 'reload schema';
