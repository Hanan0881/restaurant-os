-- Keep every unpaid guest QR submission for one active table visit on the
-- original ticket, including after the kitchen marked that ticket Ready or
-- Completed. Re-open a finished ticket as Pending so a waiter can approve the
-- added items before the kitchen receives them.
DO $migration$
DECLARE
  v_order_guard text := pg_get_functiondef('public.enforce_staff_order_permissions()'::regprocedure);
  v_guest_order text := pg_get_functiondef('public.place_guest_qr_order_for_session(uuid, uuid, jsonb, double precision, double precision)'::regprocedure);
  v_old text;
BEGIN
  v_old := $pattern$OLD.status IN ('Pending', 'Preparing')$pattern$;
  IF position(v_old IN v_order_guard) = 0 THEN
    RAISE EXCEPTION 'Could not find the service-role order update rule to extend table-visit ticket merging.';
  END IF;
  v_order_guard := replace(v_order_guard, v_old, $replacement$OLD.status IN ('Pending', 'Preparing', 'Ready', 'Completed')$replacement$);

  v_old := $pattern$AND NEW.status = OLD.status$pattern$;
  IF position(v_old IN v_order_guard) = 0 THEN
    RAISE EXCEPTION 'Could not find the service-role status rule to reopen a finished table-visit ticket.';
  END IF;
  v_order_guard := replace(v_order_guard, v_old, $replacement$AND (NEW.status = OLD.status OR (OLD.status IN ('Ready', 'Completed') AND NEW.status = 'Pending'))$replacement$);

  v_old := $pattern$ARRAY['subtotal', 'total_amount', 'updated_at']$pattern$;
  IF position(v_old IN v_order_guard) = 0 THEN
    RAISE EXCEPTION 'Could not find the protected order-total comparison to extend safely.';
  END IF;
  v_order_guard := replace(v_order_guard, v_old, $replacement$ARRAY['subtotal', 'total_amount', 'updated_at', 'status', 'estimated_minutes', 'ready_at']$replacement$);
  EXECUTE v_order_guard;

  v_old := $pattern$AND restaurant_order.status IN ('Pending', 'Preparing')$pattern$;
  IF position(v_old IN v_guest_order) = 0 THEN
    RAISE EXCEPTION 'Could not find the active-ticket lookup in the guest QR order function.';
  END IF;
  v_guest_order := replace(v_guest_order, v_old, $replacement$AND restaurant_order.status IN ('Pending', 'Preparing', 'Ready', 'Completed')$replacement$);

  v_old := $pattern$v_status := v_order.status;$pattern$;
  IF position(v_old IN v_guest_order) = 0 THEN
    RAISE EXCEPTION 'Could not find the merged-ticket status assignment in the guest QR order function.';
  END IF;
  v_guest_order := replace(v_guest_order, v_old, $replacement$IF v_order.status IN ('Ready', 'Completed') THEN
      UPDATE public.orders
      SET status = 'Pending', estimated_minutes = NULL, ready_at = NULL, updated_at = now()
      WHERE id = v_order.id;
      v_status := 'Pending';
    ELSE
      v_status := v_order.status;
    END IF;$replacement$);
  EXECUTE v_guest_order;
END;
$migration$;

NOTIFY pgrst, 'reload schema';
