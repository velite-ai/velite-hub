-- Production v8: batch numbers come from Batch Detail (issued before production starts); suggested packing list.
alter table public.prod_plans add column if not exists hub_batch_id uuid references public.hub_batches(id);
alter table public.prod_pack_jobs add column if not exists hub_batch_id uuid references public.hub_batches(id);
create index if not exists prod_plans_hub_batch on public.prod_plans (hub_batch_id);
create index if not exists prod_pack_jobs_hub_batch on public.prod_pack_jobs (hub_batch_id);

create or replace function public.prod_batch_search(p_q text) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare q text := btrim(coalesce(p_q,''));
begin
  if not public.prod_planner() then raise exception 'Not allowed'; end if;
  if length(q) < 2 then return '[]'::jsonb; end if;
  return coalesce((select jsonb_agg(to_jsonb(x)) from (
    select b.id, b.batch_no, b.product_name, b.pack_size, b.firm_id, b.mfg, b.exp, b.batch_size, b.batch_size_unit, b.pieces, b.status,
      exists (select 1 from public.prod_plans p where p.hub_batch_id = b.id and p.status <> 'cancelled') as in_plan
    from public.hub_batches b where b.deleted_at is null and (b.batch_no ilike '%' || q || '%' or b.product_name ilike '%' || q || '%')
    order by (b.batch_no ilike q) desc, b.mfg desc nulls last limit 30) x), '[]'::jsonb);
end $$;

