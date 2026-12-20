-- Production v5: packing jobs (step 1). A job packs bulk from a finished batch (any batch marked done) and may be tied to a Third-Party order
-- (only used to fill in the product / pack size / quantity for now; "packed" is not written back to the order yet).
create table if not exists public.prod_pack_jobs (
  id uuid primary key default gen_random_uuid(),
  job_date date not null,
  plan_id uuid references public.prod_plans(id),
  tpo_order_id uuid references public.tpo_orders(id),
  product_name text not null, batch_no text,
  pack_text text not null,
  unit text check (unit in ('g','ml')), unit_size numeric check (unit_size is null or unit_size > 0),
  target_pcs int not null check (target_pcs > 0),
  bulk_kg numeric check (bulk_kg is null or bulk_kg > 0),
  floor text not null check (floor in ('ground','first','second')),
  machine_id uuid references public.prod_machines(id),
  status text not null default 'planned' check (status in ('planned','in_progress','done','cancelled')),
  planned_by uuid, planned_by_name text, created_at timestamptz not null default now(),
  started_at timestamptz, finished_at timestamptz, cancel_reason text
);
create index if not exists prod_pack_jobs_date on public.prod_pack_jobs (job_date);
create table if not exists public.prod_pack_entries (
  id bigint generated always as identity primary key,
  job_id uuid not null references public.prod_pack_jobs(id),
  kind text not null check (kind in ('filled','packed','rejected','leftover_kg','note')),
  qty numeric check (qty is null or qty >= 0), note text,
  by_id uuid, by_name text, at timestamptz not null default now()
);
create index if not exists prod_pack_entries_job on public.prod_pack_entries (job_id, at);
create index if not exists prod_pack_jobs_plan on public.prod_pack_jobs (plan_id);
create index if not exists prod_pack_jobs_order on public.prod_pack_jobs (tpo_order_id);
create index if not exists prod_pack_jobs_machine on public.prod_pack_jobs (machine_id);
alter table public.prod_pack_jobs enable row level security;
alter table public.prod_pack_entries enable row level security;
revoke all on public.prod_pack_jobs, public.prod_pack_entries from anon, authenticated;
drop trigger if exists prod_pack_jobs_keep on public.prod_pack_jobs;
create trigger prod_pack_jobs_keep before delete on public.prod_pack_jobs for each row execute function public.prod_no_delete();
drop trigger if exists prod_pack_entries_keep on public.prod_pack_entries;
create trigger prod_pack_entries_keep before update or delete on public.prod_pack_entries for each row execute function public.prod_no_change();

-- what can be packed: finished batches of the last 45 days, and open Third-Party orders
create or replace function public.prod_pack_sources() returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.prod_planner() then raise exception 'Not allowed to plan packing'; end if;
  return jsonb_build_object(
    'batches', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'product', f.name, 'kind', f.kind, 'party_name', f.party_name, 'batch_no', p.batch_no, 'plan_date', p.plan_date, 'planned_kg', p.batch_kg,
        'output_kg', (select (e.entry->>'kg')::numeric from public.prod_entries e where e.plan_id = p.id and e.entry->>'type' = 'output' order by e.id desc limit 1)) order by p.plan_date desc)
      from public.prod_plans p join public.prod_formulas f on f.id = p.formula_id where p.status = 'done' and p.plan_date >= public.prod_today() - 45), '[]'::jsonb),
    'orders', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'brand', o.brand_name, 'company', o.company_name, 'pack_size', o.pack_size, 'qty', o.qty, 'order_date', o.order_date) order by o.order_date desc)
      from (select * from public.tpo_orders where deleted_at is null and order_status = 'New' and production_done_at is null and order_date >= public.prod_today() - 365 order by order_date desc limit 300) o), '[]'::jsonb));
end $$;

