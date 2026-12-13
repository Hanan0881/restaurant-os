-- Separate internal dashboard theme assignments from public guest menu design.
-- Existing guest themes remain intact and are copied as the initial dashboard
-- theme so current restaurant appearance is preserved when the provider moves.
BEGIN;

CREATE TABLE IF NOT EXISTS public.restaurant_dashboard_themes (
  restaurant_id uuid PRIMARY KEY REFERENCES public.restaurants(id) ON DELETE CASCADE,
  theme_id text NOT NULL CHECK (
    theme_id IN (
      'plum-elegance', 'forest-fresh', 'royal-gold', 'ocean-blue', 'terracotta',
      'minimal-ivory', 'midnight', 'cherry-red', 'lavender', 'modern-teal'
    ) OR theme_id ~ '^custom-[a-z0-9]+$'
  ),
  custom_theme jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT restaurant_dashboard_themes_custom_payload_check CHECK (
    (theme_id LIKE 'custom-%' AND custom_theme IS NOT NULL
      AND custom_theme->>'id' = theme_id AND custom_theme->>'custom' = 'true'
      AND pg_column_size(custom_theme) <= 4096)
    OR (theme_id NOT LIKE 'custom-%' AND custom_theme IS NULL)
  )
);

ALTER TABLE public.restaurant_dashboard_themes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.restaurant_dashboard_themes FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.restaurant_dashboard_themes TO authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.restaurant_dashboard_themes TO service_role;

DROP POLICY IF EXISTS restaurant_dashboard_themes_read_own ON public.restaurant_dashboard_themes;
DROP POLICY IF EXISTS restaurant_dashboard_themes_insert_own ON public.restaurant_dashboard_themes;
DROP POLICY IF EXISTS restaurant_dashboard_themes_update_own ON public.restaurant_dashboard_themes;

CREATE POLICY restaurant_dashboard_themes_read_own
  ON public.restaurant_dashboard_themes FOR SELECT TO authenticated
  USING (restaurant_id = (SELECT public.current_restaurant_id()));

-- Assignment changes are made only by the server-side Super Admin endpoint.
-- Authenticated clients keep tenant-scoped reads but receive no write grants.
REVOKE INSERT, UPDATE, DELETE ON TABLE public.restaurant_guest_themes FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.restaurant_guest_themes TO authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.restaurant_guest_themes TO service_role;

DROP POLICY IF EXISTS restaurant_guest_themes_insert_own ON public.restaurant_guest_themes;
DROP POLICY IF EXISTS restaurant_guest_themes_update_own ON public.restaurant_guest_themes;

ALTER TABLE public.restaurant_guest_themes
  ADD COLUMN IF NOT EXISTS layout_id text NOT NULL DEFAULT 'clean-cart'
  CHECK (layout_id ~ '^[a-z][a-z0-9-]{1,49}$');

-- Keep existing selections visible in the internal dashboard after separation;
-- this does not overwrite either table if the migration is retried.
INSERT INTO public.restaurant_dashboard_themes (restaurant_id, theme_id, custom_theme, updated_at)
SELECT restaurant_id, theme_id, custom_theme, updated_at
FROM public.restaurant_guest_themes
ON CONFLICT (restaurant_id) DO NOTHING;

COMMIT;
