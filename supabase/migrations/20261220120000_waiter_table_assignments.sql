-- =====================================================================
-- Waiter–Table Assignments + History  (DRAFT, needs independent review)
-- =====================================================================

-- 1) Composite keys so FKs can enforce "same restaurant"
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'restaurant_tables_id_restaurant_uniq') then
    alter table public.restaurant_tables
      add constraint restaurant_tables_id_restaurant_uniq unique (id, restaurant_id);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'staff_members_user_restaurant_uniq') then
    alter table public.staff_members
      add constraint staff_members_user_restaurant_uniq unique (user_id, restaurant_id);
  end if;
end $$;

-- 2) Tables
create table if not exists public.waiter_table_assignments (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id),
  table_id bigint not null,
  waiter_id uuid not null,
  assigned_at timestamptz not null default now(),
  assigned_by uuid,
  waiter_name_snapshot text,
  table_number_snapshot text,
  removal_reason text,
  removed_at timestamptz,
  removed_by uuid,
  constraint wta_table_same_restaurant
    foreign key (table_id, restaurant_id)
    references public.restaurant_tables (id, restaurant_id) on delete cascade,
  constraint wta_waiter_same_restaurant
    foreign key (waiter_id, restaurant_id)
    references public.staff_members (user_id, restaurant_id) on delete cascade
);

-- Duplicate active assignment rok do; multiple waiters/table allowed
create unique index if not exists wta_active_unique
  on public.waiter_table_assignments (table_id, waiter_id) where removed_at is null;
create index if not exists wta_restaurant_active_idx
  on public.waiter_table_assignments (restaurant_id) where removed_at is null;
create index if not exists wta_waiter_active_idx
  on public.waiter_table_assignments (waiter_id) where removed_at is null;

-- History: koi FK nahi (snapshots hi source of truth)
create table if not exists public.waiter_assignment_history (
  id uuid primary key default gen_random_uuid(),
  assignment_id uuid,
  restaurant_id uuid not null,
  restaurant_name_snapshot text,
  table_id bigint,
  table_number_snapshot text,
  waiter_id uuid,
  waiter_name_snapshot text,
  actor_user_id uuid,
  actor_name_snapshot text,
  action text not null check (action in ('assigned','removed')),
  removal_reason text,
  assignment_started_at timestamptz,
  assignment_ended_at timestamptz,
  occurred_at timestamptz not null default now()
);
create index if not exists wah_restaurant_time_idx
  on public.waiter_assignment_history (restaurant_id, occurred_at desc);

-- 3) Triggers (SECURITY DEFINER, search_path pinned)

-- 3a) Insert: waiter role check, snapshots, actor session se
create or replace function public.wta_before_insert()
returns trigger language plpgsql security definer
set search_path = public, pg_temp as $$
declare v_role text; v_name text; v_tnum text;
begin
  select role, coalesce(display_name, email) into v_role, v_name
    from public.staff_members
    where user_id = new.waiter_id and restaurant_id = new.restaurant_id;
  if v_role is distinct from 'waiter' then
    raise exception 'assigned staff member must have role waiter';
  end if;
  select table_number into v_tnum from public.restaurant_tables
    where id = new.table_id and restaurant_id = new.restaurant_id;
  new.waiter_name_snapshot := v_name;
  new.table_number_snapshot := v_tnum;
  new.assigned_at := now();
  new.assigned_by := auth.uid();      -- client ki value ignore
  new.removed_at := null;
  new.removed_by := null;
  new.removal_reason := null;
  return new;
end $$;

drop trigger if exists wta_before_insert on public.waiter_table_assignments;
create trigger wta_before_insert before insert on public.waiter_table_assignments
  for each row execute function public.wta_before_insert();

-- 3b) Update: sirf "removal" allowed, baaki columns immutable
create or replace function public.wta_before_update()
returns trigger language plpgsql security definer
set search_path = public, pg_temp as $$
begin
  if old.removed_at is not null then
    raise exception 'removed assignment cannot be modified';
  end if;
  if new.id is distinct from old.id
     or new.restaurant_id is distinct from old.restaurant_id
     or new.table_id is distinct from old.table_id
     or new.waiter_id is distinct from old.waiter_id
     or new.assigned_at is distinct from old.assigned_at
     or new.assigned_by is distinct from old.assigned_by
     or new.waiter_name_snapshot is distinct from old.waiter_name_snapshot
     or new.table_number_snapshot is distinct from old.table_number_snapshot then
    raise exception 'only removal fields may be updated';
  end if;
  if new.removed_at is null then
    raise exception 'update is only allowed to remove an assignment';
  end if;
  new.removed_at := now();
  new.removed_by := auth.uid();
  return new;
end $$;

