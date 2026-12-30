-- Rollback for 20261231130000_guest_table_pin.sql. Removes exactly what it added.
-- Deploy/revert the app code that calls these functions FIRST, otherwise guests
-- cannot open the menu. Do NOT keep this file inside supabase/migrations/.
BEGIN;

DROP FUNCTION IF EXISTS public.guest_table_pin_for_session(uuid, uuid, uuid);
DROP FUNCTION IF EXISTS public.join_guest_table_session(uuid, uuid, text);
DROP FUNCTION IF EXISTS public.start_guest_table_session_for_visitor(uuid, uuid);
DROP TABLE IF EXISTS public.table_session_visitors;
ALTER TABLE public.table_sessions
  DROP COLUMN IF EXISTS join_pin,
  DROP COLUMN IF EXISTS pin_failed_attempts,
  DROP COLUMN IF EXISTS pin_locked_until;

NOTIFY pgrst, 'reload schema';

COMMIT;
