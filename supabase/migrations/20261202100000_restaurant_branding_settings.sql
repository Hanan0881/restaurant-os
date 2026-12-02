ALTER TABLE public.restaurant_settings
  ADD COLUMN IF NOT EXISTS heading_background_image_url text,
  ADD COLUMN IF NOT EXISTS heading_background_opacity integer NOT NULL DEFAULT 18
    CHECK (heading_background_opacity BETWEEN 0 AND 50);

CREATE OR REPLACE FUNCTION public.restaurant_branding_for_app()
RETURNS TABLE (
  restaurant_name text,
  heading_background_image_url text,
  heading_background_opacity integer
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(NULLIF(settings.restaurant_name, ''), 'Restaurant OS'),
         settings.heading_background_image_url,
         settings.heading_background_opacity
  FROM public.restaurant_settings AS settings
  WHERE settings.id = 1;
$$;

REVOKE ALL ON FUNCTION public.restaurant_branding_for_app() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.restaurant_branding_for_app() TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
