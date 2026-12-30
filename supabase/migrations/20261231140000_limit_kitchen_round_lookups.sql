BEGIN;

CREATE OR REPLACE FUNCTION public.kitchen_order_item_times_for_app()
RETURNS TABLE (id bigint, order_id bigint, created_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF public.current_staff_role() IS DISTINCT FROM 'kitchen' THEN
    RAISE EXCEPTION 'This view is only available to kitchen staff.';
  END IF;
  RETURN QUERY
  SELECT item.id, item.order_id, item.created_at
  FROM public.order_items AS item
  JOIN public.orders AS o
    ON o.id = item.order_id
   AND o.restaurant_id = public.current_restaurant_id()
  WHERE item.restaurant_id = public.current_restaurant_id()
    AND (o.status::text NOT IN ('Completed', 'Cancelled')
      OR EXISTS (SELECT 1 FROM public.order_items AS recent
                 WHERE recent.order_id = o.id
                   AND recent.created_at > now() - interval '48 hours'))
  ORDER BY item.order_id DESC, item.id;
END;
$$;

CREATE OR REPLACE FUNCTION public.kitchen_order_ready_marks_for_app()
RETURNS TABLE (order_id bigint, marked_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF public.current_staff_role() IS DISTINCT FROM 'kitchen' THEN
    RAISE EXCEPTION 'This view is only available to kitchen staff.';
  END IF;
  RETURN QUERY
  SELECT mark.order_id, max(mark.marked_at)
  FROM public.order_ready_marks AS mark
  JOIN public.orders AS o
    ON o.id = mark.order_id
   AND o.restaurant_id = public.current_restaurant_id()
  WHERE mark.restaurant_id = public.current_restaurant_id()
    AND (o.status::text NOT IN ('Completed', 'Cancelled')
      OR mark.marked_at > now() - interval '48 hours')
  GROUP BY mark.order_id
  ORDER BY mark.order_id DESC;
END;
$$;

COMMIT;