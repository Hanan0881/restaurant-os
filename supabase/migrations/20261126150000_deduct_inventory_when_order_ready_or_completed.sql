-- Deduct recipe ingredients when an order reaches Ready or Completed.
-- The existing transaction log makes this safe when an order moves from
-- Ready to Completed: the same order's ingredients are deducted only once.

CREATE OR REPLACE FUNCTION public.deduct_inventory_for_ready_or_completed_order(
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

  IF v_order_status NOT IN ('Ready', 'Completed') THEN
    RAISE EXCEPTION 'Inventory can only be deducted when an order is Ready or Completed.';
  END IF;

  RETURN public.deduct_inventory_for_order(p_order_id, p_require_recipe);
END;
$$;

REVOKE ALL ON FUNCTION public.deduct_inventory_for_ready_or_completed_order(bigint, boolean)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.deduct_inventory_for_ready_or_completed_order(bigint, boolean)
  TO authenticated;

CREATE OR REPLACE FUNCTION public.deduct_inventory_when_order_ready()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM public.deduct_inventory_for_ready_or_completed_order(NEW.id, false);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS deduct_inventory_when_order_inserted_ready
  ON public.orders;
DROP TRIGGER IF EXISTS deduct_inventory_when_order_marked_ready
  ON public.orders;
DROP TRIGGER IF EXISTS deduct_inventory_when_order_inserted_ready_or_completed
  ON public.orders;
CREATE TRIGGER deduct_inventory_when_order_inserted_ready_or_completed
AFTER INSERT ON public.orders
FOR EACH ROW
WHEN (NEW.status IN ('Ready', 'Completed'))
EXECUTE FUNCTION public.deduct_inventory_when_order_ready();

DROP TRIGGER IF EXISTS deduct_inventory_when_order_marked_ready_or_completed
  ON public.orders;
CREATE TRIGGER deduct_inventory_when_order_marked_ready_or_completed
AFTER UPDATE OF status ON public.orders
FOR EACH ROW
WHEN (
  NEW.status IN ('Ready', 'Completed')
  AND OLD.status IS DISTINCT FROM NEW.status
)
EXECUTE FUNCTION public.deduct_inventory_when_order_ready();
