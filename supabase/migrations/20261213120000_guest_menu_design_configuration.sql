-- Add independent per-restaurant design configuration to the existing draft
-- and published Guest Menu assignment rows. Existing layout/theme values and
-- RLS/grants are retained; no drafts or live assignments are replaced.
BEGIN;

ALTER TABLE public.restaurant_guest_design_drafts
  ADD COLUMN IF NOT EXISTS design_config jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE public.restaurant_guest_themes
  ADD COLUMN IF NOT EXISTS design_config jsonb NOT NULL DEFAULT '{}'::jsonb;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.restaurant_guest_design_drafts'::regclass
      AND conname = 'restaurant_guest_design_drafts_design_config_check'
  ) THEN
    ALTER TABLE public.restaurant_guest_design_drafts
      ADD CONSTRAINT restaurant_guest_design_drafts_design_config_check
      CHECK (jsonb_typeof(design_config) = 'object' AND pg_column_size(design_config) <= 65536);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid = 'public.restaurant_guest_themes'::regclass
      AND conname = 'restaurant_guest_themes_design_config_check'
  ) THEN
    ALTER TABLE public.restaurant_guest_themes
      ADD CONSTRAINT restaurant_guest_themes_design_config_check
      CHECK (jsonb_typeof(design_config) = 'object' AND pg_column_size(design_config) <= 65536);
  END IF;
END;
$$;

COMMIT;
