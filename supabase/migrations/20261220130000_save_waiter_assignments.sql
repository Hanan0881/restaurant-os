create or replace function public.save_waiter_assignments(
  p_waiter_id uuid,
  p_table_ids bigint[]
) returns void
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_restaurant uuid := public.current_restaurant_id();
  v_ids bigint[] := coalesce(
    (select array_agg(distinct x) from unnest(p_table_ids) as x), '{}'
  );
  v_found int;
begin
  if v_restaurant is null
     or public.current_staff_role() not in ('owner', 'admin') then
    raise exception 'Only owner or admin can change waiter assignments';
  end if;

  select count(*) into v_found
  from public.restaurant_tables
  where id = any(v_ids) and restaurant_id = v_restaurant;
  if v_found <> coalesce(array_length(v_ids, 1), 0) then
    raise exception 'Some selected tables were not found';
  end if;

  update public.waiter_table_assignments
  set removed_at = now(), removal_reason = 'manual'
  where restaurant_id = v_restaurant
    and waiter_id = p_waiter_id
    and removed_at is null
    and not (table_id = any(v_ids));

  insert into public.waiter_table_assignments (restaurant_id, table_id, waiter_id)
  select v_restaurant, t, p_waiter_id
  from unnest(v_ids) as t
  where not exists (
    select 1 from public.waiter_table_assignments a
    where a.restaurant_id = v_restaurant
      and a.waiter_id = p_waiter_id
      and a.table_id = t
      and a.removed_at is null
  );
end;
$$;

revoke all on function public.save_waiter_assignments(uuid, bigint[]) from public, anon;
grant execute on function public.save_waiter_assignments(uuid, bigint[]) to authenticated;