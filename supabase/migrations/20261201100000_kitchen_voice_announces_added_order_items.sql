-- Include stable order-item IDs so the kitchen display can detect lines added
-- to an order that is already visible and announce those additions once.
DROP FUNCTION IF EXISTS public.kitchen_order_items_for_app();

CREATE FUNCTION public.kitchen_order_items_for_app()
RETURNS TABLE (
  id bigint,
  order_id bigint,
  menu_item_id bigint,
  item_name text,
  quantity integer
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF public.current_staff_role() IS DISTINCT FROM 'kitchen' THEN
    RAISE EXCEPTION 'This view is only available to kitchen staff.';
  END IF;

  RETURN QUERY
  SELECT order_item.id, order_item.order_id, order_item.menu_item_id,
         order_item.item_name, order_item.quantity
  FROM public.order_items AS order_item
  JOIN public.orders AS restaurant_order ON restaurant_order.id = order_item.order_id
  ORDER BY order_item.order_id, order_item.id;
END;
$$;

REVOKE ALL ON FUNCTION public.kitchen_order_items_for_app() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.kitchen_order_items_for_app() TO authenticated;

NOTIFY pgrst, 'reload schema';
