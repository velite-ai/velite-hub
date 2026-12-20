-- Production v3: machine list (owners add / edit / switch off), optional machine on a planned batch.
create table if not exists public.prod_machines (
  id uuid primary key default gen_random_uuid(),
  name text not null, name_key text not null,
  floor text not null check (floor in ('ground','first','second')),
  kind text, capacity_kg numeric check (capacity_kg is null or capacity_kg > 0), note text,
  active boolean not null default true,
  created_by uuid, created_at timestamptz not null default now()
);
create unique index if not exists prod_machines_key on public.prod_machines (floor, name_key);
alter table public.prod_machines enable row level security;
revoke all on public.prod_machines from anon, authenticated;
drop trigger if exists prod_machines_keep on public.prod_machines;
create trigger prod_machines_keep before delete on public.prod_machines for each row execute function public.prod_no_delete();

alter table public.prod_plans add column if not exists machine_id uuid references public.prod_machines(id);

create or replace function public.prod_machine_list() returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not (public.prod_has_access() or public.prod_planner()) then raise exception 'No production access'; end if;
  return coalesce((select jsonb_agg(to_jsonb(m) - 'name_key' - 'created_by' order by m.floor, m.name) from public.prod_machines m where public.hub_is_owner() or m.active), '[]'::jsonb);
end $$;

create or replace function public.prod_machine_save(p_id uuid, p_name text, p_floor text, p_kind text, p_capacity numeric, p_note text, p_active boolean default true) returns uuid
language plpgsql security definer set search_path = public as $$
declare nm text := regexp_replace(btrim(coalesce(p_name,'')), '\s+', ' ', 'g'); mid uuid;
begin
  if not public.hub_is_owner() then raise exception 'Only an owner can change the machine list'; end if;
  if length(nm) < 2 or length(nm) > 80 then raise exception 'Machine name must be 2 to 80 letters'; end if;
  if p_floor not in ('ground','first','second') then raise exception 'Choose a floor'; end if;
  if p_id is null then
    if exists (select 1 from public.prod_machines where floor = p_floor and name_key = lower(nm)) then raise exception 'This machine is already on that floor'; end if;
    insert into public.prod_machines (name, name_key, floor, kind, capacity_kg, note, active, created_by)
      values (nm, lower(nm), p_floor, nullif(btrim(coalesce(p_kind,'')),''), p_capacity, nullif(btrim(coalesce(p_note,'')),''), coalesce(p_active,true), auth.uid()) returning id into mid;
    perform public.prod_log('machine_add', null, null, nm || ' (' || p_floor || ')');
  else
    if exists (select 1 from public.prod_machines where floor = p_floor and name_key = lower(nm) and id <> p_id) then raise exception 'This machine is already on that floor'; end if;
    update public.prod_machines set name = nm, name_key = lower(nm), floor = p_floor, kind = nullif(btrim(coalesce(p_kind,'')),''), capacity_kg = p_capacity, note = nullif(btrim(coalesce(p_note,'')),''), active = coalesce(p_active,true) where id = p_id returning id into mid;
    if mid is null then raise exception 'Machine not found'; end if;
    perform public.prod_log('machine_edit', null, null, nm || (case when coalesce(p_active,true) then '' else ' (switched off)' end));
  end if;
  return mid;
end $$;

drop function if exists public.prod_plan_add(date, text, uuid, numeric, text);
create or replace function public.prod_plan_add(p_date date, p_floor text, p_formula uuid, p_kg numeric, p_batch_no text default null, p_machine uuid default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare vid uuid; pid uuid; who text; nm text;
begin
  if not public.prod_planner() then raise exception 'Not allowed to plan a batch'; end if;
  if p_date is null or p_date < public.prod_today() - 7 then raise exception 'Choose today or a coming date'; end if;
  if p_machine is not null and not exists (select 1 from public.prod_machines where id = p_machine and active and floor = p_floor) then raise exception 'That machine is not active on this floor'; end if;
  select id into vid from public.prod_formula_versions where formula_id = p_formula order by version desc limit 1;
  if vid is null then raise exception 'Formula not found'; end if;
  select full_name into who from public.hub_profiles where id = auth.uid();
  insert into public.prod_plans (plan_date, floor, formula_id, version_id, batch_kg, batch_no, machine_id, planned_by, planned_by_name)
    values (p_date, p_floor, p_formula, vid, p_kg, nullif(btrim(coalesce(p_batch_no,'')),''), p_machine, auth.uid(), who) returning id into pid;
  select name into nm from public.prod_formulas where id = p_formula;
  perform public.prod_log('plan_add', p_formula, pid, nm || ' ' || p_kg || ' kg, ' || p_floor || ' floor, ' || p_date);
  return pid;
end $$;

create or replace function public.prod_plan_list(p_date date) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare owner boolean := public.prod_planner();
begin
  if not (public.prod_has_access() or owner) then raise exception 'No production access'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'plan_date', p.plan_date, 'floor', p.floor, 'name', f.name, 'kind', f.kind, 'party_name', f.party_name, 'batch_kg', p.batch_kg, 'batch_no', p.batch_no, 'machine', m.name,
      'status', p.status, 'version', v.version, 'started_at', p.started_at, 'finished_at', p.finished_at, 'planned_by_name', p.planned_by_name, 'cancel_reason', p.cancel_reason) order by p.floor, p.created_at)
    from public.prod_plans p join public.prod_formulas f on f.id = p.formula_id join public.prod_formula_versions v on v.id = p.version_id left join public.prod_machines m on m.id = p.machine_id
    where (owner and p.plan_date = p_date) or (not owner and p.status <> 'cancelled' and ((p.plan_date = public.prod_today() and p_date = p.plan_date and p.status <> 'done') or p.status = 'in_progress' and p_date = public.prod_today()))), '[]'::jsonb);
end $$;

revoke execute on function public.prod_machine_list(), public.prod_machine_save(uuid,text,text,text,numeric,text,boolean), public.prod_plan_add(date,text,uuid,numeric,text,uuid), public.prod_plan_list(date) from public, anon;
grant execute on function public.prod_machine_list(), public.prod_machine_save(uuid,text,text,text,numeric,text,boolean), public.prod_plan_add(date,text,uuid,numeric,text,uuid), public.prod_plan_list(date) to authenticated;
