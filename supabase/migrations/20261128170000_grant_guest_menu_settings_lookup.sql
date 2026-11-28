-- The server-side guest-menu endpoint uses the Supabase service role to read
-- whether geofencing is configured. RLS remains enabled for all other access.
GRANT SELECT ON TABLE public.restaurant_settings TO service_role;
