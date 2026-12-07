-- Cancellation may restore ingredients through a trusted SECURITY DEFINER
-- trigger even when the staff member cancelling the order is a waiter.
-- Ordinary inventory edits still require an admin or kitchen role.
CREATE OR REPLACE FUNCTION public.enforce_inventory_staff_permissions()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  IF current_setting('app.order_inventory_restoration', true) IS DISTINCT FROM 'on'
     AND public.current_staff_role() IS DISTINCT FROM 'admin'
     AND public.current_staff_role() IS DISTINCT FROM 'kitchen' THEN
    RAISE EXCEPTION 'Only administrators and kitchen/inventory staff can change stock.';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.enforce_inventory_transaction_staff_permissions()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  IF current_setting('app.order_inventory_restoration', true) IS DISTINCT FROM 'on'
     AND public.current_staff_role() IS DISTINCT FROM 'admin'
     AND public.current_staff_role() IS DISTINCT FROM 'kitchen' THEN
    RAISE EXCEPTION 'Only administrators and kitchen/inventory staff can record stock transactions.';
  END IF;
  NEW.created_by := auth.uid();
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.restore_inventory_for_order_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM set_config('app.order_inventory_restoration', 'on', true);
    PERFORM public.restore_inventory_for_order(OLD.id);
    PERFORM set_config('app.order_inventory_restoration', 'off', true);
    RETURN OLD;
  END IF;

  IF OLD.status = 'Cancelled' AND NEW.status <> 'Cancelled' THEN
    RAISE EXCEPTION 'A cancelled order cannot be reopened. Create a new order instead.';
  END IF;

  IF NEW.status = 'Cancelled' AND OLD.status IS DISTINCT FROM NEW.status THEN
    PERFORM set_config('app.order_inventory_restoration', 'on', true);
    PERFORM public.restore_inventory_for_order(OLD.id);
    PERFORM set_config('app.order_inventory_restoration', 'off', true);
  END IF;

  RETURN NEW;
END;
$$;

NOTIFY pgrst, 'reload schema';