drop trigger if exists wta_before_update on public.waiter_table_assignments;
create trigger wta_before_update before update on public.waiter_table_assignments
  for each row execute function public.wta_before_update();

-- 3c) History writer (insert aur removal dono)
create or replace function public.wta_write_history()
returns trigger language plpgsql security definer
set search_path = public, pg_temp as $$
declare v_actor uuid := auth.uid(); v_actor_name text; v_rname text;
begin
  select coalesce(display_name, email) into v_actor_name
    from public.staff_members where user_id = v_actor;
  if v_actor is null then v_actor_name := 'system'; end if;
  select name into v_rname from public.restaurants where id = new.restaurant_id;

  if tg_op = 'INSERT' then
    insert into public.waiter_assignment_history
      (assignment_id, restaurant_id, restaurant_name_snapshot, table_id, table_number_snapshot,
       waiter_id, waiter_name_snapshot, actor_user_id, actor_name_snapshot, action,
       assignment_started_at, occurred_at)
    values
      (new.id, new.restaurant_id, v_rname, new.table_id, new.table_number_snapshot,
       new.waiter_id, new.waiter_name_snapshot, v_actor, v_actor_name, 'assigned',
       new.assigned_at, now());
  elsif old.removed_at is null and new.removed_at is not null then
    insert into public.waiter_assignment_history
      (assignment_id, restaurant_id, restaurant_name_snapshot, table_id, table_number_snapshot,
       waiter_id, waiter_name_snapshot, actor_user_id, actor_name_snapshot, action,
       removal_reason, assignment_started_at, assignment_ended_at, occurred_at)
    values
      (new.id, new.restaurant_id, v_rname, new.table_id, new.table_number_snapshot,
       new.waiter_id, new.waiter_name_snapshot, v_actor, v_actor_name, 'removed',
       new.removal_reason, new.assigned_at, new.removed_at, now());
  end if;
  return new;
end $$;

drop trigger if exists wta_history_ins on public.waiter_table_assignments;
create trigger wta_history_ins after insert on public.waiter_table_assignments
  for each row execute function public.wta_write_history();
drop trigger if exists wta_history_upd on public.waiter_table_assignments;
create trigger wta_history_upd after update on public.waiter_table_assignments
  for each row execute function public.wta_write_history();

-- 3d) Table delete: pehle active assignments remove (history), phir FK cascade
create or replace function public.wta_on_table_delete()
returns trigger language plpgsql security definer
set search_path = public, pg_temp as $$
begin
  update public.waiter_table_assignments
     set removed_at = now(), removal_reason = 'table_deleted'
   where table_id = old.id and removed_at is null;
  return old;
end $$;
drop trigger if exists wta_on_table_delete on public.restaurant_tables;
create trigger wta_on_table_delete before delete on public.restaurant_tables
  for each row execute function public.wta_on_table_delete();

-- 3e) Staff delete
create or replace function public.wta_on_staff_delete()
returns trigger language plpgsql security definer
set search_path = public, pg_temp as $$
begin
  update public.waiter_table_assignments
     set removed_at = now(), removal_reason = 'waiter_removed'
   where waiter_id = old.user_id and removed_at is null;
  return old;
end $$;
drop trigger if exists wta_on_staff_delete on public.staff_members;
create trigger wta_on_staff_delete before delete on public.staff_members
  for each row execute function public.wta_on_staff_delete();

-- 3f) Staff role change / restaurant change
create or replace function public.wta_on_staff_update()
returns trigger language plpgsql security definer
set search_path = public, pg_temp as $$
begin
  if old.role = 'waiter' and (new.role is distinct from 'waiter'
     or new.restaurant_id is distinct from old.restaurant_id) then
    update public.waiter_table_assignments
       set removed_at = now(),
           removal_reason = case when new.role is distinct from 'waiter'
                                 then 'waiter_role_changed' else 'waiter_removed' end
     where waiter_id = old.user_id and removed_at is null;
    if new.restaurant_id is distinct from old.restaurant_id then
      delete from public.waiter_table_assignments where waiter_id = old.user_id;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists wta_on_staff_update on public.staff_members;
create trigger wta_on_staff_update before update of role, restaurant_id on public.staff_members
  for each row execute function public.wta_on_staff_update();

-- 3g) Restaurant deactivate
create or replace function public.wta_on_restaurant_deactivate()
returns trigger language plpgsql security definer
set search_path = public, pg_temp as $$
begin
  if old.is_active is true and new.is_active is not true then
    update public.waiter_table_assignments
       set removed_at = now(), removal_reason = 'restaurant_deactivated'
     where restaurant_id = old.id and removed_at is null;
  end if;
  return new;
end $$;
drop trigger if exists wta_on_restaurant_deactivate on public.restaurants;
create trigger wta_on_restaurant_deactivate after update of is_active on public.restaurants
  for each row execute function public.wta_on_restaurant_deactivate();

