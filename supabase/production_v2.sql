-- Production v2: a separate "Plan" right (Dinesh, Shiv) besides the "Batches" right (Shiwani). Owners give both.
alter table public.hub_profiles add column if not exists production_plan_access boolean not null default false;

create or replace function public.prod_planner() returns boolean language sql stable security definer set search_path = public as $$
  select public.hub_is_owner() or exists (select 1 from public.hub_profiles where id = auth.uid() and status = 'approved' and production_plan_access) $$;

create or replace function public.prod_formula_list() returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.prod_planner() then raise exception 'Not allowed to plan production'; end if;
  return coalesce((select jsonb_agg(x order by x->>'name') from (
    select jsonb_build_object('id', f.id, 'kind', f.kind, 'party_name', f.party_name, 'name', f.name, 'version', v.version, 'total', case when public.hub_is_owner() then v.total end, 'ingredients', jsonb_array_length(v.lines), 'updated', v.created_at, 'updated_by', v.created_by_name) x
    from public.prod_formulas f join lateral (select * from public.prod_formula_versions where formula_id = f.id order by version desc limit 1) v on true) s), '[]'::jsonb);
end $$;

create or replace function public.prod_plan_add(p_date date, p_floor text, p_formula uuid, p_kg numeric, p_batch_no text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare vid uuid; pid uuid; who text; nm text;
begin
  if not public.prod_planner() then raise exception 'Not allowed to plan a batch'; end if;
  if p_date is null or p_date < public.prod_today() - 7 then raise exception 'Choose today or a coming date'; end if;
  select id into vid from public.prod_formula_versions where formula_id = p_formula order by version desc limit 1;
  if vid is null then raise exception 'Formula not found'; end if;
  select full_name into who from public.hub_profiles where id = auth.uid();
  insert into public.prod_plans (plan_date, floor, formula_id, version_id, batch_kg, batch_no, planned_by, planned_by_name)
    values (p_date, p_floor, p_formula, vid, p_kg, nullif(btrim(coalesce(p_batch_no,'')),''), auth.uid(), who) returning id into pid;
  select name into nm from public.prod_formulas where id = p_formula;
  perform public.prod_log('plan_add', p_formula, pid, nm || ' ' || p_kg || ' kg, ' || p_floor || ' floor, ' || p_date);
  return pid;
end $$;

create or replace function public.prod_plan_cancel(p_plan uuid, p_reason text) returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.prod_planner() then raise exception 'Not allowed to cancel a batch'; end if;
  if length(btrim(coalesce(p_reason,''))) < 3 then raise exception 'Give a reason'; end if;
  update public.prod_plans set status = 'cancelled', cancel_reason = btrim(p_reason) where id = p_plan and status in ('planned','in_progress');
  if not found then raise exception 'This batch cannot be cancelled'; end if;
  perform public.prod_log('plan_cancel', null, p_plan, p_reason);
end $$;

create or replace function public.prod_plan_list(p_date date) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare owner boolean := public.prod_planner();
begin
  if not (public.prod_has_access() or owner) then raise exception 'No production access'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'plan_date', p.plan_date, 'floor', p.floor, 'name', f.name, 'kind', f.kind, 'party_name', f.party_name, 'batch_kg', p.batch_kg, 'batch_no', p.batch_no,
      'status', p.status, 'version', v.version, 'started_at', p.started_at, 'finished_at', p.finished_at, 'planned_by_name', p.planned_by_name, 'cancel_reason', p.cancel_reason) order by p.floor, p.created_at)
    from public.prod_plans p join public.prod_formulas f on f.id = p.formula_id join public.prod_formula_versions v on v.id = p.version_id
    where (owner and p.plan_date = p_date) or (not owner and p.status <> 'cancelled' and ((p.plan_date = public.prod_today() and p_date = p.plan_date and p.status <> 'done') or p.status = 'in_progress' and p_date = public.prod_today()))), '[]'::jsonb);
end $$;

create or replace function public.prod_access_list() returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.hub_is_owner() then raise exception 'Only an owner'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', id, 'full_name', full_name, 'role', role, 'on', production_access, 'plan', production_plan_access) order by full_name) from public.hub_profiles where status = 'approved' and role <> 'owner'), '[]'::jsonb);
end $$;

drop function if exists public.prod_access_set(uuid, boolean);
create or replace function public.prod_access_set(p_user uuid, p_on boolean, p_kind text default 'batch') returns void language plpgsql security definer set search_path = public as $$
declare nm text;
begin
  if not public.hub_is_owner() then raise exception 'Only an owner can give or remove production access'; end if;
  if p_kind = 'plan' then update public.hub_profiles set production_plan_access = p_on where id = p_user returning full_name into nm;
  else update public.hub_profiles set production_access = p_on where id = p_user returning full_name into nm; end if;
  if nm is null then raise exception 'Person not found'; end if;
  perform public.prod_log(case when p_kind = 'plan' then 'plan_' else '' end || case when p_on then 'access_on' else 'access_off' end, null, null, nm);
end $$;

revoke execute on function public.prod_planner(), public.prod_access_set(uuid,boolean,text) from public, anon;
grant execute on function public.prod_planner(), public.prod_access_set(uuid,boolean,text) to authenticated;
revoke execute on function public.prod_formula_list(), public.prod_plan_add(date,text,uuid,numeric,text), public.prod_plan_cancel(uuid,text), public.prod_plan_list(date), public.prod_access_list() from public, anon;
grant execute on function public.prod_formula_list(), public.prod_plan_add(date,text,uuid,numeric,text), public.prod_plan_cancel(uuid,text), public.prod_plan_list(date), public.prod_access_list() to authenticated;

-- the people named by Sanjiv (28 Dec): batches = Shiwani; plan = Dinesh, Shiv
update public.hub_profiles set production_access = true where status = 'approved' and full_name ilike 'Shiwani%';
update public.hub_profiles set production_plan_access = true where status = 'approved' and (full_name ilike 'Dinesh Kumar%' or full_name ilike 'Shiv Sharma%');
