-- Production v6: packing finished -> Third-Party order moves to "Production Done" (dispatch screen then sees it); packing in plan vs actual.
-- Only open orders are offered (batch status not closed / done).
create or replace function public.prod_pack_sources() returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.prod_planner() then raise exception 'Not allowed to plan packing'; end if;
  return jsonb_build_object(
    'batches', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'product', f.name, 'kind', f.kind, 'party_name', f.party_name, 'batch_no', p.batch_no, 'plan_date', p.plan_date, 'planned_kg', p.batch_kg,
        'output_kg', (select (e.entry->>'kg')::numeric from public.prod_entries e where e.plan_id = p.id and e.entry->>'type' = 'output' order by e.id desc limit 1)) order by p.plan_date desc)
      from public.prod_plans p join public.prod_formulas f on f.id = p.formula_id where p.status = 'done' and p.plan_date >= public.prod_today() - 45), '[]'::jsonb),
    'orders', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'brand', o.brand_name, 'company', o.company_name, 'pack_size', o.pack_size, 'qty', o.qty, 'order_date', o.order_date, 'status', o.batch_status) order by o.order_date desc)
      from (select * from public.tpo_orders where deleted_at is null and coalesce(order_status,'') <> 'Closed' and coalesce(batch_status,'') not in ('Order Closed','Production Done','On Hold') and production_done_at is null and order_date >= public.prod_today() - 365 order by order_date desc limit 300) o), '[]'::jsonb));
end $$;

drop function if exists public.prod_pack_status(uuid, text);
create or replace function public.prod_pack_status(p_job uuid, p_status text) returns jsonb language plpgsql security definer set search_path = public as $$
declare j record; o record; packed_total numeric; msg text := null; moved boolean := false;
begin
  if not public.prod_has_access() then raise exception 'No production access'; end if;
  select * into j from public.prod_pack_jobs where id = p_job for update; if j.id is null then raise exception 'Job not found'; end if;
  if p_status = 'in_progress' and j.status = 'planned' and (public.hub_is_owner() or j.job_date = public.prod_today()) then update public.prod_pack_jobs set status = 'in_progress', started_at = now() where id = p_job;
  elsif p_status = 'done' and j.status = 'in_progress' then
    update public.prod_pack_jobs set status = 'done', finished_at = now() where id = p_job;
    if j.tpo_order_id is not null then
      select * into o from public.tpo_orders where id = j.tpo_order_id and deleted_at is null for update;
      if o.id is not null then
        select coalesce(sum(e.qty), 0) into packed_total from public.prod_pack_entries e join public.prod_pack_jobs x on x.id = e.job_id where x.tpo_order_id = j.tpo_order_id and x.status = 'done' and e.kind = 'packed';
        if coalesce(o.qty, 0) <= 0 then msg := 'The order has no quantity, so its status was not changed.';
        elsif coalesce(o.batch_status,'') in ('Production Done','Order Closed','On Hold','Under Designing') or coalesce(o.order_status,'') = 'Closed' then msg := 'The order is already "' || coalesce(o.batch_status,'') || '", so its status was not changed.';
        elsif packed_total < o.qty then msg := 'Packed ' || packed_total || ' of ' || o.qty || ' ordered: the order stays open until the full quantity is packed.';
        else
          begin
            update public.tpo_orders set batch_status = 'Production Done' where id = o.id;
            moved := true; msg := 'Order marked Production Done: it now waits in Dispatch.';
          exception when others then msg := 'The order could not be moved to Production Done (' || sqlerrm || '). Ask the Third-Party team.'; end;
        end if;
      end if;
    end if;
  else raise exception 'That change is not allowed'; end if;
  perform public.prod_log('pack_' || p_status, null, j.plan_id, 'job ' || p_job || coalesce(' — ' || msg, ''));
  return jsonb_build_object('order_moved', moved, 'message', msg);
end $$;

create or replace function public.prod_pack_list(p_date date) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare planner boolean := public.prod_planner();
begin
  if not (public.prod_has_access() or planner) then raise exception 'No production access'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', j.id, 'job_date', j.job_date, 'product', j.product_name, 'batch_no', j.batch_no, 'pack_text', j.pack_text, 'target_pcs', j.target_pcs, 'floor', j.floor, 'machine', m.name, 'status', j.status,
      'bulk_kg', j.bulk_kg, 'order_id', j.tpo_order_id, 'order_qty', o.qty, 'order_status', o.batch_status, 'planned_by_name', j.planned_by_name, 'cancel_reason', j.cancel_reason,
      'order_packed', case when j.tpo_order_id is null then null else coalesce((select sum(e.qty) from public.prod_pack_entries e join public.prod_pack_jobs x on x.id = e.job_id where x.tpo_order_id = j.tpo_order_id and x.status = 'done' and e.kind = 'packed'), 0) end,
      'filled', coalesce((select sum(qty) from public.prod_pack_entries e where e.job_id = j.id and e.kind = 'filled'), 0),
      'packed', coalesce((select sum(qty) from public.prod_pack_entries e where e.job_id = j.id and e.kind = 'packed'), 0),
      'rejected', coalesce((select sum(qty) from public.prod_pack_entries e where e.job_id = j.id and e.kind = 'rejected'), 0)) order by j.floor, j.created_at)
    from public.prod_pack_jobs j left join public.prod_machines m on m.id = j.machine_id left join public.tpo_orders o on o.id = j.tpo_order_id
    where (planner and j.job_date = p_date) or (not planner and j.status <> 'cancelled' and ((j.job_date = public.prod_today() and p_date = j.job_date and j.status <> 'done') or (j.status = 'in_progress' and p_date = public.prod_today())))), '[]'::jsonb);
end $$;

create or replace function public.prod_pack_report(p_from date, p_to date) returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.prod_planner() then raise exception 'Not allowed'; end if;
  if p_to - p_from > 92 then raise exception 'Choose at most 3 months'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', j.id, 'job_date', j.job_date, 'floor', j.floor, 'product', j.product_name, 'batch_no', j.batch_no, 'pack_text', j.pack_text, 'machine', m.name, 'status', j.status, 'target_pcs', j.target_pcs, 'bulk_kg', j.bulk_kg, 'unit_size', j.unit_size,
      'filled', coalesce(s.filled, 0), 'packed', coalesce(s.packed, 0), 'rejected', coalesce(s.rejected, 0), 'leftover_kg', s.leftover) order by j.job_date, j.floor, j.created_at)
    from public.prod_pack_jobs j left join public.prod_machines m on m.id = j.machine_id
    left join lateral (select sum(qty) filter (where kind = 'filled') filled, sum(qty) filter (where kind = 'packed') packed, sum(qty) filter (where kind = 'rejected') rejected,
      (select e2.qty from public.prod_pack_entries e2 where e2.job_id = j.id and e2.kind = 'leftover_kg' order by e2.id desc limit 1) leftover from public.prod_pack_entries e where e.job_id = j.id) s on true
    where j.job_date between p_from and p_to), '[]'::jsonb);
end $$;

revoke execute on function public.prod_pack_sources(), public.prod_pack_status(uuid,text), public.prod_pack_list(date), public.prod_pack_report(date,date) from public, anon;
grant execute on function public.prod_pack_sources(), public.prod_pack_status(uuid,text), public.prod_pack_list(date), public.prod_pack_report(date,date) to authenticated;
