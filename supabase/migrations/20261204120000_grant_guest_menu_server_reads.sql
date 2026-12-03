-- The guest menu API reads these tables through the server-side Supabase client.
-- RLS bypass does not grant table privileges, so add the explicit read grants.
GRANT SELECT ON public.menu_deals, public.menu_deal_items, public.menu_items TO service_role;

