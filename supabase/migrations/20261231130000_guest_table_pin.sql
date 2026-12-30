-- Private table visits: a new device scanning the QR of an already-active visit
-- no longer receives that visit's session token. It must enter the visit's
-- 4-digit PIN (shown to guests already in the visit) to join.
-- Additive only: new columns on table_sessions, one new table, three new functions.
-- Existing migrations and existing guest ordering/menu functions are not touched.
-- Note: ADD COLUMN with the random default gives existing session rows their own PIN
-- (a schema rewrite, not an UPDATE; no triggers fire and no other data changes).
BEGIN;

ALTER TABLE public.table_sessions
  ADD COLUMN IF NOT EXISTS join_pin text
    DEFAULT lpad(((('x' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 7))::bit(28)::int) % 10000)::text, 4, '0'),
  ADD COLUMN IF NOT EXISTS pin_failed_attempts integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS pin_locked_until timestamptz;

CREATE TABLE IF NOT EXISTS public.table_session_visitors (
  session_id uuid NOT NULL REFERENCES public.table_sessions(id) ON DELETE CASCADE,
  visitor_token uuid NOT NULL,
  joined_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (session_id, visitor_token)
);

-- Only the server (service_role) reads or writes this table, through the functions below.
ALTER TABLE public.table_session_visitors ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.table_session_visitors FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON TABLE public.table_session_visitors TO service_role;

-- Same checks, locking and Occupied-status behaviour as start_guest_table_session,
-- but a visit already used by other devices is only returned to devices that joined it.
CREATE OR REPLACE FUNCTION public.start_guest_table_session_for_visitor(p_qr_token uuid, p_visitor_token uuid)
RETURNS TABLE(session_token uuid, table_name text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_table public.restaurant_tables;
  v_session public.table_sessions;
BEGIN
  IF p_visitor_token IS NULL THEN RAISE EXCEPTION 'Missing visitor id.'; END IF;

  SELECT * INTO v_table
  FROM public.restaurant_tables
  WHERE qr_token = p_qr_token
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'This table QR code is not valid.'; END IF;

  SELECT * INTO v_session
  FROM public.table_sessions AS ts
  WHERE ts.restaurant_table_id = v_table.id AND ts.status = 'active'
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
    INSERT INTO public.table_session_visitors (session_id, visitor_token)
    VALUES (v_session.id, p_visitor_token);
  ELSIF EXISTS (
    SELECT 1 FROM public.table_session_visitors AS v
    WHERE v.session_id = v_session.id AND v.visitor_token = p_visitor_token
  ) THEN
    NULL; -- this device already belongs to the visit
  ELSIF NOT EXISTS (
    SELECT 1 FROM public.table_session_visitors AS v WHERE v.session_id = v_session.id
  ) THEN
    -- Visit created by staff/POS or before this feature: the first guest to scan claims it.
    INSERT INTO public.table_session_visitors (session_id, visitor_token)
    VALUES (v_session.id, p_visitor_token);
  ELSE
    RAISE EXCEPTION 'TABLE_OCCUPIED: this table already has an active visit.';
  END IF;

  RETURN QUERY SELECT v_session.session_token, v_table.table_number;
END;
$$;

-- Joins an active visit with its PIN. Returns a status row instead of raising, because a
-- RAISE would roll back the failed-attempt counter and make the lockout useless.
CREATE OR REPLACE FUNCTION public.join_guest_table_session(p_qr_token uuid, p_visitor_token uuid, p_pin text)
RETURNS TABLE(status text, session_token uuid, table_name text, attempts_left integer, retry_after_seconds integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_table public.restaurant_tables;
  v_session public.table_sessions;
  v_attempts integer;
BEGIN
  IF p_visitor_token IS NULL THEN RAISE EXCEPTION 'Missing visitor id.'; END IF;

  SELECT * INTO v_table
  FROM public.restaurant_tables
  WHERE qr_token = p_qr_token
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'This table QR code is not valid.'; END IF;

  SELECT * INTO v_session
  FROM public.table_sessions AS ts
  WHERE ts.restaurant_table_id = v_table.id AND ts.status = 'active'
  FOR UPDATE;

  IF v_session.id IS NULL THEN
    RETURN QUERY SELECT 'no_visit'::text, NULL::uuid, v_table.table_number, 0, 0;
    RETURN;
  END IF;

  -- A device that already belongs to the visit never needs the PIN.
  IF EXISTS (
    SELECT 1 FROM public.table_session_visitors AS v
    WHERE v.session_id = v_session.id AND v.visitor_token = p_visitor_token
  ) THEN
    RETURN QUERY SELECT 'joined'::text, v_session.session_token, v_table.table_number, 5, 0;
    RETURN;
  END IF;

  IF v_session.pin_locked_until IS NOT NULL AND v_session.pin_locked_until > now() THEN
    RETURN QUERY SELECT 'locked'::text, NULL::uuid, v_table.table_number, 0,
      GREATEST(1, CEIL(EXTRACT(EPOCH FROM (v_session.pin_locked_until - now()))))::integer;
    RETURN;
  END IF;

  IF v_session.join_pin IS NOT NULL
     AND p_pin IS NOT NULL
     AND p_pin ~ '^[0-9]{4}$'
     AND encode(sha256(convert_to(p_pin, 'UTF8')), 'hex') = encode(sha256(convert_to(v_session.join_pin, 'UTF8')), 'hex') THEN
    INSERT INTO public.table_session_visitors (session_id, visitor_token)
    VALUES (v_session.id, p_visitor_token)
    ON CONFLICT DO NOTHING;
    UPDATE public.table_sessions AS ts
    SET pin_failed_attempts = 0, pin_locked_until = NULL
    WHERE ts.id = v_session.id;
    RETURN QUERY SELECT 'joined'::text, v_session.session_token, v_table.table_number, 5, 0;
    RETURN;
  END IF;

  v_attempts := COALESCE(v_session.pin_failed_attempts, 0) + 1;
  IF v_attempts >= 5 THEN
    UPDATE public.table_sessions AS ts
    SET pin_failed_attempts = 0, pin_locked_until = now() + interval '10 minutes'
    WHERE ts.id = v_session.id;
    RETURN QUERY SELECT 'locked'::text, NULL::uuid, v_table.table_number, 0, 600;
  ELSE
    UPDATE public.table_sessions AS ts
    SET pin_failed_attempts = v_attempts
    WHERE ts.id = v_session.id;
    RETURN QUERY SELECT 'wrong_pin'::text, NULL::uuid, v_table.table_number, 5 - v_attempts, 0;
  END IF;
END;
$$;

-- Returns the visit's PIN only to a device that belongs to that active visit.
CREATE OR REPLACE FUNCTION public.guest_table_pin_for_session(p_qr_token uuid, p_session_token uuid, p_visitor_token uuid)
RETURNS TABLE(join_pin text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  RETURN QUERY
  SELECT ts.join_pin
  FROM public.table_sessions AS ts
  JOIN public.restaurant_tables AS rt ON rt.id = ts.restaurant_table_id
  JOIN public.table_session_visitors AS v ON v.session_id = ts.id
  WHERE rt.qr_token = p_qr_token
    AND ts.session_token = p_session_token
    AND ts.status = 'active'
    AND v.visitor_token = p_visitor_token
    AND ts.join_pin IS NOT NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.start_guest_table_session_for_visitor(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.join_guest_table_session(uuid, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.guest_table_pin_for_session(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.start_guest_table_session_for_visitor(uuid, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.join_guest_table_session(uuid, uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.guest_table_pin_for_session(uuid, uuid, uuid) TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
