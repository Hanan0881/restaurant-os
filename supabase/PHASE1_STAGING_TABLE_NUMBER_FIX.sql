-- Staging-only repair for restaurant-scoped table-number uniqueness.
-- Run in the SQL Editor for restaurant-os-staging (aqnkooaumbmrvrstdvey).
-- Does not change table rows or tenant policies.

BEGIN;

DO $check$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.restaurant_tables
    GROUP BY restaurant_id, table_number
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Duplicate table numbers already exist within a restaurant; no constraint was changed.';
  END IF;
END;
$check$;

ALTER TABLE public.restaurant_tables
  DROP CONSTRAINT IF EXISTS restaurant_tables_table_number_key;

CREATE UNIQUE INDEX IF NOT EXISTS restaurant_tables_restaurant_table_number_key
  ON public.restaurant_tables (restaurant_id, table_number);

COMMIT;
