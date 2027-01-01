-- Fix: cashier offline bill sync (orders par cashier INSERT policy nahi hai)
-- 1) SECURITY DEFINER: cashier ka insert ab function ke through hota hai
-- 2) Duplicate check mein restaurant_id filter (definer mein RLS bypass hoti hai)
-- Role check (admin/cashier) aur baaki body pehle jaisi.
begin;

CREATE OR REPLACE FUNCTION public.sync_offline_pos_bill(p_client_ref uuid, p_created_at timestamp with time zone, p_order_type text, p_payment text, p_customer_name text, p_customer_phone text, p_items jsonb)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_id bigint; v_number text; v_total numeric;
begin
  if coalesce(public.current_staff_role(), '') not in ('admin', 'cashier') then
    raise exception 'Sirf admin ya cashier offline bill sync kar sakta hai';
  end if;
  if p_order_type not in ('Takeaway', 'Delivery') or p_payment not in ('Cash', 'Card', 'Online') then
    raise exception 'Offline bill ki type ya payment ghalat hai';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_client_ref::text, 0));
  select order_number into v_number from public.offline_bill_sync
   where client_ref = p_client_ref and restaurant_id = public.current_restaurant_id();
  if v_number is not null then return v_number; end if;

  select sum((i->>'total_price')::numeric) into v_total from jsonb_array_elements(p_items) as i;
  if v_total is null then raise exception 'Bill khali hai'; end if;

  insert into public.orders (order_number, customer_name, customer_phone, order_type, status,
    payment_method, payment_status, subtotal, tax, discount, total_amount, created_by, created_at)
  values ('POS-' || p_client_ref, p_customer_name, p_customer_phone, p_order_type, 'Preparing',
    p_payment, 'Paid', v_total, 0, 0, v_total, auth.uid(), least(p_created_at, now()))
  returning id, order_number into v_id, v_number;

  insert into public.order_items (order_id, menu_item_id, deal_id, item_name, quantity, unit_price, total_price, modifier_option_ids)
  select v_id, i.menu_item_id, i.deal_id, i.item_name, i.quantity, i.unit_price, i.total_price, coalesce(i.modifier_option_ids, '{}')
  from jsonb_populate_recordset(null::public.order_items, p_items) as i;

  insert into public.offline_bill_sync (client_ref, order_id, order_number) values (p_client_ref, v_id, v_number);
  update public.orders set status = 'Completed' where id = v_id;
  return v_number;
end
$function$
;

revoke execute on function public.sync_offline_pos_bill(uuid, timestamptz, text, text, text, text, jsonb) from public, anon;
grant  execute on function public.sync_offline_pos_bill(uuid, timestamptz, text, text, text, text, jsonb) to authenticated, service_role;

commit;