create or replace function public.prod_pack_add(p_date date, p_plan uuid, p_order uuid, p_product text, p_pack_text text, p_unit text, p_unit_size numeric, p_target int, p_floor text, p_machine uuid default null, p_batch_no text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare who text; jid uuid; bulk numeric; pn text := regexp_replace(btrim(coalesce(p_product,'')), '\s+', ' ', 'g'); bn text := nullif(btrim(coalesce(p_batch_no,'')),'');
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
  end if;
  select full_name into who from public.hub_profiles where id = auth.uid();
  insert into public.prod_pack_jobs (job_date, plan_id, tpo_order_id, product_name, batch_no, pack_text, unit, unit_size, target_pcs, bulk_kg, floor, machine_id, planned_by, planned_by_name)
    values (p_date, p_plan, p_order, pn, bn, btrim(p_pack_text), p_unit, p_unit_size, p_target, bulk, p_floor, p_machine, auth.uid(), who) returning id into jid;
  perform public.prod_log('pack_add', null, p_plan, pn || ' ' || btrim(p_pack_text) || ' x ' || p_target || ' (job ' || jid || ')');
  return jid;
end $$;

create or replace function public.prod_pack_cancel(p_job uuid, p_reason text) returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.prod_planner() then raise exception 'Not allowed to cancel packing'; end if;
  if length(btrim(coalesce(p_reason,''))) < 3 then raise exception 'Give a reason'; end if;
  update public.prod_pack_jobs set status = 'cancelled', cancel_reason = btrim(p_reason) where id = p_job and status in ('planned','in_progress');
  if not found then raise exception 'This job cannot be cancelled'; end if;
  perform public.prod_log('pack_cancel', null, null, 'job ' || p_job || ': ' || p_reason);
end $$;

create or replace function public.prod_pack_list(p_date date) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare planner boolean := public.prod_planner();
begin
  if not (public.prod_has_access() or planner) then raise exception 'No production access'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', j.id, 'job_date', j.job_date, 'product', j.product_name, 'batch_no', j.batch_no, 'pack_text', j.pack_text, 'target_pcs', j.target_pcs, 'floor', j.floor, 'machine', m.name, 'status', j.status,
      'bulk_kg', j.bulk_kg, 'order_id', j.tpo_order_id, 'planned_by_name', j.planned_by_name, 'cancel_reason', j.cancel_reason,
      'filled', coalesce((select sum(qty) from public.prod_pack_entries e where e.job_id = j.id and e.kind = 'filled'), 0),
      'packed', coalesce((select sum(qty) from public.prod_pack_entries e where e.job_id = j.id and e.kind = 'packed'), 0),
      'rejected', coalesce((select sum(qty) from public.prod_pack_entries e where e.job_id = j.id and e.kind = 'rejected'), 0)) order by j.floor, j.created_at)
    from public.prod_pack_jobs j left join public.prod_machines m on m.id = j.machine_id
    where (planner and j.job_date = p_date) or (not planner and j.status <> 'cancelled' and ((j.job_date = public.prod_today() and p_date = j.job_date and j.status <> 'done') or (j.status = 'in_progress' and p_date = public.prod_today())))), '[]'::jsonb);
end $$;

create or replace function public.prod_pack_get(p_job uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare j record; planner boolean := public.prod_planner();
begin
  if not (public.prod_has_access() or planner) then raise exception 'No production access'; end if;
  select * into j from public.prod_pack_jobs where id = p_job; if j.id is null then raise exception 'Job not found'; end if;
  if not planner and (j.status in ('cancelled','done') or (j.job_date <> public.prod_today() and j.status <> 'in_progress')) then raise exception 'This job is not open for you today'; end if;
  return jsonb_build_object('id', j.id, 'job_date', j.job_date, 'product', j.product_name, 'batch_no', j.batch_no, 'pack_text', j.pack_text, 'unit', j.unit, 'unit_size', j.unit_size, 'target_pcs', j.target_pcs, 'bulk_kg', j.bulk_kg, 'floor', j.floor, 'status', j.status,
    'entries', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'kind', e.kind, 'qty', e.qty, 'note', e.note, 'by_name', e.by_name, 'at', e.at) order by e.id) from public.prod_pack_entries e where e.job_id = j.id), '[]'::jsonb));
