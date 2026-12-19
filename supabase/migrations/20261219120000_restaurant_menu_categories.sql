-- Categories can exist before any menu items are assigned to them.
CREATE TABLE IF NOT EXISTS public.menu_categories (
  restaurant_id uuid NOT NULL DEFAULT public.current_restaurant_id() REFERENCES public.restaurants(id),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 80 AND name = btrim(name)),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS menu_categories_restaurant_name_unique
  ON public.menu_categories (restaurant_id, lower(name));
ALTER TABLE public.menu_categories ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.menu_categories FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.menu_categories TO authenticated;
CREATE POLICY menu_categories_read ON public.menu_categories FOR SELECT TO authenticated
  USING (restaurant_id = (SELECT public.current_restaurant_id()) AND (SELECT public.current_staff_role()) IN ('admin', 'kitchen', 'waiter'));
CREATE POLICY menu_categories_insert ON public.menu_categories FOR INSERT TO authenticated
  WITH CHECK (restaurant_id = (SELECT public.current_restaurant_id()) AND (SELECT public.current_staff_role()) = 'admin');
