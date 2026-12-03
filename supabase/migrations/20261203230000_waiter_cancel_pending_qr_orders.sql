-- Waiters may decline a guest QR order while it is still awaiting review.
CREATE OR REPLACE FUNCTION public.update_order_status_for_app(
  p_order_id bigint,
  p_status text
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role text := public.current_staff_role();
  v_saved_status text;
BEGIN
  IF p_status IS NULL OR p_status NOT IN ('Pending', 'Preparing', 'Ready', 'Completed', 'Cancelled') THEN
    RAISE EXCEPTION 'Choose a valid order status.';
  END IF;

  IF v_role = 'admin' THEN
    NULL;
  ELSIF v_role = 'kitchen' THEN
    IF p_status NOT IN ('Preparing', 'Ready', 'Completed') THEN
      RAISE EXCEPTION 'Kitchen staff can set orders to Preparing, Ready, or Completed.';
    END IF;
  ELSIF v_role = 'waiter' THEN
    IF p_status NOT IN ('Preparing', 'Cancelled') THEN
      RAISE EXCEPTION 'Waiters can approve or cancel a pending guest QR order.';
    END IF;
  ELSE
    RAISE EXCEPTION 'This staff role cannot update order status.';
  END IF;

  IF v_role = 'waiter' THEN
    UPDATE public.orders AS restaurant_order
    SET status = p_status, updated_at = now()
    WHERE restaurant_order.id = p_order_id
      AND restaurant_order.created_by IS NULL
      AND restaurant_order.order_type = 'Dine In'
      AND restaurant_order.restaurant_table_id IS NOT NULL
      AND restaurant_order.payment_status = 'Unpaid'
      AND restaurant_order.status = 'Pending'
    RETURNING restaurant_order.status INTO v_saved_status;
  ELSE
    UPDATE public.orders AS restaurant_order
    SET status = p_status, updated_at = now()
    WHERE restaurant_order.id = p_order_id
    RETURNING restaurant_order.status INTO v_saved_status;
  END IF;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order was not found or is no longer available for this update. Refresh the order list and try again.';
  END IF;
  RETURN v_saved_status;
END;
$$;

REVOKE ALL ON FUNCTION public.update_order_status_for_app(bigint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_order_status_for_app(bigint, text) TO authenticated;

DROP POLICY IF EXISTS orders_waiter_accept_qr ON public.orders;
CREATE POLICY orders_waiter_accept_qr ON public.orders FOR UPDATE TO authenticated
  USING ((SELECT public.current_staff_role()) = 'waiter' AND created_by IS NULL AND order_type = 'Dine In' AND restaurant_table_id IS NOT NULL AND payment_status = 'Unpaid' AND status = 'Pending')
  WITH CHECK ((SELECT public.current_staff_role()) = 'waiter' AND created_by IS NULL AND order_type = 'Dine In' AND restaurant_table_id IS NOT NULL AND payment_status = 'Unpaid' AND status IN ('Preparing', 'Cancelled'));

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
       AND OLD.order_type = 'Dine In'
       AND OLD.status IN ('Pending', 'Preparing')
       AND OLD.payment_status = 'Unpaid'
       AND OLD.created_by IS NULL
       AND OLD.table_session_id IS NOT NULL
       AND EXISTS (SELECT 1 FROM public.table_sessions AS visit WHERE visit.id = OLD.table_session_id AND visit.status = 'active')
       AND NEW.status = OLD.status
       AND NEW.payment_status = OLD.payment_status
       AND NEW.created_by IS NULL
       AND NEW.table_session_id = OLD.table_session_id
       AND (to_jsonb(NEW) - ARRAY['subtotal', 'total_amount', 'updated_at'])
         IS NOT DISTINCT FROM (to_jsonb(OLD) - ARRAY['subtotal', 'total_amount', 'updated_at'])
       THEN RETURN NEW; END IF;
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
  IF TG_OP = 'INSERT' AND v_role = 'cashier' THEN
    IF NEW.order_type NOT IN ('Dine In', 'Takeaway', 'Delivery')
       OR NEW.status <> 'Preparing' OR NEW.payment_status <> 'Paid'
       OR NEW.payment_method NOT IN ('Cash', 'Card') OR NEW.customer_id IS NOT NULL
       OR (NEW.order_type = 'Dine In' AND NEW.restaurant_table_id IS NULL)
       OR (NEW.order_type <> 'Dine In' AND NEW.restaurant_table_id IS NOT NULL)
       OR (NEW.created_by IS NOT NULL AND NEW.created_by IS DISTINCT FROM auth.uid()) THEN
      RAISE EXCEPTION 'Cashiers can create only paid POS orders.';
    END IF;
    NEW.created_by := auth.uid();
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' AND v_role = 'cashier' THEN
    IF OLD.created_by = auth.uid() AND OLD.status = 'Preparing' AND OLD.payment_status = 'Paid' THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'Cashiers can delete only their own new POS order if its items could not be saved.';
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
       AND OLD.payment_status = 'Unpaid' AND OLD.created_by IS NULL AND OLD.restaurant_table_id IS NOT NULL
       AND NEW.status = 'Cancelled'
       AND (to_jsonb(NEW) - ARRAY['status', 'updated_at']) IS NOT DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'updated_at']) THEN RETURN NEW; END IF;
    IF OLD.order_type = 'Dine In' AND OLD.status = 'Pending'
       AND (OLD.created_by IS NULL OR OLD.created_by = auth.uid())
       AND NEW.status = 'Preparing'
       AND (to_jsonb(NEW) - ARRAY['status', 'updated_at']) IS NOT DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'updated_at']) THEN RETURN NEW; END IF;
    RAISE EXCEPTION 'Waiters can only approve or cancel a pending guest QR order.';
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
