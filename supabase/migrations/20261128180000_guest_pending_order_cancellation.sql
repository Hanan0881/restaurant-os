-- Permit cancellation of a guest QR order only before staff approval.
CREATE OR REPLACE FUNCTION public.enforce_staff_order_permissions()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE v_role text := public.current_staff_role();
BEGIN
  IF v_role IS NULL THEN
    IF auth.role() IN ('anon', 'service_role') AND TG_OP = 'INSERT'
       AND NEW.order_type = 'Dine In' AND NEW.status = 'Pending'
       AND NEW.payment_status = 'Unpaid' AND NEW.payment_method IS NULL
       AND NEW.customer_id IS NULL AND NEW.restaurant_table_id IS NOT NULL
       AND NEW.created_by IS NULL THEN RETURN NEW; END IF;
    IF auth.role() = 'service_role' AND TG_OP = 'UPDATE'
       AND OLD.order_type = 'Dine In' AND OLD.status = 'Pending'
       AND OLD.payment_status = 'Unpaid' AND OLD.created_by IS NULL
       AND NEW.status = 'Cancelled'
       AND (to_jsonb(NEW) - ARRAY['status', 'updated_at']) IS NOT DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'updated_at']) THEN RETURN NEW; END IF;
    RAISE EXCEPTION 'This login has no restaurant role.';
  END IF;

  IF v_role = 'admin' THEN
    IF TG_OP = 'INSERT' AND NEW.created_by IS NULL THEN NEW.created_by := auth.uid(); END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' AND v_role = 'waiter' THEN
    IF NEW.created_by IS DISTINCT FROM auth.uid() OR NEW.order_type <> 'Dine In'
       OR NEW.status <> 'Pending' OR NEW.payment_status <> 'Unpaid'
       OR NEW.payment_method IS NOT NULL OR NEW.customer_id IS NOT NULL
       OR NEW.restaurant_table_id IS NULL THEN RAISE EXCEPTION 'Waiters can create only unpaid dine-in POS orders for an available table.'; END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND v_role = 'waiter' THEN
    IF OLD.order_type = 'Dine In' AND OLD.status = 'Pending'
       AND (OLD.created_by IS NULL OR OLD.created_by = auth.uid())
       AND NEW.status = 'Preparing'
       AND (to_jsonb(NEW) - ARRAY['status', 'updated_at']) IS NOT DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'updated_at']) THEN RETURN NEW; END IF;
    RAISE EXCEPTION 'Waiters can only send their own POS order or a new QR order to the kitchen.';
  END IF;
  IF TG_OP = 'UPDATE' AND v_role = 'cashier' THEN
    IF NEW.payment_status IN ('Paid', 'Unpaid')
       AND (to_jsonb(NEW) - ARRAY['payment_status', 'updated_at']) IS NOT DISTINCT FROM (to_jsonb(OLD) - ARRAY['payment_status', 'updated_at']) THEN RETURN NEW; END IF;
    RAISE EXCEPTION 'Cashiers can only change payment status to Paid or Unpaid.';
  END IF;
  IF TG_OP = 'UPDATE' AND v_role = 'kitchen' THEN
    IF (to_jsonb(NEW) - ARRAY['status', 'updated_at']) IS NOT DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'updated_at'])
       AND NEW.status IN ('Preparing', 'Ready', 'Completed') THEN RETURN NEW; END IF;
    IF OLD.status = 'Preparing' AND NEW.status = 'Preparing'
       AND (to_jsonb(NEW) - ARRAY['estimated_minutes', 'ready_at', 'updated_at']) IS NOT DISTINCT FROM (to_jsonb(OLD) - ARRAY['estimated_minutes', 'ready_at', 'updated_at']) THEN RETURN NEW; END IF;
    RAISE EXCEPTION 'Kitchen staff can update order status or set a prep timer for an order being prepared.';
  END IF;
  RAISE EXCEPTION 'This staff role is not allowed to perform that order action.';
END;
$$;

CREATE OR REPLACE FUNCTION public.guest_active_table_order(p_qr_token uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_table_id bigint; v_order public.orders;
BEGIN
  SELECT id INTO v_table_id FROM public.restaurant_tables WHERE qr_token = p_qr_token;
  IF v_table_id IS NULL THEN RAISE EXCEPTION 'This table QR code is not valid.'; END IF;
  SELECT * INTO v_order FROM public.orders
  WHERE restaurant_table_id = v_table_id AND status IN ('Pending', 'Preparing', 'Ready')
  ORDER BY created_at DESC, id DESC LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN jsonb_build_object(
    'order_number', v_order.order_number, 'status', v_order.status,
    'created_at', v_order.created_at, 'estimated_minutes', v_order.estimated_minutes,
    'ready_at', v_order.ready_at,
    'can_cancel', v_order.created_by IS NULL AND v_order.status = 'Pending' AND v_order.payment_status = 'Unpaid'
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.guest_order_status(p_qr_token uuid, p_order_number text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_table_id bigint; v_order public.orders;
BEGIN
  SELECT id INTO v_table_id FROM public.restaurant_tables WHERE qr_token = p_qr_token;
  IF v_table_id IS NULL THEN RAISE EXCEPTION 'This table QR code is not valid.'; END IF;
  SELECT * INTO v_order FROM public.orders WHERE restaurant_table_id = v_table_id AND order_number = p_order_number;
  IF NOT FOUND THEN RAISE EXCEPTION 'Order not found for this table.'; END IF;
  RETURN jsonb_build_object(
    'order_number', v_order.order_number, 'status', v_order.status,
    'created_at', v_order.created_at, 'estimated_minutes', v_order.estimated_minutes,
    'ready_at', v_order.ready_at,
    'can_cancel', v_order.created_by IS NULL AND v_order.status = 'Pending' AND v_order.payment_status = 'Unpaid'
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.cancel_guest_qr_order(p_qr_token uuid, p_order_number text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_table_id bigint; v_order_id bigint;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Cancellation must be processed by the restaurant server.'; END IF;
  SELECT id INTO v_table_id FROM public.restaurant_tables WHERE qr_token = p_qr_token;
  IF v_table_id IS NULL THEN RAISE EXCEPTION 'This table QR code is not valid.'; END IF;
  UPDATE public.orders SET status = 'Cancelled', updated_at = now()
  WHERE restaurant_table_id = v_table_id AND order_number = p_order_number
    AND order_type = 'Dine In' AND created_by IS NULL AND payment_status = 'Unpaid' AND status = 'Pending'
  RETURNING id INTO v_order_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'This order has already been approved or cannot be cancelled.'; END IF;
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.guest_active_table_order(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.guest_order_status(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.cancel_guest_qr_order(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.guest_active_table_order(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.guest_order_status(uuid, text) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.cancel_guest_qr_order(uuid, text) TO service_role;

NOTIFY pgrst, 'reload schema';
