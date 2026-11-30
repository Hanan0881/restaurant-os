-- Give each table visit an isolated guest session so an old QR page cannot
-- read or act on a later guest's orders and help requests.

CREATE TABLE IF NOT EXISTS public.table_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_table_id bigint NOT NULL REFERENCES public.restaurant_tables(id) ON DELETE CASCADE,
  session_token uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'closed')),
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz
);

CREATE UNIQUE INDEX IF NOT EXISTS table_sessions_one_active_per_table
  ON public.table_sessions (restaurant_table_id) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS table_sessions_token_active_idx
  ON public.table_sessions (session_token) WHERE status = 'active';

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS table_session_id uuid
  REFERENCES public.table_sessions(id) ON DELETE SET NULL;
ALTER TABLE public.guest_requests
  ADD COLUMN IF NOT EXISTS table_session_id uuid
  REFERENCES public.table_sessions(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS orders_table_session_active_idx
  ON public.orders (table_session_id, created_at DESC);
CREATE INDEX IF NOT EXISTS guest_requests_table_session_idx
  ON public.guest_requests (table_session_id, created_at DESC);

ALTER TABLE public.table_sessions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.table_sessions FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.table_sessions TO service_role;

-- Preserve currently occupied visits while the new model is introduced.
INSERT INTO public.table_sessions (restaurant_table_id)
SELECT restaurant_table.id
FROM public.restaurant_tables AS restaurant_table
WHERE restaurant_table.status = 'Occupied'
ON CONFLICT (restaurant_table_id) WHERE status = 'active' DO NOTHING;

UPDATE public.orders AS restaurant_order
SET table_session_id = table_session.id
FROM public.table_sessions AS table_session
WHERE restaurant_order.table_session_id IS NULL
  AND restaurant_order.restaurant_table_id = table_session.restaurant_table_id
  AND table_session.status = 'active'
  AND restaurant_order.status IN ('Pending', 'Preparing', 'Ready', 'Completed');

UPDATE public.guest_requests AS guest_request
SET table_session_id = table_session.id
FROM public.table_sessions AS table_session
WHERE guest_request.table_session_id IS NULL
  AND guest_request.restaurant_table_id = table_session.restaurant_table_id
  AND table_session.status = 'active'
  AND guest_request.status <> 'Done';

CREATE OR REPLACE FUNCTION public.ensure_table_session_for_order()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_session_id uuid;
BEGIN
  IF NEW.order_type <> 'Dine In' OR NEW.restaurant_table_id IS NULL THEN
    RETURN NEW;
  END IF;

  PERFORM 1 FROM public.restaurant_tables
  WHERE id = NEW.restaurant_table_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'That table no longer exists.'; END IF;

  SELECT id INTO v_session_id
  FROM public.table_sessions
  WHERE restaurant_table_id = NEW.restaurant_table_id AND status = 'active'
  FOR UPDATE;

  IF v_session_id IS NULL THEN
    INSERT INTO public.table_sessions (restaurant_table_id)
    VALUES (NEW.restaurant_table_id)
    ON CONFLICT (restaurant_table_id) WHERE status = 'active' DO NOTHING
    RETURNING id INTO v_session_id;
    IF v_session_id IS NULL THEN
      SELECT id INTO v_session_id
      FROM public.table_sessions
      WHERE restaurant_table_id = NEW.restaurant_table_id AND status = 'active'
      FOR UPDATE;
    END IF;
  END IF;

  NEW.table_session_id := v_session_id;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.ensure_table_session_for_order() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS ensure_table_session_before_order_insert ON public.orders;
CREATE TRIGGER ensure_table_session_before_order_insert
BEFORE INSERT ON public.orders
FOR EACH ROW EXECUTE FUNCTION public.ensure_table_session_for_order();

CREATE OR REPLACE FUNCTION public.sync_table_visit_session()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.status IN ('Available', 'Reserved') AND OLD.status IS DISTINCT FROM NEW.status THEN
    WITH closed_visits AS (
      UPDATE public.table_sessions
      SET status = 'closed', ended_at = now()
      WHERE restaurant_table_id = NEW.id AND status = 'active'
      RETURNING id
    )
    UPDATE public.guest_requests
    SET status = 'Done', handled_at = now()
    WHERE table_session_id IN (SELECT id FROM closed_visits)
      AND status <> 'Done';
  ELSIF NEW.status = 'Occupied' AND OLD.status IS DISTINCT FROM 'Occupied' THEN
    INSERT INTO public.table_sessions (restaurant_table_id)
    VALUES (NEW.id)
    ON CONFLICT (restaurant_table_id) WHERE status = 'active' DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.sync_table_visit_session() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS sync_table_visit_session_after_status_change ON public.restaurant_tables;
CREATE TRIGGER sync_table_visit_session_after_status_change
AFTER UPDATE OF status ON public.restaurant_tables
FOR EACH ROW EXECUTE FUNCTION public.sync_table_visit_session();

CREATE OR REPLACE FUNCTION public.start_guest_table_session(p_qr_token uuid)
RETURNS TABLE(session_token uuid, table_name text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_table public.restaurant_tables;
  v_session public.table_sessions;
BEGIN
  SELECT * INTO v_table
  FROM public.restaurant_tables
  WHERE qr_token = p_qr_token
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'This table QR code is not valid.'; END IF;

  SELECT * INTO v_session
  FROM public.table_sessions
  WHERE restaurant_table_id = v_table.id AND status = 'active'
  FOR UPDATE;

  IF v_session.id IS NULL THEN
    IF v_table.status = 'Occupied' THEN
      RAISE EXCEPTION 'This table is finishing its previous visit. Please ask a staff member for help.';
    END IF;
    INSERT INTO public.table_sessions (restaurant_table_id)
    VALUES (v_table.id)
    RETURNING * INTO v_session;
    IF v_table.status <> 'Occupied' THEN
      UPDATE public.restaurant_tables SET status = 'Occupied', updated_at = now()
      WHERE id = v_table.id;
    END IF;
  END IF;

  RETURN QUERY SELECT v_session.session_token, v_table.table_number;
END;
$$;

CREATE OR REPLACE FUNCTION public.guest_menu_for_session(p_qr_token uuid, p_session_token uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_session_id uuid;
BEGIN
  SELECT table_session.id INTO v_session_id
  FROM public.table_sessions AS table_session
  JOIN public.restaurant_tables AS restaurant_table ON restaurant_table.id = table_session.restaurant_table_id
  WHERE restaurant_table.qr_token = p_qr_token
    AND table_session.session_token = p_session_token
    AND table_session.status = 'active';
  IF v_session_id IS NULL THEN RAISE EXCEPTION 'This table visit has ended. Scan the table QR again to start a new visit.'; END IF;
  RETURN public.guest_menu_for_qr(p_qr_token);
END;
$$;

CREATE OR REPLACE FUNCTION public.place_guest_qr_order_for_session(
  p_qr_token uuid,
  p_session_token uuid,
  p_items jsonb,
  p_latitude double precision,
  p_longitude double precision
)
RETURNS TABLE(order_id bigint, order_number text, total numeric)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_session_id uuid; v_table_id bigint;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Guest orders must be processed by the restaurant server.'; END IF;
  -- Lock the table before its session, matching session start and close order.
  SELECT id INTO v_table_id FROM public.restaurant_tables
  WHERE qr_token = p_qr_token FOR UPDATE;
  IF v_table_id IS NULL THEN RAISE EXCEPTION 'This table QR code is not valid.'; END IF;
  SELECT id INTO v_session_id FROM public.table_sessions
  WHERE restaurant_table_id = v_table_id
    AND session_token = p_session_token
    AND status = 'active'
  FOR UPDATE;
  IF v_session_id IS NULL THEN RAISE EXCEPTION 'This table visit has ended. Scan the table QR again to start a new visit.'; END IF;
  RETURN QUERY SELECT * FROM public.place_guest_qr_order(p_qr_token, p_items, p_latitude, p_longitude);
END;
$$;

CREATE OR REPLACE FUNCTION public.create_guest_request_for_session(
  p_qr_token uuid,
  p_session_token uuid,
  p_request_type text
)
RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_table_id bigint; v_session_id uuid; v_request_id bigint;
BEGIN
  IF p_request_type NOT IN ('waiter', 'water', 'napkins', 'bill') THEN RAISE EXCEPTION 'Invalid request.'; END IF;
  SELECT restaurant_table.id, table_session.id INTO v_table_id, v_session_id
  FROM public.restaurant_tables AS restaurant_table
  JOIN public.table_sessions AS table_session ON table_session.restaurant_table_id = restaurant_table.id
  WHERE restaurant_table.qr_token = p_qr_token
    AND table_session.session_token = p_session_token
    AND table_session.status = 'active'
  FOR UPDATE OF table_session;
  IF v_session_id IS NULL THEN RAISE EXCEPTION 'This table visit has ended. Scan the table QR again to start a new visit.'; END IF;
  INSERT INTO public.guest_requests (restaurant_table_id, table_session_id, request_type)
  VALUES (v_table_id, v_session_id, p_request_type)
  RETURNING id INTO v_request_id;
  RETURN v_request_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.guest_active_order_for_session(p_qr_token uuid, p_session_token uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_table_id bigint; v_session_id uuid; v_order public.orders;
BEGIN
  SELECT restaurant_table.id, table_session.id INTO v_table_id, v_session_id
  FROM public.restaurant_tables AS restaurant_table
  JOIN public.table_sessions AS table_session ON table_session.restaurant_table_id = restaurant_table.id
  WHERE restaurant_table.qr_token = p_qr_token
    AND table_session.session_token = p_session_token
    AND table_session.status = 'active';
  IF v_session_id IS NULL THEN RAISE EXCEPTION 'This table visit has ended. Scan the table QR again to start a new visit.'; END IF;
  SELECT * INTO v_order FROM public.orders
  WHERE table_session_id = v_session_id AND status IN ('Pending', 'Preparing', 'Ready')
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

CREATE OR REPLACE FUNCTION public.guest_order_status_for_session(
  p_qr_token uuid,
  p_session_token uuid,
  p_order_number text
)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_session_id uuid; v_order public.orders;
BEGIN
  SELECT table_session.id INTO v_session_id
  FROM public.table_sessions AS table_session
  JOIN public.restaurant_tables AS restaurant_table ON restaurant_table.id = table_session.restaurant_table_id
  WHERE restaurant_table.qr_token = p_qr_token
    AND table_session.session_token = p_session_token
    AND table_session.status = 'active';
  IF v_session_id IS NULL THEN RAISE EXCEPTION 'This table visit has ended. Scan the table QR again to start a new visit.'; END IF;
  SELECT * INTO v_order FROM public.orders
  WHERE table_session_id = v_session_id AND order_number = p_order_number;
  IF NOT FOUND THEN RAISE EXCEPTION 'Order not found for this table visit.'; END IF;
  RETURN jsonb_build_object(
    'order_number', v_order.order_number, 'status', v_order.status,
    'created_at', v_order.created_at, 'estimated_minutes', v_order.estimated_minutes,
    'ready_at', v_order.ready_at,
    'can_cancel', v_order.created_by IS NULL AND v_order.status = 'Pending' AND v_order.payment_status = 'Unpaid'
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.cancel_guest_order_for_session(
  p_qr_token uuid,
  p_session_token uuid,
  p_order_number text
)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_session_id uuid; v_table_id bigint;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Cancellation must be processed by the restaurant server.'; END IF;
  -- Match the table-then-session lock order used when a visit ends.
  SELECT id INTO v_table_id FROM public.restaurant_tables
  WHERE qr_token = p_qr_token FOR UPDATE;
  IF v_table_id IS NULL THEN RAISE EXCEPTION 'This table QR code is not valid.'; END IF;
  SELECT id INTO v_session_id FROM public.table_sessions
  WHERE restaurant_table_id = v_table_id
    AND session_token = p_session_token
    AND status = 'active'
  FOR UPDATE;
  IF v_session_id IS NULL THEN RAISE EXCEPTION 'This table visit has ended. Scan the table QR again to start a new visit.'; END IF;
  UPDATE public.orders SET status = 'Cancelled', updated_at = now()
  WHERE table_session_id = v_session_id AND order_number = p_order_number
    AND order_type = 'Dine In' AND created_by IS NULL AND payment_status = 'Unpaid' AND status = 'Pending';
  IF NOT FOUND THEN RAISE EXCEPTION 'This order has already been approved or cannot be cancelled.'; END IF;
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.start_guest_table_session(uuid) FROM PUBLIC, anon, authenticated;
-- Retire the previous table-token-only entry points. They are no longer safe
-- because they do not know which visit opened the QR page.
REVOKE ALL ON FUNCTION public.create_guest_request(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.guest_order_status(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.guest_menu_for_session(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.place_guest_qr_order_for_session(uuid, uuid, jsonb, double precision, double precision) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.create_guest_request_for_session(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.guest_active_order_for_session(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.guest_order_status_for_session(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.cancel_guest_order_for_session(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.start_guest_table_session(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.guest_menu_for_session(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.place_guest_qr_order_for_session(uuid, uuid, jsonb, double precision, double precision) TO service_role;
GRANT EXECUTE ON FUNCTION public.create_guest_request_for_session(uuid, uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.guest_active_order_for_session(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.guest_order_status_for_session(uuid, uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.cancel_guest_order_for_session(uuid, uuid, text) TO service_role;

NOTIFY pgrst, 'reload schema';
