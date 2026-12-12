-- Store only the intentionally public restaurant theme palette. Do not expose
-- restaurant_settings or other private tenant settings to QR menu visitors.
BEGIN;

CREATE TABLE IF NOT EXISTS public.restaurant_guest_themes (
  restaurant_id uuid PRIMARY KEY REFERENCES public.restaurants(id) ON DELETE CASCADE,
  theme_id text NOT NULL CHECK (
    theme_id IN (
      'plum-elegance', 'forest-fresh', 'royal-gold', 'ocean-blue', 'terracotta',
      'minimal-ivory', 'midnight', 'cherry-red', 'lavender', 'modern-teal'
    ) OR theme_id ~ '^custom-[a-z0-9]+$'
  ),
  custom_theme jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT restaurant_guest_themes_custom_payload_check CHECK (
    (theme_id LIKE 'custom-%' AND custom_theme IS NOT NULL
      AND custom_theme->>'id' = theme_id AND custom_theme->>'custom' = 'true'
      AND pg_column_size(custom_theme) <= 4096)
    OR (theme_id NOT LIKE 'custom-%' AND custom_theme IS NULL)
  )
);

ALTER TABLE public.restaurant_guest_themes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.restaurant_guest_themes FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE ON TABLE public.restaurant_guest_themes TO authenticated;
GRANT SELECT ON TABLE public.restaurant_guest_themes TO service_role;

CREATE POLICY restaurant_guest_themes_read_own
  ON public.restaurant_guest_themes FOR SELECT TO authenticated
  USING (restaurant_id = (SELECT public.current_restaurant_id()));

CREATE POLICY restaurant_guest_themes_insert_own
  ON public.restaurant_guest_themes FOR INSERT TO authenticated
  WITH CHECK (
    restaurant_id = (SELECT public.current_restaurant_id())
    AND (SELECT public.current_staff_role()) = 'admin'
  );

CREATE POLICY restaurant_guest_themes_update_own
  ON public.restaurant_guest_themes FOR UPDATE TO authenticated
  USING (
    restaurant_id = (SELECT public.current_restaurant_id())
    AND (SELECT public.current_staff_role()) = 'admin'
  )
  WITH CHECK (
    restaurant_id = (SELECT public.current_restaurant_id())
    AND (SELECT public.current_staff_role()) = 'admin'
  );

COMMIT;
