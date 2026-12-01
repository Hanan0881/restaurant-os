ALTER TABLE public.restaurant_settings
  ADD COLUMN IF NOT EXISTS restaurant_name text NOT NULL DEFAULT 'Restaurant',
  ADD COLUMN IF NOT EXISTS receipt_logo_url text,
  ADD COLUMN IF NOT EXISTS receipt_address text,
  ADD COLUMN IF NOT EXISTS receipt_phone text,
  ADD COLUMN IF NOT EXISTS receipt_footer text NOT NULL DEFAULT 'Thank you for your visit!';

DROP POLICY IF EXISTS orders_cashier_payment_update ON public.orders;
CREATE POLICY orders_cashier_payment_update ON public.orders
  FOR UPDATE TO authenticated
  USING ((SELECT public.current_staff_role()) = 'cashier')
  WITH CHECK (
    (SELECT public.current_staff_role()) = 'cashier'
    AND payment_status IN ('Paid', 'Unpaid')
    AND (payment_method IS NULL OR payment_method IN ('Cash', 'Card', 'Online'))
  );

-- Retain the existing order protection while allowing cashiers to update only
-- payment status and payment method.
DO $$
DECLARE
  v_definition text;
  v_old text := $old$IF TG_OP = 'UPDATE' AND v_role = 'cashier' THEN
    IF NEW.payment_status IN ('Paid', 'Unpaid')
       AND (to_jsonb(NEW) - ARRAY['payment_status', 'updated_at']) IS NOT DISTINCT FROM (to_jsonb(OLD) - ARRAY['payment_status', 'updated_at']) THEN RETURN NEW; END IF;
    RAISE EXCEPTION 'Cashiers can only change payment status to Paid or Unpaid.';
  END IF;$old$;
  v_new text := $new$IF TG_OP = 'UPDATE' AND v_role = 'cashier' THEN
    IF NEW.payment_status IN ('Paid', 'Unpaid')
       AND (NEW.payment_method IS NULL OR NEW.payment_method IN ('Cash', 'Card', 'Online'))
       AND (to_jsonb(NEW) - ARRAY['payment_status', 'payment_method', 'updated_at'])
         IS NOT DISTINCT FROM (to_jsonb(OLD) - ARRAY['payment_status', 'payment_method', 'updated_at']) THEN RETURN NEW; END IF;
    RAISE EXCEPTION 'Cashiers can update payment status and payment method only.';
  END IF;$new$;
BEGIN
  v_definition := pg_get_functiondef('public.enforce_staff_order_permissions()'::regprocedure);
  IF position(v_old IN v_definition) = 0 THEN
    RAISE EXCEPTION 'Could not find the expected cashier payment rule.';
  END IF;
  EXECUTE replace(v_definition, v_old, v_new);
END;
$$;

CREATE OR REPLACE FUNCTION public.receipt_settings_for_app()
RETURNS TABLE (
  restaurant_name text,
  receipt_logo_url text,
  receipt_address text,
  receipt_phone text,
  receipt_footer text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF public.current_staff_role() IS NULL
     OR public.current_staff_role() NOT IN ('admin', 'cashier') THEN
    RAISE EXCEPTION 'Receipt settings are available to administrators and cashiers only.';
  END IF;
  RETURN QUERY
  SELECT settings.restaurant_name, settings.receipt_logo_url,
         settings.receipt_address, settings.receipt_phone, settings.receipt_footer
  FROM public.restaurant_settings AS settings
  WHERE settings.id = 1;
END;
$$;

REVOKE ALL ON FUNCTION public.receipt_settings_for_app() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.receipt_settings_for_app() TO authenticated;

NOTIFY pgrst, 'reload schema';
