-- Production v7: pre-planning: week view, move a planned batch / packing job to another date, newer-formula-version warning.
create or replace function public.prod_plan_range(p_from date, p_to date) returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.prod_planner() then raise exception 'Not allowed'; end if;
  if p_to < p_from or p_to - p_from > 31 then raise exception 'Choose at most 31 days'; end if;
  return jsonb_build_object(
    'batches', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'plan_date', p.plan_date, 'floor', p.floor, 'name', f.name, 'kind', f.kind, 'party_name', f.party_name, 'batch_kg', p.batch_kg, 'batch_no', p.batch_no, 'machine', m.name,
        'status', p.status, 'version', v.version, 'latest_version', (select max(version) from public.prod_formula_versions x where x.formula_id = p.formula_id)) order by p.plan_date, p.floor, p.created_at)
      from public.prod_plans p join public.prod_formulas f on f.id = p.formula_id join public.prod_formula_versions v on v.id = p.version_id left join public.prod_machines m on m.id = p.machine_id
      where p.plan_date between p_from and p_to and p.status <> 'cancelled'), '[]'::jsonb),
    'packing', coalesce((select jsonb_agg(jsonb_build_object('id', j.id, 'job_date', j.job_date, 'floor', j.floor, 'product', j.product_name, 'pack_text', j.pack_text, 'target_pcs', j.target_pcs, 'machine', m.name, 'status', j.status) order by j.job_date, j.floor, j.created_at)
      from public.prod_pack_jobs j left join public.prod_machines m on m.id = j.machine_id where j.job_date between p_from and p_to and j.status <> 'cancelled'), '[]'::jsonb));
end $$;

create or replace function public.prod_plan_list(p_date date) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare owner boolean := public.prod_planner();
begin
  if not (public.prod_has_access() or owner) then raise exception 'No production access'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'plan_date', p.plan_date, 'floor', p.floor, 'name', f.name, 'kind', f.kind, 'party_name', f.party_name, 'batch_kg', p.batch_kg, 'batch_no', p.batch_no, 'machine', m.name,
      'status', p.status, 'version', v.version, 'latest_version', case when owner then (select max(version) from public.prod_formula_versions x where x.formula_id = p.formula_id) end, 'started_at', p.started_at, 'finished_at', p.finished_at, 'planned_by_name', p.planned_by_name, 'cancel_reason', p.cancel_reason) order by p.floor, p.created_at)
    from public.prod_plans p join public.prod_formulas f on f.id = p.formula_id join public.prod_formula_versions v on v.id = p.version_id left join public.prod_machines m on m.id = p.machine_id
    where (owner and p.plan_date = p_date) or (not owner and p.status <> 'cancelled' and ((p.plan_date = public.prod_today() and p_date = p.plan_date and p.status <> 'done') or p.status = 'in_progress' and p_date = public.prod_today()))), '[]'::jsonb);
end $$;

create or replace function public.prod_plan_move(p_plan uuid, p_date date) returns void language plpgsql security definer set search_path = public as $$
declare p record;
begin
  if not public.prod_planner() then raise exception 'Not allowed to move a batch'; end if;
  if p_date is null or p_date < public.prod_today() then raise exception 'Choose today or a coming date'; end if;
  select * into p from public.prod_plans where id = p_plan for update; if p.id is null then raise exception 'Batch not found'; end if;
  if p.status <> 'planned' then raise exception 'Only a batch that has not started can be moved'; end if;
  if p.plan_date = p_date then raise exception 'It is already planned for that date'; end if;
  update public.prod_plans set plan_date = p_date where id = p_plan;
  perform public.prod_log('plan_move', p.formula_id, p_plan, p.plan_date || ' -> ' || p_date);
end $$;

create or replace function public.prod_plan_use_latest(p_plan uuid) returns int language plpgsql security definer set search_path = public as $$
declare p record; vid uuid; ver int;
begin
  if not public.prod_planner() then raise exception 'Not allowed'; end if;
  select * into p from public.prod_plans where id = p_plan for update; if p.id is null then raise exception 'Batch not found'; end if;
  if p.status <> 'planned' then raise exception 'Only a batch that has not started can change formula version'; end if;
  select id, version into vid, ver from public.prod_formula_versions where formula_id = p.formula_id order by version desc limit 1;
  if vid = p.version_id then raise exception 'It already uses the latest version'; end if;
  update public.prod_plans set version_id = vid where id = p_plan;
  perform public.prod_log('plan_use_latest', p.formula_id, p_plan, 'now v' || ver);
  return ver;
end $$;

create or replace function public.prod_pack_move(p_job uuid, p_date date) returns void language plpgsql security definer set search_path = public as $$
declare j record;
begin
  if not public.prod_planner() then raise exception 'Not allowed to move packing'; end if;
  if p_date is null or p_date < public.prod_today() then raise exception 'Choose today or a coming date'; end if;
  select * into j from public.prod_pack_jobs where id = p_job for update; if j.id is null then raise exception 'Job not found'; end if;
  if j.status <> 'planned' then raise exception 'Only a job that has not started can be moved'; end if;
  if j.job_date = p_date then raise exception 'It is already planned for that date'; end if;
  update public.prod_pack_jobs set job_date = p_date where id = p_job;
  perform public.prod_log('pack_move', null, j.plan_id, 'job ' || p_job || ': ' || j.job_date || ' -> ' || p_date);
end $$;

revoke execute on function public.prod_plan_range(date,date), public.prod_plan_list(date), public.prod_plan_move(uuid,date), public.prod_plan_use_latest(uuid), public.prod_pack_move(uuid,date) from public, anon;
grant execute on function public.prod_plan_range(date,date), public.prod_plan_list(date), public.prod_plan_move(uuid,date), public.prod_plan_use_latest(uuid), public.prod_pack_move(uuid,date) to authenticated;
