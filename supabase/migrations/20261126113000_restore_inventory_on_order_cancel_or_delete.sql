-- Return already-deducted ingredients when an order is cancelled or deleted.
-- Restoration transactions are unique per order and inventory item.

CREATE OR REPLACE FUNCTION public.restore_inventory_for_order(p_order_id bigint)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_order_number text;
  v_deduction record;
  v_quantity_before numeric;
  v_quantity_after numeric;
BEGIN
  SELECT restaurant_order.order_number
    INTO v_order_number
  FROM public.orders AS restaurant_order
  WHERE restaurant_order.id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  FOR v_deduction IN
    SELECT
      transaction_row.inventory_item_id,
      transaction_row.quantity_change,
      transaction_row.unit_cost,
      inventory_item.item_name
    FROM public.inventory_transactions AS transaction_row
    JOIN public.inventory AS inventory_item
      ON inventory_item.id = transaction_row.inventory_item_id
    WHERE transaction_row.order_id = p_order_id
      AND transaction_row.transaction_type = 'order_deduction'
      AND NOT EXISTS (
        SELECT 1
        FROM public.inventory_transactions AS restoration
        WHERE restoration.order_id = p_order_id
          AND restoration.inventory_item_id = transaction_row.inventory_item_id
          AND restoration.transaction_type = 'order_restoration'
      )
    ORDER BY transaction_row.inventory_item_id
  LOOP
    SELECT inventory_item.quantity
      INTO v_quantity_before
    FROM public.inventory AS inventory_item
    WHERE inventory_item.id = v_deduction.inventory_item_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Cannot restore "%" because its inventory row is missing.',
        v_deduction.item_name;
    END IF;

    v_quantity_after := v_quantity_before + abs(v_deduction.quantity_change);

    UPDATE public.inventory
    SET quantity = v_quantity_after,
        updated_at = now()
    WHERE id = v_deduction.inventory_item_id;

    INSERT INTO public.inventory_transactions (
      inventory_item_id,
      order_id,
      order_number,
      transaction_type,
      quantity_change,
      quantity_before,
      quantity_after,
      unit_cost,
      reason
    ) VALUES (
      v_deduction.inventory_item_id,
      p_order_id,
      v_order_number,
      'order_restoration',
      abs(v_deduction.quantity_change),
      v_quantity_before,
      v_quantity_after,
      v_deduction.unit_cost,
      'Recipe ingredients returned for order ' || v_order_number
    );
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.restore_inventory_for_order(bigint)
  FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.restore_inventory_for_order_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    PERFORM public.restore_inventory_for_order(OLD.id);
    RETURN OLD;
  END IF;

  IF OLD.status = 'Cancelled' AND NEW.status <> 'Cancelled' THEN
    RAISE EXCEPTION 'A cancelled order cannot be reopened. Create a new order instead.';
  END IF;

  IF NEW.status = 'Cancelled' AND OLD.status IS DISTINCT FROM NEW.status THEN
    PERFORM public.restore_inventory_for_order(OLD.id);
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS restore_inventory_when_order_cancelled
  ON public.orders;
CREATE TRIGGER restore_inventory_when_order_cancelled
BEFORE UPDATE OF status ON public.orders
FOR EACH ROW
EXECUTE FUNCTION public.restore_inventory_for_order_change();

DROP TRIGGER IF EXISTS restore_inventory_when_order_deleted
  ON public.orders;
CREATE TRIGGER restore_inventory_when_order_deleted
BEFORE DELETE ON public.orders
FOR EACH ROW
EXECUTE FUNCTION public.restore_inventory_for_order_change();
