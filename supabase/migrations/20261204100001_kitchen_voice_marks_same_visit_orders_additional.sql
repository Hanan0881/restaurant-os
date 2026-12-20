-- Include the active table visit identifier in the kitchen-only order feed so
-- announcements can distinguish a later ticket from the same guest visit.
DROP FUNCTION IF EXISTS public.kitchen_orders_for_app();

CREATE FUNCTION public.kitchen_orders_for_app()
RETURNS TABLE (
  id bigint,
  order_number text,
  order_type text,
  status text,
  restaurant_table_id bigint,
  created_at timestamptz,
  updated_at timestamptz,
  notes text,
  estimated_minutes integer,
  ready_at timestamptz,
  table_session_id uuid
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
  SELECT restaurant_order.id,
         restaurant_order.order_number,
         restaurant_order.order_type,
         restaurant_order.status,
         restaurant_order.restaurant_table_id,
         restaurant_order.created_at,
         restaurant_order.updated_at,
         restaurant_order.notes,
         restaurant_order.estimated_minutes,
         restaurant_order.ready_at,
         restaurant_order.table_session_id
  FROM public.orders AS restaurant_order
  ORDER BY restaurant_order.created_at DESC;
END;
$$;

REVOKE ALL ON FUNCTION public.kitchen_orders_for_app() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.kitchen_orders_for_app() TO authenticated;

NOTIFY pgrst, 'reload schema';
