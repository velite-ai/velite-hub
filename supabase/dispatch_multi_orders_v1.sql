-- One bill (invoice + builty) covering several third-party orders of the same party (Dec 2026).
-- dispatch_entry_orders = the order lines of a bill: which order, how many boxes and pieces of it are on this bill.
-- dispatch_entries.tpo_order_id stays as the first order of the bill (older screens); boxes on the bill = sum of its lines.
create table if not exists public.dispatch_entry_orders (
  id uuid primary key default gen_random_uuid(),
  entry_id uuid not null references public.dispatch_entries(id) on delete cascade,
  order_id uuid not null references public.tpo_orders(id) on delete cascade,
  cases integer not null check (cases > 0),
  units numeric check (units is null or units > 0),
  created_at timestamptz not null default now(),
  unique (entry_id, order_id)
);
create index if not exists dispatch_entry_orders_order_idx on public.dispatch_entry_orders (order_id);
alter table public.dispatch_entry_orders enable row level security;
drop policy if exists deo_read on public.dispatch_entry_orders; create policy deo_read on public.dispatch_entry_orders for select using (public.hub_can_tpo());
drop policy if exists deo_ins on public.dispatch_entry_orders;  create policy deo_ins on public.dispatch_entry_orders for insert with check (public.hub_can_tpo());
drop policy if exists deo_upd on public.dispatch_entry_orders;  create policy deo_upd on public.dispatch_entry_orders for update using (public.hub_can_tpo()) with check (public.hub_can_tpo());
drop policy if exists deo_del on public.dispatch_entry_orders;  create policy deo_del on public.dispatch_entry_orders for delete using (public.hub_can_tpo());

-- every order on one bill must belong to the same party
create or replace function public.dispatch_entry_orders_same_party() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare mine uuid; other uuid;
begin
  select party_id into mine from public.tpo_orders where id = new.order_id;
  select o.party_id into other from public.dispatch_entry_orders l join public.tpo_orders o on o.id = l.order_id where l.entry_id = new.entry_id and l.order_id <> new.order_id and o.party_id is distinct from mine limit 1;
  if found then raise exception 'All orders on one bill must be of the same party'; end if;
  return new;
end $$;
drop trigger if exists dispatch_entry_orders_same_party on public.dispatch_entry_orders;
create trigger dispatch_entry_orders_same_party before insert or update on public.dispatch_entry_orders for each row execute function public.dispatch_entry_orders_same_party();

-- existing bills linked to one order become a bill with one order line
insert into public.dispatch_entry_orders (entry_id, order_id, cases, units)
select id, tpo_order_id, cases, units from public.dispatch_entries
 where tpo_order_id is not null and not exists (select 1 from public.dispatch_entry_orders l where l.entry_id = dispatch_entries.id)
on conflict do nothing;

-- closing an order: pieces when pieces are entered on its lines, else boxes against the order's total boxes. Never blocks the dispatch.
create or replace function public.dispatch_try_close(p_order uuid) returns void language plpgsql security definer set search_path to 'public' as $$
declare o record; ordered numeric; s_units numeric; s_boxes numeric; n_units integer; last_day date; refs text; done boolean;
begin
  select * into o from public.tpo_orders where id = p_order and deleted_at is null and coalesce(order_status, '') not in ('Closed', 'Cancelled') and coalesce(batch_status, '') <> 'Order Closed';
  if not found then return; end if;
  ordered := coalesce(o.ordered_qty, o.qty, 0);
  with src as (
    select l.cases, l.units, e.dispatched_on, e.ref_no from public.dispatch_entry_orders l join public.dispatch_entries e on e.id = l.entry_id where l.order_id = p_order and e.cancelled_at is null
    union all
    select e.cases, e.units, e.dispatched_on, e.ref_no from public.dispatch_entries e where e.tpo_order_id = p_order and e.cancelled_at is null
       and not exists (select 1 from public.dispatch_entry_orders l where l.entry_id = e.id)
  )
  select coalesce(sum(units), 0), coalesce(sum(cases), 0), count(units), max(dispatched_on), string_agg(distinct nullif(btrim(ref_no), ''), ', ')
    into s_units, s_boxes, n_units, last_day, refs from src where dispatched_on is not null;
  done := case when n_units > 0 then (ordered > 0 and s_units >= ordered) else (coalesce(o.total_boxes, 0) > 0 and s_boxes >= o.total_boxes) end;
  if not done then return; end if;
  begin
    update public.tpo_orders set order_status = 'Closed', batch_status = 'Order Closed', close_reason = 'supplied',
      dispatch_date = last_day, invoice_no = coalesce(refs, 'See consignments'), dispatched_qty = case when s_units > 0 then s_units else coalesce(o.qty, 1) end,
      closed_note = 'Closed automatically: every consignment has been dispatched.'
    where id = o.id;
  exception when others then null;
  end;
end $$;

create or replace function public.dispatch_entries_autoclose() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare oid uuid;
begin
  if new.dispatched_on is null or new.cancelled_at is not null then return null; end if;
  for oid in select order_id from public.dispatch_entry_orders where entry_id = new.id union select new.tpo_order_id where new.tpo_order_id is not null loop
    perform public.dispatch_try_close(oid);
  end loop;
  return null;
end $$;

create or replace function public.dispatch_entry_orders_autoclose() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if exists (select 1 from public.dispatch_entries e where e.id = new.entry_id and e.dispatched_on is not null and e.cancelled_at is null) then perform public.dispatch_try_close(new.order_id); end if;
  return null;
end $$;
drop trigger if exists dispatch_entry_orders_autoclose on public.dispatch_entry_orders;
create trigger dispatch_entry_orders_autoclose after insert or update on public.dispatch_entry_orders for each row execute function public.dispatch_entry_orders_autoclose();
