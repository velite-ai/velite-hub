-- Third-Party orders: "Urgently Required" becomes a mark on the order (it used to replace the real batch status), and an order can be set to Tube / Non-Tube by hand.
-- pack_group empty = read from the packing items by the app (src/lib/packGroup.js).
alter table public.tpo_orders add column if not exists urgent boolean not null default false;
alter table public.tpo_orders add column if not exists pack_group text;
alter table public.tpo_orders drop constraint if exists tpo_orders_pack_group_check;
alter table public.tpo_orders add constraint tpo_orders_pack_group_check check (pack_group in ('tube','other'));

-- orders that are "Urgently Required" now: marked urgent, and given back the status they had before (from the order history)
update public.tpo_orders o set urgent = true, batch_status = coalesce((select l.old_value from public.tpo_order_log l
    where l.order_id = o.id and l.field = 'batch_status' and l.new_value = 'Urgently Required' and l.old_value is not null and l.old_value <> 'Urgently Required' order by l.changed_at desc, l.id desc limit 1), 'No Status')
  where o.batch_status = 'Urgently Required';

-- a screen that was not refreshed yet still sends the old status: turn it into the mark. The mark goes away when production is done or the order is finished.
create or replace function public.tpo_orders_urgent() returns trigger language plpgsql set search_path = public as $$
begin
  if new.batch_status = 'Urgently Required' then
    new.urgent := true;
    new.batch_status := case when tg_op = 'UPDATE' then coalesce(old.batch_status, 'No Status') else 'No Status' end;
  end if;
  if new.batch_status in ('Production Done','Order Closed') or new.order_status in ('Closed','Cancelled') then new.urgent := false; end if;
  return new;
end $$;
drop trigger if exists tpo_orders_a_urgent on public.tpo_orders;
create trigger tpo_orders_a_urgent before insert or update on public.tpo_orders for each row execute function public.tpo_orders_urgent();

-- names of an order's packing items (its list, and anything reserved for it), for the production screens
create or replace function public.tpo_pack_items(p_order uuid) returns jsonb language sql stable set search_path = public as $$
  select coalesce(jsonb_agg(distinct x.n), '[]'::jsonb) from (select item_type n from public.tpo_packing where order_id = p_order union all select purchase_key from public.tpo_pm_reserve where order_id = p_order) x where btrim(coalesce(x.n, '')) <> '' $$;
revoke execute on function public.tpo_pack_items(uuid) from public, anon;
revoke execute on function public.tpo_orders_urgent() from public, anon;

create or replace function public.prod_pack_sources() returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.prod_planner() then raise exception 'Not allowed to plan packing'; end if;
  return jsonb_build_object(
    'batches', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'product', f.name, 'kind', f.kind, 'party_name', f.party_name, 'batch_no', p.batch_no, 'plan_date', p.plan_date, 'planned_kg', p.batch_kg,
        'output_kg', (select (e.entry->>'kg')::numeric from public.prod_entries e where e.plan_id = p.id and e.entry->>'type' = 'output' order by e.id desc limit 1)) order by p.plan_date desc)
      from public.prod_plans p join public.prod_formulas f on f.id = p.formula_id where p.status = 'done' and p.plan_date >= public.prod_today() - 45), '[]'::jsonb),
    'orders', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'brand', o.brand_name, 'company', o.company_name, 'pack_size', o.pack_size, 'qty', o.qty, 'order_date', o.order_date, 'status', o.batch_status, 'urgent', o.urgent, 'pack_group', o.pack_group, 'items', public.tpo_pack_items(o.id)) order by o.urgent desc, o.order_date desc)
      from (select * from public.tpo_orders where deleted_at is null and coalesce(order_status,'') <> 'Closed' and coalesce(batch_status,'') not in ('Order Closed','Production Done','On Hold') and production_done_at is null and order_date >= public.prod_today() - 365 order by urgent desc, order_date desc limit 300) o), '[]'::jsonb));
end $$;

create or replace function public.prod_pack_suggestions() returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.prod_planner() then raise exception 'Not allowed'; end if;
  return jsonb_build_object(
    'orders', coalesce((select jsonb_agg(to_jsonb(s) order by s.urgent desc, s.go desc, s.exp_date asc nulls last, s.order_date asc) from (
      select o.id as order_id, o.brand_name as brand, o.company_name as company, o.pack_size, o.qty as order_qty, o.order_date, o.expected_dispatch_date as exp_date, o.batch_status, o.urgent, o.pack_group, public.tpo_pack_items(o.id) as items,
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
