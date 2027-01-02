-- ============================================================
-- PHASE 2 DRAFT (live Supabase mein abhi mat chalana)
-- Naya function: create_waiter_dine_in_order_idempotent
--
-- Kya karta hai:
--   Waiter ka phone ek UUID (p_client_ref) bhejta hai. Wahi UUID dobara aaye
--   to naya order nahi banta, purana order wapas milta hai.
--
-- Kaise:
--   * Asli pricing / deals / modifiers wali bhaari logic ko dobara nahi likha.
--     Andar se purana public.create_waiter_dine_in_order(...) hi call hota hai.
--   * Duplicate-check ke liye wahi offline_bill_sync table use hoti hai jo
--     offline POS bill (sync_offline_pos_bill) ke liye pehle se live hai.
--   * Purana function aur table waise ke waise rehte hain. Sirf ek naya
--     function jud raha hai, to kuch toot nahi sakta.
--
-- Test: pehle khaali local Postgres par (baseline.sql se rebuild), phir approval.
-- Rollback (agar kabhi live mein lag jaye aur hatana ho):
--   drop function public.create_waiter_dine_in_order_idempotent(uuid, bigint, text, text, jsonb);
-- ============================================================

create or replace function public.create_waiter_dine_in_order_idempotent(
  p_client_ref uuid,
  p_table_id bigint,
  p_customer_name text,
  p_customer_phone text,
  p_items jsonb
)
returns table(order_id bigint, order_number text, total_amount numeric, already_synced boolean)
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_id bigint;
  v_number text;
  v_total numeric;
begin
  if public.current_staff_role() is distinct from 'waiter' then
    raise exception 'Only a waiter can use waiter order entry.';
  end if;
  if p_client_ref is null then
    raise exception 'client_ref is required.';
  end if;

  -- Ek hi client_ref ke do parallel call ek ke baad ek chalein.
  perform pg_advisory_xact_lock(hashtextextended(p_client_ref::text, 0));

  -- Pehle se sync ho chuka hai? To wahi order wapas do.
  select s.order_id, s.order_number into v_id, v_number
  from public.offline_bill_sync as s
  where s.client_ref = p_client_ref
    and s.restaurant_id = public.current_restaurant_id();

  if v_id is not null then
    select o.total_amount into v_total from public.orders as o where o.id = v_id;
    return query select v_id, v_number, v_total, true;
    return;
  end if;

  -- Naya order: asli function se (pricing, table Occupied, items sab wahi).
  select r.order_id, r.order_number, r.total_amount into v_id, v_number, v_total
  from public.create_waiter_dine_in_order(p_table_id, p_customer_name, p_customer_phone, p_items) as r;

  insert into public.offline_bill_sync (client_ref, order_id, order_number)
  values (p_client_ref, v_id, v_number);

  return query select v_id, v_number, v_total, false;
end;
$function$;

revoke all on function public.create_waiter_dine_in_order_idempotent(uuid, bigint, text, text, jsonb) from public, anon;
grant execute on function public.create_waiter_dine_in_order_idempotent(uuid, bigint, text, text, jsonb) to authenticated;
