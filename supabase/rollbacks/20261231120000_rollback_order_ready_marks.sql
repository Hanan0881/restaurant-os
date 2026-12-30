-- Rollback for 20261231120000_order_ready_marks.sql.
-- Removes exactly what that migration added and nothing else.
-- If the app code that uses these RPCs is already deployed, revert/redeploy
-- that code first, otherwise the kitchen/orders pages will call missing functions.
-- Do NOT keep this file inside supabase/migrations/.
BEGIN;

DROP TRIGGER IF EXISTS record_order_ready_mark_after_status_change ON public.orders;
DROP FUNCTION IF EXISTS public.record_order_ready_mark();
DROP FUNCTION IF EXISTS public.kitchen_order_item_times_for_app();
DROP FUNCTION IF EXISTS public.kitchen_order_ready_marks_for_app();
-- Dropping the table also drops its index, policy and grants.
DROP TABLE IF EXISTS public.order_ready_marks;

NOTIFY pgrst, 'reload schema';

COMMIT;