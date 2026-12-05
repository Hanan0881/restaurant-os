-- A menu deal component has no per-item modifiers. The column may already
-- have existed before the modifier migration, so ADD COLUMN IF NOT EXISTS
-- alone would not have installed the default on that existing column.
ALTER TABLE public.order_items
  ADD COLUMN IF NOT EXISTS modifier_option_ids bigint[];

UPDATE public.order_items
SET modifier_option_ids = '{}'::bigint[]
WHERE modifier_option_ids IS NULL;

ALTER TABLE public.order_items
  ALTER COLUMN modifier_option_ids SET DEFAULT '{}'::bigint[],
  ALTER COLUMN modifier_option_ids SET NOT NULL;

NOTIFY pgrst, 'reload schema';
