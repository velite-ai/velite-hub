-- Dispatch consignments (Dec 2026): one third-party order can go out in several consignments
-- (part by courier, balance by transport; different ship-to addresses; different dates / builty after part payments).
-- A consignment is a dispatch entry linked to the order. Additive only.
alter table public.dispatch_entries
  add column if not exists units numeric,            -- pieces in this consignment, in the order's own unit
  add column if not exists ship_to text,             -- delivery address for this consignment (snapshot)
  add column if not exists ship_to_label text,       -- the saved address it came from, e.g. "Warehouse, Indore"
  add column if not exists payment_note text;        -- e.g. "released against advance of Rs 50,000"
do $$ begin
  alter table public.dispatch_entries add constraint dispatch_entries_units_chk check (units is null or units > 0);
exception when duplicate_object then null; end $$;
alter table public.tpo_orders add column if not exists total_boxes integer;   -- total boxes of the order, entered once
do $$ begin
  alter table public.tpo_orders add constraint tpo_orders_total_boxes_chk check (total_boxes is null or total_boxes > 0);
exception when duplicate_object then null; end $$;
create index if not exists dispatch_entries_order_idx on public.dispatch_entries (tpo_order_id) where tpo_order_id is not null;

-- Saved delivery addresses of a party (third-party or franchisee). The party's main delivery address stays in the master;
-- these are the extra "ship to" places, added from the dispatch form and offered again next time.
create table if not exists public.party_addresses (
  id uuid primary key default gen_random_uuid(),
  tpo_party_id uuid references public.tpo_parties(id) on delete cascade,
  fr_partner_code text references public.fr_partners(code) on delete cascade,
  label text not null check (btrim(label) <> ''),
  address text not null check (btrim(address) <> ''),
  created_by_name text,
  created_at timestamptz not null default now(),
  check (num_nonnulls(tpo_party_id, fr_partner_code) = 1)
);
create index if not exists party_addresses_tpo_idx on public.party_addresses (tpo_party_id);
create index if not exists party_addresses_fr_idx on public.party_addresses (fr_partner_code);
alter table public.party_addresses enable row level security;
drop policy if exists pa_read on public.party_addresses;  create policy pa_read on public.party_addresses for select using (public.hub_can_tpo());
drop policy if exists pa_ins on public.party_addresses;   create policy pa_ins on public.party_addresses for insert with check (public.hub_can_tpo());
drop policy if exists pa_upd on public.party_addresses;   create policy pa_upd on public.party_addresses for update using (public.hub_can_tpo()) with check (public.hub_can_tpo());
drop policy if exists pa_del on public.party_addresses;   create policy pa_del on public.party_addresses for delete using (public.hub_can_tpo());
create or replace function public.party_addresses_stamp() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin new.created_by_name := coalesce(public.hub_my_name(), 'Console'); new.label := btrim(new.label); new.address := btrim(new.address); return new; end $$;
drop trigger if exists party_addresses_stamp on public.party_addresses;
create trigger party_addresses_stamp before insert on public.party_addresses for each row execute function public.party_addresses_stamp();

-- The order closes itself when everything has gone out: pieces when pieces are entered on the consignments, else boxes against the order's total boxes.
-- If the order cannot be closed (e.g. a price is missing) the dispatch is still saved and the order stays open.
create or replace function public.dispatch_entries_autoclose() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare o record; ordered numeric; s_units numeric; s_boxes integer; n_units integer; last_day date; refs text; done boolean;
begin
  if new.tpo_order_id is null or new.dispatched_on is null or new.cancelled_at is not null then return null; end if;
  select * into o from public.tpo_orders where id = new.tpo_order_id and deleted_at is null and coalesce(order_status, '') not in ('Closed', 'Cancelled') and coalesce(batch_status, '') <> 'Order Closed';
  if not found then return null; end if;
  ordered := coalesce(o.ordered_qty, o.qty, 0);
  select coalesce(sum(units), 0), coalesce(sum(cases), 0), count(units), max(dispatched_on), string_agg(distinct nullif(btrim(ref_no), ''), ', ')
    into s_units, s_boxes, n_units, last_day, refs
    from public.dispatch_entries where tpo_order_id = o.id and dispatched_on is not null and cancelled_at is null;
  done := case when n_units > 0 then (ordered > 0 and s_units >= ordered) else (coalesce(o.total_boxes, 0) > 0 and s_boxes >= o.total_boxes) end;
  if not done then return null; end if;
  begin
    update public.tpo_orders set order_status = 'Closed', batch_status = 'Order Closed', close_reason = 'supplied',
      dispatch_date = last_day, invoice_no = coalesce(refs, 'See consignments'), dispatched_qty = case when s_units > 0 then s_units else coalesce(o.qty, 1) end,
      closed_note = 'Closed automatically: every consignment has been dispatched.'
    where id = o.id;
  exception when others then null;
  end;
  return null;
end $$;
drop trigger if exists dispatch_entries_autoclose on public.dispatch_entries;
create trigger dispatch_entries_autoclose after insert or update of dispatched_on, cancelled_at, units, cases on public.dispatch_entries for each row execute function public.dispatch_entries_autoclose();
