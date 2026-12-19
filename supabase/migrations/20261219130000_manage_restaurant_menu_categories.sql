-- Rename categories and remove unused categories within the current restaurant.
CREATE OR REPLACE FUNCTION public.rename_restaurant_menu_category(p_old_name text, p_new_name text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_restaurant uuid := public.current_restaurant_id();
  v_name text := btrim(p_new_name);
BEGIN
  IF v_restaurant IS NULL OR public.current_staff_role() IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'Restaurant admin access required';
  END IF;
  IF p_old_name IS NULL OR v_name IS NULL OR char_length(v_name) NOT BETWEEN 1 AND 80 THEN
    RAISE EXCEPTION 'Enter a valid category name';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_restaurant::text, 0));
  IF NOT EXISTS (SELECT 1 FROM public.menu_categories WHERE restaurant_id = v_restaurant AND lower(name) = lower(btrim(p_old_name)))
     AND NOT EXISTS (SELECT 1 FROM public.menu_items WHERE restaurant_id = v_restaurant AND lower(btrim(category)) = lower(btrim(p_old_name))) THEN
    RAISE EXCEPTION 'Category not found';
  END IF;
  IF lower(v_name) <> lower(btrim(p_old_name)) AND (
    EXISTS (SELECT 1 FROM public.menu_categories WHERE restaurant_id = v_restaurant AND lower(name) = lower(v_name))
    OR EXISTS (SELECT 1 FROM public.menu_items WHERE restaurant_id = v_restaurant AND lower(btrim(category)) = lower(v_name))
  ) THEN
    RAISE EXCEPTION 'That category already exists';
  END IF;
  UPDATE public.menu_items SET category = v_name
    WHERE restaurant_id = v_restaurant AND lower(btrim(category)) = lower(btrim(p_old_name));
  UPDATE public.menu_categories SET name = v_name
    WHERE restaurant_id = v_restaurant AND lower(name) = lower(btrim(p_old_name));
  IF NOT FOUND THEN
    INSERT INTO public.menu_categories (restaurant_id, name) VALUES (v_restaurant, v_name);
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.delete_restaurant_menu_category(p_name text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_restaurant uuid := public.current_restaurant_id();
BEGIN
  IF v_restaurant IS NULL OR public.current_staff_role() IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'Restaurant admin access required';
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_restaurant::text, 0));
  IF EXISTS (SELECT 1 FROM public.menu_items WHERE restaurant_id = v_restaurant AND lower(btrim(category)) = lower(btrim(p_name))) THEN
    RAISE EXCEPTION 'Move the items to another category before deleting this category';
  END IF;
  DELETE FROM public.menu_categories WHERE restaurant_id = v_restaurant AND lower(name) = lower(btrim(p_name));
END;
$$;

REVOKE ALL ON FUNCTION public.rename_restaurant_menu_category(text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.delete_restaurant_menu_category(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rename_restaurant_menu_category(text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.delete_restaurant_menu_category(text) TO authenticated;