-- 4) RLS + grants
alter table public.waiter_table_assignments enable row level security;
alter table public.waiter_assignment_history enable row level security;

revoke all on public.waiter_table_assignments from anon, public;
revoke all on public.waiter_assignment_history from anon, public;
grant select, insert, update on public.waiter_table_assignments to authenticated;
grant select, delete on public.waiter_assignment_history to authenticated;

-- Note: current_staff_role() owner ko 'admin' deta hai, aur workspace-selected
-- super admin ko bhi 'admin'. Bina workspace ke current_restaurant_id() NULL hota
-- hai, to koi row match nahi karti.

drop policy if exists wta_select on public.waiter_table_assignments;
-- Manager: apne restaurant ki rows (removed bhi, taaki remove-update chal sake).
-- Waiter: sirf apni active rows. App active list ke liye removed_at is null filter lagata hai.
create policy wta_select on public.waiter_table_assignments for select to authenticated
using (
  restaurant_id = public.current_restaurant_id()
  and (
    public.current_staff_role() in ('owner','admin')
    or (waiter_id = auth.uid() and removed_at is null)
  )
);

drop policy if exists wta_insert on public.waiter_table_assignments;
-- Sirf manager, sirf apne selected restaurant mein.
create policy wta_insert on public.waiter_table_assignments for insert to authenticated
with check (
  restaurant_id = public.current_restaurant_id()
  and public.current_staff_role() in ('owner','admin')
);

drop policy if exists wta_update on public.waiter_table_assignments;
-- Sirf manager active row ko remove kar sakta hai (trigger baaki fields lock karta hai).
create policy wta_update on public.waiter_table_assignments for update to authenticated
using (
  removed_at is null
  and restaurant_id = public.current_restaurant_id()
  and public.current_staff_role() in ('owner','admin')
)
with check (
  restaurant_id = public.current_restaurant_id()
);
-- DELETE policy intentionally nahi: removal soft hai.

drop policy if exists wah_select on public.waiter_assignment_history;
-- Sirf manager, apne restaurant ki history.
create policy wah_select on public.waiter_assignment_history for select to authenticated
using (
  restaurant_id = public.current_restaurant_id()
  and public.current_staff_role() in ('owner','admin')
);

drop policy if exists wah_delete on public.waiter_assignment_history;
-- Sirf manager, apne restaurant ki history delete. INSERT/UPDATE ki koi policy nahi.
create policy wah_delete on public.waiter_assignment_history for delete to authenticated
using (
  restaurant_id = public.current_restaurant_id()
  and public.current_staff_role() in ('owner','admin')
);

-- 5) Count + delete RPCs: SECURITY INVOKER, to RLS hi gate karti hai.
create or replace function public.count_waiter_assignment_history(
  p_ids uuid[] default null, p_action text default null, p_waiter_id uuid default null,
  p_table_id bigint default null, p_from timestamptz default null, p_to timestamptz default null)
returns bigint language sql stable security invoker set search_path = public, pg_temp as $$
  select count(*) from public.waiter_assignment_history h
  where (p_ids is null or h.id = any(p_ids))
    and (p_action is null or h.action = p_action)
    and (p_waiter_id is null or h.waiter_id = p_waiter_id)
    and (p_table_id is null or h.table_id = p_table_id)
    and (p_from is null or h.occurred_at >= p_from)
    and (p_to is null or h.occurred_at <= p_to);
$$;

create or replace function public.delete_waiter_assignment_history(
  p_ids uuid[] default null, p_action text default null, p_waiter_id uuid default null,
  p_table_id bigint default null, p_from timestamptz default null, p_to timestamptz default null)
returns bigint language plpgsql security invoker set search_path = public, pg_temp as $$
declare n bigint;
begin
  with d as (
    delete from public.waiter_assignment_history h
    where (p_ids is null or h.id = any(p_ids))
      and (p_action is null or h.action = p_action)
      and (p_waiter_id is null or h.waiter_id = p_waiter_id)
      and (p_table_id is null or h.table_id = p_table_id)
      and (p_from is null or h.occurred_at >= p_from)
      and (p_to is null or h.occurred_at <= p_to)
    returning 1)
  select count(*) into n from d;
  return n;
end $$;

revoke all on function public.count_waiter_assignment_history(uuid[],text,uuid,bigint,timestamptz,timestamptz) from public, anon;
revoke all on function public.delete_waiter_assignment_history(uuid[],text,uuid,bigint,timestamptz,timestamptz) from public, anon;
grant execute on function public.count_waiter_assignment_history(uuid[],text,uuid,bigint,timestamptz,timestamptz) to authenticated;
grant execute on function public.delete_waiter_assignment_history(uuid[],text,uuid,bigint,timestamptz,timestamptz) to authenticated;
