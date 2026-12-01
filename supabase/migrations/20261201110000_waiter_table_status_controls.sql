-- Let waiters set only table occupancy, without granting them table setup or
-- deletion permissions.
CREATE OR REPLACE FUNCTION public.set_waiter_table_status(
  p_table_id bigint,
  p_status text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF public.current_staff_role() IS DISTINCT FROM 'waiter' THEN
    RAISE EXCEPTION 'Only waiters can use this table-status action.';
  END IF;
  IF p_status NOT IN ('Available', 'Occupied') THEN
    RAISE EXCEPTION 'Waiters can set a table to Available or Occupied only.';
  END IF;

  UPDATE public.restaurant_tables
  SET status = p_status, updated_at = now()
  WHERE id = p_table_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'That table could not be found.'; END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.set_waiter_table_status(bigint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_waiter_table_status(bigint, text) TO authenticated;

-- A waiter may place another order at an already occupied table. The active
-- visit remains open; choosing Available still closes it via the visit trigger.
CREATE OR REPLACE FUNCTION public.occupy_table_for_dine_in_order()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_role text := public.current_staff_role();
BEGIN
  IF NEW.order_type = 'Dine In' AND NEW.restaurant_table_id IS NOT NULL THEN
    IF v_role = 'waiter' THEN
      UPDATE public.restaurant_tables
      SET status = 'Occupied', updated_at = now()
      WHERE id = NEW.restaurant_table_id AND status IN ('Available', 'Occupied');
    ELSE
      UPDATE public.restaurant_tables
      SET status = 'Occupied', updated_at = now()
      WHERE id = NEW.restaurant_table_id;
    END IF;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'That table is no longer available. Refresh the table list and choose another.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

-- Keep the existing validation and discount calculations in the waiter POS
-- order RPC, but allow it to accept Available or already Occupied tables.
DO $$
DECLARE
  v_definition text;
  v_old text := 'IF NOT FOUND OR v_table_status <> ''Available'' THEN';
  v_new text := 'IF NOT FOUND OR v_table_status NOT IN (''Available'', ''Occupied'') THEN';
BEGIN
  v_definition := pg_get_functiondef(
    'public.create_waiter_dine_in_order(bigint, text, text, jsonb)'::regprocedure
  );
  IF position(v_old IN v_definition) = 0 THEN
    RAISE EXCEPTION 'Could not find the expected waiter table-availability check.';
  END IF;
  EXECUTE replace(v_definition, v_old, v_new);
END;
$$;

NOTIFY pgrst, 'reload schema';
