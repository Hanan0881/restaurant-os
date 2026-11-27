-- Apply status changes through a role-checked function. Kitchen staff load
-- orders through restricted RPCs and therefore cannot safely update them
-- through the table API without exposing order rows through SELECT policies.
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
  IF p_status NOT IN ('Pending', 'Preparing', 'Ready', 'Completed', 'Cancelled') THEN
    RAISE EXCEPTION 'Choose a valid order status.';
  END IF;

  IF v_role = 'admin' THEN
    NULL;
  ELSIF v_role = 'kitchen' THEN
    IF p_status NOT IN ('Preparing', 'Ready', 'Completed') THEN
      RAISE EXCEPTION 'Kitchen staff can set orders to Preparing, Ready, or Completed.';
    END IF;
  ELSIF v_role = 'waiter' THEN
    IF p_status <> 'Preparing' THEN
      RAISE EXCEPTION 'Waiters can only approve QR orders for the kitchen.';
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

REVOKE ALL ON FUNCTION public.update_order_status_for_app(bigint, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_order_status_for_app(bigint, text)
  TO authenticated;
