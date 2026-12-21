-- Production v12: raw material needed, grouped by BOM raw material (for a date range), and the BOM code on each line of a batch sheet.
create or replace function public.prod_rm_need(p_from date, p_to date, p_open_only boolean default true) returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.prod_planner() then raise exception 'Not allowed'; end if;
  if p_to < p_from or p_to - p_from > 31 then raise exception 'Choose at most 31 days'; end if;
  return (
    with b as (
      select p.id, p.plan_date, f.name as product, p.batch_kg, p.status, v.lines
      from public.prod_plans p join public.prod_formulas f on f.id = p.formula_id join public.prod_formula_versions v on v.id = p.version_id
      where p.plan_date between p_from and p_to and p.status <> 'cancelled' and (not p_open_only or p.status in ('planned','in_progress'))),
    l as (
      select b.id, b.plan_date, b.product, b.batch_kg, b.status, e->>'ingredient' as ing,
             coalesce(s.canonical_id, nullif(e->>'rm_id','')) as rm_id, (e->>'qty')::numeric * b.batch_kg / 100 as kg
      from b cross join lateral jsonb_array_elements(b.lines) e left join public.prod_rm_same s on s.rm_id = e->>'rm_id'),
    g as (
      select coalesce(l.rm_id, 'name:' || lower(l.ing)) as k, l.rm_id, coalesce(max(r.name), max(l.ing)) as name, sum(l.kg) as kg, count(distinct l.id) as batches,
             jsonb_agg(jsonb_build_object('plan_id', l.id, 'date', l.plan_date, 'product', l.product, 'batch_kg', l.batch_kg, 'status', l.status, 'kg', round(l.kg, 3)) order by l.plan_date, l.product) as uses
      from l left join public.bom_raw_materials r on r.id = l.rm_id group by 1, 2)
    select jsonb_build_object('items', coalesce((select jsonb_agg(jsonb_build_object('rm_id', rm_id, 'name', name, 'kg', round(kg, 3), 'batches', batches, 'uses', uses) order by name) from g), '[]'::jsonb),
      'batches', (select count(*) from b), 'total_kg', coalesce((select round(sum(kg), 3) from l), 0)));
end $$;

create or replace function public.prod_plan_open(p_plan uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare p record; f record; v record; owner boolean := public.hub_is_owner(); k numeric;
begin
  if not public.prod_has_access() then raise exception 'No production access'; end if;
  select * into p from public.prod_plans where id = p_plan; if p.id is null then raise exception 'Batch not found'; end if;
  if not owner and (p.status in ('cancelled','done') or (p.plan_date <> public.prod_today() and p.status <> 'in_progress')) then raise exception 'This batch is not open for you today'; end if;
  select * into f from public.prod_formulas where id = p.formula_id; select * into v from public.prod_formula_versions where id = p.version_id;
  k := p.batch_kg / 100;
  perform public.prod_log('formula_view', p.formula_id, p.id, f.name || ' v' || v.version || ' for ' || p.batch_kg || ' kg');
  return jsonb_build_object('id', p.id, 'plan_date', p.plan_date, 'floor', p.floor, 'name', f.name, 'kind', f.kind, 'party_name', f.party_name, 'version', v.version, 'batch_kg', p.batch_kg, 'batch_no', p.batch_no, 'status', p.status,
    'total_per_100', v.total, 'yield_kg', p.batch_kg, 'weigh_total', round(v.total * k, 3),
    'lines', (select jsonb_agg(jsonb_build_object('sr', (e->>'sr')::int, 'ingredient', e->>'ingredient', 'unit', 'KG', 'qty', round((e->>'qty')::numeric * k, 3), 'rm_id', coalesce((select canonical_id from public.prod_rm_same where rm_id = e->>'rm_id'), e->>'rm_id')) order by (e->>'sr')::int) from jsonb_array_elements(v.lines) e));
end $$;

revoke execute on function public.prod_rm_need(date,date,boolean), public.prod_plan_open(uuid) from public, anon;
grant execute on function public.prod_rm_need(date,date,boolean), public.prod_plan_open(uuid) to authenticated;
