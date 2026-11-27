-- Link dine-in orders to the restaurant table they belong to.
-- Safe to apply more than once.
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS restaurant_table_id bigint,
  ADD COLUMN IF NOT EXISTS customer_id bigint;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'orders_restaurant_table_id_fkey'
      AND conrelid = 'public.orders'::regclass
  ) THEN
    ALTER TABLE public.orders
      ADD CONSTRAINT orders_restaurant_table_id_fkey
      FOREIGN KEY (restaurant_table_id)
      REFERENCES public.restaurant_tables (id)
      ON DELETE SET NULL;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'orders_customer_id_fkey'
      AND conrelid = 'public.orders'::regclass
  ) THEN
    ALTER TABLE public.orders
      ADD CONSTRAINT orders_customer_id_fkey
      FOREIGN KEY (customer_id)
      REFERENCES public.customers (id)
      ON DELETE SET NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS orders_restaurant_table_id_idx
  ON public.orders (restaurant_table_id);

CREATE INDEX IF NOT EXISTS orders_customer_id_idx
  ON public.orders (customer_id);

CREATE OR REPLACE FUNCTION public.refresh_customer_order_totals()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  customer_to_refresh bigint;
BEGIN
  IF TG_OP = 'DELETE' THEN
    customer_to_refresh := OLD.customer_id;
  ELSE
    customer_to_refresh := NEW.customer_id;
  END IF;

  IF customer_to_refresh IS NOT NULL THEN
    UPDATE public.customers AS customer
    SET total_orders = (
          SELECT count(*)::integer
          FROM public.orders AS restaurant_order
          WHERE restaurant_order.customer_id = customer_to_refresh
            AND restaurant_order.status <> 'Cancelled'
        ),
        total_spent = (
          SELECT COALESCE(sum(restaurant_order.total_amount), 0)
          FROM public.orders AS restaurant_order
          WHERE restaurant_order.customer_id = customer_to_refresh
            AND restaurant_order.status <> 'Cancelled'
            AND restaurant_order.payment_status = 'Paid'
        ),
        updated_at = now()
    WHERE customer.id = customer_to_refresh;
  END IF;

  IF TG_OP = 'UPDATE'
     AND OLD.customer_id IS NOT NULL
     AND OLD.customer_id IS DISTINCT FROM NEW.customer_id THEN
    UPDATE public.customers AS customer
    SET total_orders = (
          SELECT count(*)::integer
          FROM public.orders AS restaurant_order
          WHERE restaurant_order.customer_id = OLD.customer_id
            AND restaurant_order.status <> 'Cancelled'
        ),
        total_spent = (
          SELECT COALESCE(sum(restaurant_order.total_amount), 0)
          FROM public.orders AS restaurant_order
          WHERE restaurant_order.customer_id = OLD.customer_id
            AND restaurant_order.status <> 'Cancelled'
            AND restaurant_order.payment_status = 'Paid'
        ),
        updated_at = now()
    WHERE customer.id = OLD.customer_id;
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS refresh_customer_order_totals_after_change ON public.orders;
CREATE TRIGGER refresh_customer_order_totals_after_change
AFTER INSERT OR UPDATE OR DELETE ON public.orders
FOR EACH ROW EXECUTE FUNCTION public.refresh_customer_order_totals();
