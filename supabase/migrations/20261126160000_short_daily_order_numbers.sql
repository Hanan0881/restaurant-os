-- Give new POS and manually entered orders short, readable daily numbers.
-- Examples: POS-261126-001 and ORD-261126-001.

CREATE TABLE IF NOT EXISTS public.order_number_counters (
  order_date date NOT NULL,
  source text NOT NULL CHECK (source IN ('POS', 'ORD')),
  last_number bigint NOT NULL DEFAULT 0 CHECK (last_number >= 0),
  CONSTRAINT order_number_counters_pkey PRIMARY KEY (order_date, source)
);

ALTER TABLE public.order_number_counters ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.order_number_counters FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.assign_short_order_number()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_source text;
  v_order_date date;
  v_counter bigint;
BEGIN
  v_source := CASE
    WHEN NEW.order_number LIKE 'POS-%' THEN 'POS'
    ELSE 'ORD'
  END;
  v_order_date := (now() AT TIME ZONE 'Asia/Karachi')::date;

  INSERT INTO public.order_number_counters (order_date, source, last_number)
  VALUES (v_order_date, v_source, 1)
  ON CONFLICT (order_date, source)
  DO UPDATE SET last_number = public.order_number_counters.last_number + 1
  RETURNING last_number INTO v_counter;

  NEW.order_number := v_source
    || '-' || to_char(v_order_date, 'YYMMDD')
    || '-' || lpad(v_counter::text, 3, '0');

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.assign_short_order_number() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS assign_short_order_number_before_insert ON public.orders;
CREATE TRIGGER assign_short_order_number_before_insert
BEFORE INSERT ON public.orders
FOR EACH ROW
EXECUTE FUNCTION public.assign_short_order_number();
