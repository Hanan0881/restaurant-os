ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS estimated_minutes integer,
  ADD COLUMN IF NOT EXISTS ready_at timestamptz;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'orders_estimated_minutes_check'
      AND conrelid = 'public.orders'::regclass
  ) THEN
    ALTER TABLE public.orders
      ADD CONSTRAINT orders_estimated_minutes_check
      CHECK (estimated_minutes IS NULL OR estimated_minutes BETWEEN 1 AND 240);
  END IF;
END;
$$;

-- Kitchen can set a timer only while the order is being prepared. Other order
-- fields remain protected by the existing staff permissions trigger.
CREATE OR REPLACE FUNCTION public.enforce_staff_order_permissions()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_role text := public.current_staff_role();
BEGIN
  IF v_role IS NULL THEN
    IF auth.role() IN ('anon', 'service_role') AND TG_OP = 'INSERT'
       AND NEW.order_type = 'Dine In' AND NEW.status = 'Pending'
       AND NEW.payment_status = 'Unpaid' AND NEW.payment_method IS NULL
       AND NEW.customer_id IS NULL AND NEW.restaurant_table_id IS NOT NULL
       AND NEW.created_by IS NULL THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'This login has no restaurant role.';
  END IF;

  IF v_role = 'admin' THEN
    IF TG_OP = 'INSERT' AND NEW.created_by IS NULL THEN
      NEW.created_by := auth.uid();
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' AND v_role = 'waiter' THEN
    IF NEW.created_by IS DISTINCT FROM auth.uid()
       OR NEW.order_type <> 'Dine In'
       OR NEW.status <> 'Pending'
       OR NEW.payment_status <> 'Unpaid'
       OR NEW.payment_method IS NOT NULL
       OR NEW.customer_id IS NOT NULL
       OR NEW.restaurant_table_id IS NULL THEN
      RAISE EXCEPTION 'Waiters can create only unpaid dine-in POS orders for an available table.';
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' AND v_role = 'waiter' THEN
    IF OLD.order_type = 'Dine In' AND OLD.status = 'Pending'
       AND (OLD.created_by IS NULL OR OLD.created_by = auth.uid())
       AND NEW.status = 'Preparing'
       AND (to_jsonb(NEW) - ARRAY['status', 'updated_at']) IS NOT DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'updated_at']) THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Waiters can only send their own POS order or a new QR order to the kitchen.';
  END IF;

  IF TG_OP = 'UPDATE' AND v_role = 'cashier' THEN
    IF NEW.payment_status IN ('Paid', 'Unpaid')
       AND (to_jsonb(NEW) - ARRAY['payment_status', 'updated_at']) IS NOT DISTINCT FROM (to_jsonb(OLD) - ARRAY['payment_status', 'updated_at']) THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Cashiers can only change payment status to Paid or Unpaid.';
  END IF;

  IF TG_OP = 'UPDATE' AND v_role = 'kitchen' THEN
    IF (to_jsonb(NEW) - ARRAY['status', 'updated_at']) IS NOT DISTINCT FROM (to_jsonb(OLD) - ARRAY['status', 'updated_at'])
       AND NEW.status IN ('Preparing', 'Ready', 'Completed') THEN
      RETURN NEW;
    END IF;
    IF OLD.status = 'Preparing' AND NEW.status = 'Preparing'
       AND (to_jsonb(NEW) - ARRAY['estimated_minutes', 'ready_at', 'updated_at']) IS NOT DISTINCT FROM (to_jsonb(OLD) - ARRAY['estimated_minutes', 'ready_at', 'updated_at']) THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Kitchen staff can update order status or set a prep timer for an order being prepared.';
  END IF;

  RAISE EXCEPTION 'This staff role is not allowed to perform that order action.';
END;
$$;

DROP FUNCTION IF EXISTS public.kitchen_orders_for_app();
CREATE FUNCTION public.kitchen_orders_for_app()
RETURNS TABLE (
  id bigint,
  order_number text,
  order_type text,
  status text,
  restaurant_table_id bigint,
  created_at timestamptz,
  updated_at timestamptz,
  notes text,
  estimated_minutes integer,
  ready_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF public.current_staff_role() IS DISTINCT FROM 'kitchen' THEN
    RAISE EXCEPTION 'This view is only available to kitchen staff.';
  END IF;
  RETURN QUERY
  SELECT restaurant_order.id, restaurant_order.order_number, restaurant_order.order_type,
         restaurant_order.status, restaurant_order.restaurant_table_id,
         restaurant_order.created_at, restaurant_order.updated_at, restaurant_order.notes,
         restaurant_order.estimated_minutes, restaurant_order.ready_at
  FROM public.orders AS restaurant_order
  ORDER BY restaurant_order.created_at DESC;
END;
$$;

REVOKE ALL ON FUNCTION public.kitchen_orders_for_app() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.kitchen_orders_for_app() TO authenticated;

CREATE OR REPLACE FUNCTION public.set_kitchen_order_prep_time(
  p_order_id bigint,
  p_minutes integer
)
RETURNS TABLE (estimated_minutes integer, ready_at timestamptz)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF COALESCE(public.current_staff_role() NOT IN ('admin', 'kitchen'), true) THEN
    RAISE EXCEPTION 'Only kitchen staff or an administrator can set a prep time.';
  END IF;
  IF p_minutes IS NULL OR p_minutes < 1 OR p_minutes > 240 THEN
    RAISE EXCEPTION 'Choose a prep time between 1 and 240 minutes.';
  END IF;

  RETURN QUERY
  UPDATE public.orders AS restaurant_order
  SET estimated_minutes = p_minutes,
      ready_at = now() + make_interval(mins => p_minutes),
      updated_at = now()
  WHERE restaurant_order.id = p_order_id
    AND restaurant_order.status = 'Preparing'
  RETURNING restaurant_order.estimated_minutes, restaurant_order.ready_at;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'This order is no longer being prepared. Refresh the kitchen display.';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.set_kitchen_order_prep_time(bigint, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_kitchen_order_prep_time(bigint, integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.guest_order_status(p_qr_token uuid, p_order_number text)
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
    AND order_number = p_order_number;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order not found for this table.';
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

REVOKE ALL ON FUNCTION public.guest_order_status(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.guest_order_status(uuid, text) TO anon, authenticated, service_role;