end $$;

create or replace function public.prod_pack_status(p_job uuid, p_status text) returns void language plpgsql security definer set search_path = public as $$
declare j record;
begin
  if not public.prod_has_access() then raise exception 'No production access'; end if;
  select * into j from public.prod_pack_jobs where id = p_job for update; if j.id is null then raise exception 'Job not found'; end if;
  if p_status = 'in_progress' and j.status = 'planned' and (public.hub_is_owner() or j.job_date = public.prod_today()) then update public.prod_pack_jobs set status = 'in_progress', started_at = now() where id = p_job;
  elsif p_status = 'done' and j.status = 'in_progress' then update public.prod_pack_jobs set status = 'done', finished_at = now() where id = p_job;
  else raise exception 'That change is not allowed'; end if;
  perform public.prod_log('pack_' || p_status, null, j.plan_id, 'job ' || p_job);
end $$;

create or replace function public.prod_pack_entry_add(p_job uuid, p_kind text, p_qty numeric, p_note text default null) returns bigint
language plpgsql security definer set search_path = public as $$
declare j record; who text; eid bigint;
begin
  if not public.prod_has_access() then raise exception 'No production access'; end if;
  select * into j from public.prod_pack_jobs where id = p_job; if j.id is null then raise exception 'Job not found'; end if;
  if j.status <> 'in_progress' then raise exception 'Start the job first'; end if;
  if p_kind not in ('filled','packed','rejected','leftover_kg','note') then raise exception 'Unknown entry'; end if;
  if p_kind = 'note' then if length(btrim(coalesce(p_note,''))) < 1 then raise exception 'Type the remark'; end if;
  else
    if p_qty is null or p_qty < 0 or (p_kind <> 'leftover_kg' and p_qty = 0) then raise exception 'Enter a number above zero'; end if;
    if p_kind <> 'leftover_kg' and (p_qty <> trunc(p_qty) or p_qty > 1000000) then raise exception 'Pieces must be a whole number'; end if;
    if p_kind = 'packed' and p_qty + coalesce((select sum(qty) from public.prod_pack_entries where job_id = p_job and kind = 'packed'), 0) > coalesce((select sum(qty) from public.prod_pack_entries where job_id = p_job and kind = 'filled'), 0) then
      raise exception 'Packed pieces cannot be more than filled pieces'; end if;
  end if;
  select full_name into who from public.hub_profiles where id = auth.uid();
  insert into public.prod_pack_entries (job_id, kind, qty, note, by_id, by_name) values (p_job, p_kind, p_qty, left(nullif(btrim(coalesce(p_note,'')),''), 300), auth.uid(), who) returning id into eid;
  perform public.prod_log('pack_entry', null, j.plan_id, 'job ' || p_job || ' ' || p_kind || ' ' || coalesce(p_qty::text, ''));
  return eid;
end $$;

revoke execute on function public.prod_pack_sources(), public.prod_pack_add(date,uuid,uuid,text,text,text,numeric,int,text,uuid,text), public.prod_pack_cancel(uuid,text), public.prod_pack_list(date), public.prod_pack_get(uuid), public.prod_pack_status(uuid,text), public.prod_pack_entry_add(uuid,text,numeric,text) from public, anon;
grant execute on function public.prod_pack_sources(), public.prod_pack_add(date,uuid,uuid,text,text,text,numeric,int,text,uuid,text), public.prod_pack_cancel(uuid,text), public.prod_pack_list(date), public.prod_pack_get(uuid), public.prod_pack_status(uuid,text), public.prod_pack_entry_add(uuid,text,numeric,text) to authenticated;
