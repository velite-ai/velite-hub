-- Production v4: downtime log (append-only) and plan-versus-actual report.
create table if not exists public.prod_downtime (
  id bigint generated always as identity primary key,
  floor text not null check (floor in ('ground','first','second')),
  machine_id uuid references public.prod_machines(id),
  plan_id uuid references public.prod_plans(id),
  started_at timestamptz not null, ended_at timestamptz not null,
  minutes int not null check (minutes > 0 and minutes <= 1440),
  reason text not null check (reason in ('breakdown','power_cut','waiting_material','waiting_qc','cleaning','no_manpower','other')),
  note text, by_id uuid, by_name text, at timestamptz not null default now()
);
create index if not exists prod_downtime_start on public.prod_downtime (started_at);
alter table public.prod_downtime enable row level security;
revoke all on public.prod_downtime from anon, authenticated;
drop trigger if exists prod_downtime_keep on public.prod_downtime;
create trigger prod_downtime_keep before update or delete on public.prod_downtime for each row execute function public.prod_no_change();

create or replace function public.prod_downtime_add(p_floor text, p_machine uuid, p_plan uuid, p_start timestamptz, p_end timestamptz, p_reason text, p_note text default null) returns bigint
language plpgsql security definer set search_path = public as $$
declare who text; mins int; did bigint;
begin
  if not (public.prod_has_access() or public.prod_planner()) then raise exception 'No production access'; end if;
  if p_start is null or p_end is null or p_end <= p_start then raise exception 'The end time must be after the start time'; end if;
  if p_end > now() + interval '5 minutes' then raise exception 'The end time cannot be in the future'; end if;
  if p_start < now() - interval '3 days' then raise exception 'Downtime older than 3 days cannot be entered'; end if;
  mins := ceil(extract(epoch from (p_end - p_start)) / 60);
  if mins > 1440 then raise exception 'Downtime longer than 24 hours: split it by day'; end if;
  if p_machine is not null and not exists (select 1 from public.prod_machines where id = p_machine and floor = p_floor) then raise exception 'That machine is not on this floor'; end if;
  select full_name into who from public.hub_profiles where id = auth.uid();
  insert into public.prod_downtime (floor, machine_id, plan_id, started_at, ended_at, minutes, reason, note, by_id, by_name)
    values (p_floor, p_machine, p_plan, p_start, p_end, mins, p_reason, left(nullif(btrim(coalesce(p_note,'')),''), 300), auth.uid(), who) returning id into did;
  perform public.prod_log('downtime_add', null, p_plan, p_floor || ' ' || mins || ' min ' || p_reason);
  return did;
end $$;

create or replace function public.prod_downtime_list(p_from date, p_to date) returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not (public.prod_has_access() or public.prod_planner()) then raise exception 'No production access'; end if;
  if p_to - p_from > 92 then raise exception 'Choose at most 3 months'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'floor', d.floor, 'machine', m.name, 'plan_id', d.plan_id, 'product', f.name, 'started_at', d.started_at, 'ended_at', d.ended_at, 'minutes', d.minutes, 'reason', d.reason, 'note', d.note, 'by_name', d.by_name) order by d.started_at desc)
    from public.prod_downtime d left join public.prod_machines m on m.id = d.machine_id left join public.prod_plans p on p.id = d.plan_id left join public.prod_formulas f on f.id = p.formula_id
    where (d.started_at at time zone 'Asia/Kolkata')::date between p_from and p_to), '[]'::jsonb);
end $$;

-- one row per planned batch with what was actually made
create or replace function public.prod_actual_report(p_from date, p_to date) returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.prod_planner() then raise exception 'Not allowed'; end if;
  if p_to - p_from > 92 then raise exception 'Choose at most 3 months'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'plan_date', p.plan_date, 'floor', p.floor, 'product', f.name, 'kind', f.kind, 'batch_no', p.batch_no, 'machine', m.name, 'planned_kg', p.batch_kg, 'status', p.status,
      'started_at', p.started_at, 'finished_at', p.finished_at,
      'output_kg', (select (e.entry->>'kg')::numeric from public.prod_entries e where e.plan_id = p.id and e.entry->>'type' = 'output' order by e.id desc limit 1),
      'downtime_min', coalesce((select sum(minutes) from public.prod_downtime d where d.plan_id = p.id), 0)) order by p.plan_date, p.floor, p.created_at)
    from public.prod_plans p join public.prod_formulas f on f.id = p.formula_id left join public.prod_machines m on m.id = p.machine_id
    where p.plan_date between p_from and p_to), '[]'::jsonb);
end $$;

revoke execute on function public.prod_downtime_add(text,uuid,uuid,timestamptz,timestamptz,text,text), public.prod_downtime_list(date,date), public.prod_actual_report(date,date) from public, anon;
grant execute on function public.prod_downtime_add(text,uuid,uuid,timestamptz,timestamptz,text,text), public.prod_downtime_list(date,date), public.prod_actual_report(date,date) to authenticated;