drop function if exists public.prod_plan_add(date, text, uuid, numeric, text, uuid);
create or replace function public.prod_plan_add(p_date date, p_floor text, p_formula uuid, p_kg numeric, p_batch_no text default null, p_machine uuid default null, p_hub_batch uuid default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare vid uuid; pid uuid; who text; nm text; bn text := nullif(btrim(coalesce(p_batch_no,'')),'');
begin
  if not public.prod_planner() then raise exception 'Not allowed to plan a batch'; end if;
  if p_date is null or p_date < public.prod_today() - 7 then raise exception 'Choose today or a coming date'; end if;
  if p_machine is not null and not exists (select 1 from public.prod_machines where id = p_machine and active and floor = p_floor) then raise exception 'That machine is not active on this floor'; end if;
  if p_hub_batch is not null then
    select batch_no into bn from public.hub_batches where id = p_hub_batch and deleted_at is null;
    if bn is null then raise exception 'That batch number was not found in Batch Detail'; end if;
    if exists (select 1 from public.prod_plans where hub_batch_id = p_hub_batch and status <> 'cancelled') then raise exception 'Batch % is already planned in Production', bn; end if;
  end if;
  select id into vid from public.prod_formula_versions where formula_id = p_formula order by version desc limit 1;
  if vid is null then raise exception 'Formula not found'; end if;
  select full_name into who from public.hub_profiles where id = auth.uid();
  insert into public.prod_plans (plan_date, floor, formula_id, version_id, batch_kg, batch_no, hub_batch_id, machine_id, planned_by, planned_by_name)
    values (p_date, p_floor, p_formula, vid, p_kg, bn, p_hub_batch, p_machine, auth.uid(), who) returning id into pid;
  select name into nm from public.prod_formulas where id = p_formula;
  perform public.prod_log('plan_add', p_formula, pid, nm || ' ' || p_kg || ' kg, ' || p_floor || ' floor, ' || p_date || coalesce(', batch ' || bn, ''));
  return pid;
end $$;

drop function if exists public.prod_pack_add(date, uuid, uuid, text, text, text, numeric, int, text, uuid, text);
create or replace function public.prod_pack_add(p_date date, p_plan uuid, p_order uuid, p_product text, p_pack_text text, p_unit text, p_unit_size numeric, p_target int, p_floor text, p_machine uuid default null, p_batch_no text default null, p_hub_batch uuid default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare who text; jid uuid; bulk numeric; hb uuid := p_hub_batch; pn text := regexp_replace(btrim(coalesce(p_product,'')), '\s+', ' ', 'g'); bn text := nullif(btrim(coalesce(p_batch_no,'')),'');
begin
  if not public.prod_planner() then raise exception 'Not allowed to plan packing'; end if;
  if p_date is null or p_date < public.prod_today() - 7 then raise exception 'Choose today or a coming date'; end if;
  if length(pn) < 2 then raise exception 'Product name is missing'; end if;
  if length(btrim(coalesce(p_pack_text,''))) < 1 then raise exception 'Pack size is missing'; end if;
  if p_target is null or p_target <= 0 then raise exception 'Target pieces must be above zero'; end if;
  if p_unit is not null and p_unit not in ('g','ml') then raise exception 'Unit must be g or ml'; end if;
  if p_machine is not null and not exists (select 1 from public.prod_machines where id = p_machine and active and floor = p_floor) then raise exception 'That machine is not active on this floor'; end if;
  if p_order is not null and not exists (select 1 from public.tpo_orders where id = p_order and deleted_at is null) then raise exception 'Order not found'; end if;
  if p_plan is not null then
    if not exists (select 1 from public.prod_plans where id = p_plan and status = 'done') then raise exception 'Only a batch that is marked done can be packed'; end if;
    select (e.entry->>'kg')::numeric into bulk from public.prod_entries e where e.plan_id = p_plan and e.entry->>'type' = 'output' order by e.id desc limit 1;
    if bn is null then select batch_no into bn from public.prod_plans where id = p_plan; end if;
    if hb is null then select hub_batch_id into hb from public.prod_plans where id = p_plan; end if;
  end if;
  if hb is not null then
    select batch_no into bn from public.hub_batches where id = hb and deleted_at is null;
    if bn is null then raise exception 'That batch number was not found in Batch Detail'; end if;
  end if;
  select full_name into who from public.hub_profiles where id = auth.uid();
  insert into public.prod_pack_jobs (job_date, plan_id, tpo_order_id, product_name, batch_no, hub_batch_id, pack_text, unit, unit_size, target_pcs, bulk_kg, floor, machine_id, planned_by, planned_by_name)
    values (p_date, p_plan, p_order, pn, bn, hb, btrim(p_pack_text), p_unit, p_unit_size, p_target, bulk, p_floor, p_machine, auth.uid(), who) returning id into jid;
  perform public.prod_log('pack_add', null, p_plan, pn || ' ' || btrim(p_pack_text) || ' x ' || p_target || ' (job ' || jid || ')' || coalesce(', batch ' || bn, ''));
  return jid;
end $$;

-- suggested packing: open Third-Party orders with packing material Available / Partial and pieces still to pack; finished Velite batches not yet packed
create or replace function public.prod_pack_suggestions() returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.prod_planner() then raise exception 'Not allowed'; end if;
  return jsonb_build_object(
    'orders', coalesce((select jsonb_agg(to_jsonb(s) order by s.go desc, s.exp_date asc nulls last, s.order_date asc) from (
      select o.id as order_id, o.brand_name as brand, o.company_name as company, o.pack_size, o.qty as order_qty, o.order_date, o.expected_dispatch_date as exp_date, o.batch_status,
        o.packing_overall_status as material, (o.pack_go_status is not null and btrim(o.pack_go_status) <> '' and o.pack_go_status !~* '^no') as go,
        greatest(0, o.qty - coalesce(pk.packed, 0)) as remaining,
        (select jsonb_build_object('plan_id', p.id, 'batch_no', p.batch_no, 'output_kg', (select (e.entry->>'kg')::numeric from public.prod_entries e where e.plan_id = p.id and e.entry->>'type' = 'output' order by e.id desc limit 1), 'plan_date', p.plan_date)
           from public.prod_plans p join public.prod_formulas f on f.id = p.formula_id
           where p.status = 'done' and regexp_replace(lower(f.name), '[^a-z0-9]', '', 'g') = regexp_replace(lower(o.brand_name), '[^a-z0-9]', '', 'g') order by p.plan_date desc limit 1) as bulk_batch,
        (select jsonb_build_object('id', b.id, 'batch_no', b.batch_no, 'mfg', b.mfg, 'pack_size', b.pack_size)
           from public.hub_batches b where b.deleted_at is null and regexp_replace(lower(b.product_name), '[^a-z0-9]', '', 'g') = regexp_replace(lower(o.brand_name), '[^a-z0-9]', '', 'g') and b.mfg >= public.prod_today() - 120
           and not exists (select 1 from public.prod_pack_jobs j where j.hub_batch_id = b.id and j.tpo_order_id is distinct from o.id and j.status <> 'cancelled')
           order by (regexp_replace(lower(coalesce(b.pack_size,'')), '[^a-z0-9]', '', 'g') = regexp_replace(lower(coalesce(o.pack_size,'')), '[^a-z0-9]', '', 'g')) desc, b.mfg desc limit 1) as batch_detail,
        (select jsonb_build_object('floor', j.floor, 'machine_id', j.machine_id) from public.prod_pack_jobs j where regexp_replace(lower(j.product_name), '[^a-z0-9]', '', 'g') = regexp_replace(lower(o.brand_name), '[^a-z0-9]', '', 'g') order by j.created_at desc limit 1) as last_line
      from public.tpo_orders o
      left join lateral (select sum(e.qty) packed from public.prod_pack_entries e join public.prod_pack_jobs x on x.id = e.job_id where x.tpo_order_id = o.id and x.status = 'done' and e.kind = 'packed') pk on true
      where o.deleted_at is null and coalesce(o.order_status,'') <> 'Closed' and coalesce(o.batch_status,'') not in ('Order Closed','Production Done','On Hold','Under Designing') and o.production_done_at is null
        and o.order_date >= public.prod_today() - 365 and coalesce(o.qty,0) > 0 and o.packing_overall_status in ('Available','Partial')
        and not exists (select 1 from public.prod_pack_jobs j where j.tpo_order_id = o.id and j.status in ('planned','in_progress'))
        and greatest(0, o.qty - coalesce(pk.packed, 0)) > 0) s), '[]'::jsonb),
    'velite', coalesce((select jsonb_agg(jsonb_build_object('plan_id', p.id, 'product', f.name, 'batch_no', p.batch_no, 'plan_date', p.plan_date,
        'output_kg', (select (e.entry->>'kg')::numeric from public.prod_entries e where e.plan_id = p.id and e.entry->>'type' = 'output' order by e.id desc limit 1)) order by p.plan_date desc)
      from public.prod_plans p join public.prod_formulas f on f.id = p.formula_id
      where p.status = 'done' and f.kind = 'velite' and p.plan_date >= public.prod_today() - 45 and not exists (select 1 from public.prod_pack_jobs j where j.plan_id = p.id and j.status <> 'cancelled')), '[]'::jsonb));
end $$;

revoke execute on function public.prod_batch_search(text), public.prod_plan_add(date,text,uuid,numeric,text,uuid,uuid), public.prod_pack_add(date,uuid,uuid,text,text,text,numeric,int,text,uuid,text,uuid), public.prod_pack_suggestions() from public, anon;
grant execute on function public.prod_batch_search(text), public.prod_plan_add(date,text,uuid,numeric,text,uuid,uuid), public.prod_pack_add(date,uuid,uuid,text,text,text,numeric,int,text,uuid,text,uuid), public.prod_pack_suggestions() to authenticated;
