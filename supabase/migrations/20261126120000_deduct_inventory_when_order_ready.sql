-- Deduct inventory when an order becomes Ready, not while it is Pending or Preparing.

-- Stop the previous insert-time deduction behavior.
DROP TRIGGER IF EXISTS deduct_recipe_inventory_after_order_items_insert
  ON public.order_items;

-- Keep the deduction implementation private and expose a Ready-only wrapper.
REVOKE ALL ON FUNCTION public.deduct_inventory_for_order(bigint, boolean)
  FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.deduct_inventory_for_ready_order(
  p_order_id bigint,
  p_require_recipe boolean DEFAULT false
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_order_status text;
BEGIN
  SELECT restaurant_order.status
    INTO v_order_status
  FROM public.orders AS restaurant_order
  WHERE restaurant_order.id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Order % was not found.', p_order_id;
  END IF;

  IF v_order_status <> 'Ready' THEN
    RAISE EXCEPTION 'Inventory can only be deducted when an order is Ready.';
  END IF;

  RETURN public.deduct_inventory_for_order(p_order_id, p_require_recipe);
END;
$$;

REVOKE ALL ON FUNCTION public.deduct_inventory_for_ready_order(bigint, boolean)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.deduct_inventory_for_ready_order(bigint, boolean)
  TO authenticated;

CREATE OR REPLACE FUNCTION public.deduct_inventory_when_order_ready()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM public.deduct_inventory_for_ready_order(NEW.id, false);
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.deduct_inventory_when_order_ready()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS deduct_inventory_when_order_inserted_ready
  ON public.orders;
CREATE TRIGGER deduct_inventory_when_order_inserted_ready
AFTER INSERT ON public.orders
FOR EACH ROW
WHEN (NEW.status = 'Ready')
EXECUTE FUNCTION public.deduct_inventory_when_order_ready();

DROP TRIGGER IF EXISTS deduct_inventory_when_order_marked_ready
  ON public.orders;
CREATE TRIGGER deduct_inventory_when_order_marked_ready
AFTER UPDATE OF status ON public.orders
FOR EACH ROW
WHEN (NEW.status = 'Ready' AND OLD.status IS DISTINCT FROM NEW.status)
EXECUTE FUNCTION public.deduct_inventory_when_order_ready();

-- Orders previously deducted while still Pending or Preparing should have that
-- stock returned. Already-cancelled orders are protected by the restoration log.
DO $$
DECLARE
  v_order_id bigint;
BEGIN
  FOR v_order_id IN
    SELECT DISTINCT restaurant_order.id
    FROM public.orders AS restaurant_order
    JOIN public.inventory_transactions AS deduction
      ON deduction.order_id = restaurant_order.id
     AND deduction.transaction_type = 'order_deduction'
    WHERE restaurant_order.status IN ('Pending', 'Preparing')
  LOOP
    PERFORM public.restore_inventory_for_order(v_order_id);
  END LOOP;
END;
$$;
