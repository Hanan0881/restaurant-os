-- Grant the server-only service role the read access used by the guest menu API.
-- Run only on restaurant-os-staging (aqnkooaumbmrvrstdvey).
-- This does not grant these privileges to browser-authenticated users and does
-- not change any RLS policy.

GRANT SELECT ON TABLE
  public.restaurant_settings,
  public.menu_items,
  public.menu_deals,
  public.menu_deal_items,
  public.menu_item_modifier_groups,
  public.menu_item_modifier_options
TO service_role;
