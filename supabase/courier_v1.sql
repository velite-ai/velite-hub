-- Courier, phase 1 (Dec 2026): one address book, one entry per courier, sample requests, labels and tracking.
-- Goods of franchisees (docket typed in the Console) and of third parties (LR typed in Dispatch) arrive here by themselves, so nothing is typed twice.
alter table public.hub_profiles add column if not exists courier_access boolean not null default false;
create or replace function public.hub_can_courier() returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.hub_profiles where id = auth.uid() and status = 'approved' and (role = 'owner' or courier_access)) $$;
create or replace function public.hub_admin_set_courier(p_user uuid, p_on boolean) returns void language plpgsql security definer set search_path to 'public' as $$
begin
  if not public.hub_is_owner() then raise exception 'Owners only'; end if;
  update public.hub_profiles set courier_access = p_on where id = p_user;
end $$;
revoke all on function public.hub_admin_set_courier(uuid, boolean) from public, anon; grant execute on function public.hub_admin_set_courier(uuid, boolean) to authenticated;

create or replace function public.courier_key(t text) returns text language sql immutable set search_path to 'public' as $$ select nullif(regexp_replace(upper(coalesce(t, '')), '[^A-Z0-9]', '', 'g'), '') $$;
-- courier companies only: lorry transport stays in Dispatch. Null = not a courier.
create or replace function public.courier_vendor(t text) returns text language sql immutable set search_path to 'public' as $$
  select case when t ~* 'track ?on' then 'Trackon' when t ~* 'dtdc' then 'DTDC' when t ~* 'delhivery' then 'Delhivery' when t ~* '(india|indian|speed) ?post|^ *post' then 'India Post'
              when t ~* 'professional' then 'Professional' when t ~* 'blue ?dart' then 'Blue Dart' end $$;

create table if not exists public.courier_addresses (
  id uuid primary key default gen_random_uuid(),
  kind text not null default 'other' check (kind in ('franchisee','third_party','enquiry','vendor','lab','other')),
  name text not null check (btrim(name) <> ''),
  contact text, address text, city text, state text, pin text, phone text,
  fr_partner_code text, tpo_party_id uuid references public.tpo_parties(id) on delete set null,
  needs_check boolean not null default false,
  active boolean not null default true,
  note text, source text not null default 'typed',
  created_by_name text, created_at timestamptz not null default now(), updated_by_name text, updated_at timestamptz not null default now()
);
create table if not exists public.couriers (
  id uuid primary key default gen_random_uuid(),
  no integer generated always as identity,
  type text not null check (type in ('fr_goods','tp_goods','fr_sample','tp_sample','enquiry','vendor','lab','other')),
  sender text not null default 'Velite Healthcare',
  address_id uuid references public.courier_addresses(id) on delete set null,
  to_name text not null check (btrim(to_name) <> ''),
  to_contact text, to_address text, to_city text, to_state text, to_pin text, to_phone text,
  contents text, packing text, boxes integer check (boxes is null or boxes > 0),
  weight_kg numeric(9,3) check (weight_kg is null or weight_kg > 0),
  vendor text, service text, docket_no text, sent_on date,
  invoice_no text, charge numeric(12,2) check (charge is null or charge >= 0),
  delivered_on date, returned_on date, note text,
  origin text not null default 'hub' check (origin in ('hub','console','dispatch','sheet')),
  order_refs text[] not null default '{}',
  sheet_ref text unique,
  asked_by_name text, created_by uuid default auth.uid(), created_by_name text, created_at timestamptz not null default now(),
  updated_by_name text, updated_at timestamptz not null default now(),
  cancelled_at timestamptz, cancel_reason text
);
create index if not exists couriers_refs_idx on public.couriers using gin (order_refs);
create index if not exists couriers_docket_idx on public.couriers (public.courier_key(docket_no));
create index if not exists couriers_address_idx on public.couriers (address_id);
create index if not exists courier_addresses_party_idx on public.courier_addresses (tpo_party_id);
create table if not exists public.courier_log (
  id bigint generated always as identity primary key,
  courier_id uuid references public.couriers(id) on delete cascade, address_id uuid references public.courier_addresses(id) on delete cascade,
  action text not null, detail jsonb, by_name text, at timestamptz not null default now()
);
create index if not exists courier_log_courier_idx on public.courier_log (courier_id);
create index if not exists courier_log_address_idx on public.courier_log (address_id);

alter table public.courier_addresses enable row level security; alter table public.couriers enable row level security; alter table public.courier_log enable row level security;
drop policy if exists ca_read on public.courier_addresses; create policy ca_read on public.courier_addresses for select using (public.hub_can_courier());
drop policy if exists ca_ins on public.courier_addresses;  create policy ca_ins on public.courier_addresses for insert with check (public.hub_can_courier());
drop policy if exists ca_upd on public.courier_addresses;  create policy ca_upd on public.courier_addresses for update using (public.hub_can_courier()) with check (public.hub_can_courier());
drop policy if exists co_read on public.couriers; create policy co_read on public.couriers for select using (public.hub_can_courier());
drop policy if exists co_ins on public.couriers;  create policy co_ins on public.couriers for insert with check (public.hub_can_courier());
drop policy if exists co_upd on public.couriers;  create policy co_upd on public.couriers for update using (public.hub_can_courier()) with check (public.hub_can_courier());
drop policy if exists cl_read on public.courier_log; create policy cl_read on public.courier_log for select using (public.hub_can_courier());

-- who and when are stamped here. The docket of goods is typed once, in the Console or in Dispatch: a person cannot change that copy here.
create or replace function public.couriers_guard() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  new.updated_at := now();
  if auth.uid() is null or current_setting('hub.courier_sync', true) = '1' then return new; end if;
  new.updated_by_name := public.hub_my_name();
  if tg_op = 'INSERT' then
    new.created_by := auth.uid(); new.created_by_name := public.hub_my_name(); new.origin := 'hub'; new.order_refs := '{}'; new.sheet_ref := null;
  else
    new.created_by := old.created_by; new.created_by_name := old.created_by_name; new.created_at := old.created_at; new.origin := old.origin; new.order_refs := old.order_refs; new.sheet_ref := old.sheet_ref;
    if old.origin in ('console','dispatch') then
      new.docket_no := old.docket_no; new.vendor := old.vendor; new.service := old.service; new.sent_on := old.sent_on; new.type := old.type; new.cancelled_at := old.cancelled_at;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists couriers_guard on public.couriers; create trigger couriers_guard before insert or update on public.couriers for each row execute function public.couriers_guard();
create or replace function public.courier_addresses_guard() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  new.updated_at := now();
  if auth.uid() is null then return new; end if;
  new.updated_by_name := public.hub_my_name();
  if tg_op = 'INSERT' then new.created_by_name := public.hub_my_name(); else new.created_by_name := old.created_by_name; new.created_at := old.created_at; end if;
  return new;
end $$;
drop trigger if exists courier_addresses_guard on public.courier_addresses; create trigger courier_addresses_guard before insert or update on public.courier_addresses for each row execute function public.courier_addresses_guard();

create or replace function public.courier_log_change() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare d jsonb; who text := case when auth.uid() is null then coalesce(new.updated_by_name, new.created_by_name, 'System') else public.hub_my_name() end;
begin
  if tg_op = 'UPDATE' then
    select jsonb_object_agg(n.key, jsonb_build_array(o.value, n.value)) into d from jsonb_each(to_jsonb(new)) n join jsonb_each(to_jsonb(old)) o using (key)
      where n.value is distinct from o.value and n.key not in ('updated_at','updated_by_name');
    if d is null then return null; end if;
  end if;
  if tg_table_name = 'couriers' then insert into public.courier_log(courier_id, action, detail, by_name) values (new.id, lower(tg_op), d, who);
  else insert into public.courier_log(address_id, action, detail, by_name) values (new.id, lower(tg_op), d, who); end if;
  return null;
end $$;
drop trigger if exists couriers_log on public.couriers; create trigger couriers_log after insert or update on public.couriers for each row execute function public.courier_log_change();
drop trigger if exists courier_addresses_log on public.courier_addresses; create trigger courier_addresses_log after insert or update on public.courier_addresses for each row execute function public.courier_log_change();

-- goods from the Console / Dispatch. ref = 'fr:<console order>' or 'de:<dispatch bill>'. Two orders on one docket = one courier.
create or replace function public.courier_from_goods(p_ref text, p_on boolean, p_origin text, p_type text, p_party text, p_fr text, p_tp uuid, p_carrier text, p_docket text, p_sent date, p_boxes integer, p_invoice text, p_ship_to text)
returns void language plpgsql security definer set search_path to 'public' as $$
declare r public.couriers; o public.couriers; a public.courier_addresses; v text := public.courier_vendor(p_carrier); k text := public.courier_key(p_docket);
  s text := case when p_carrier ~* 'air' then 'Air' when p_carrier ~* 'surf' then 'Surface' end; inv text := nullif(btrim(p_invoice), '');
begin
  perform set_config('hub.courier_sync', '1', true);
  select * into r from public.couriers where order_refs @> array[p_ref] and cancelled_at is null limit 1;
  if not p_on or v is null then
    if r.id is not null and r.origin in ('console','dispatch') and (r.sent_on is null or r.origin = p_origin) then
      if cardinality(r.order_refs) > 1 then update public.couriers set order_refs = array_remove(order_refs, p_ref) where id = r.id;
      else update public.couriers set cancelled_at = now(), cancel_reason = 'Changed in ' || initcap(p_origin) where id = r.id; end if;
    end if;
    perform set_config('hub.courier_sync', '', true); return;
  end if;
  if r.id is not null and k is not null and cardinality(r.order_refs) > 1 and public.courier_key(r.docket_no) is distinct from k then
    update public.couriers set order_refs = array_remove(order_refs, p_ref) where id = r.id; r := null;
  end if;
  if k is not null then select * into o from public.couriers where public.courier_key(docket_no) = k and cancelled_at is null and id is distinct from r.id order by created_at limit 1; end if;
  if o.id is not null then   -- the same docket is already here (another order, or loaded from the old sheet): join them
    update public.couriers set order_refs = case when order_refs @> array[p_ref] then order_refs else order_refs || p_ref end, sent_on = coalesce(sent_on, p_sent), weight_kg = coalesce(weight_kg, r.weight_kg), charge = coalesce(charge, r.charge),
      invoice_no = case when inv is null or position(inv in coalesce(invoice_no, '')) > 0 then invoice_no else concat_ws(', ', invoice_no, inv) end where id = o.id;
    if r.id is not null then update public.couriers set order_refs = array_remove(order_refs, p_ref), cancelled_at = now(), cancel_reason = 'Same docket as courier ' || o.no where id = r.id; end if;
  elsif r.id is not null then
    update public.couriers set vendor = v, service = coalesce(s, service), docket_no = coalesce(nullif(btrim(p_docket), ''), docket_no), sent_on = coalesce(p_sent, sent_on), boxes = coalesce(nullif(p_boxes, 0), boxes), invoice_no = coalesce(case when cardinality(order_refs) > 1 then invoice_no end, inv, invoice_no) where id = r.id;
  else
    select * into a from public.courier_addresses where active and ((p_fr is not null and fr_partner_code = p_fr) or (p_tp is not null and tpo_party_id = p_tp)) order by needs_check, updated_at desc limit 1;
    insert into public.couriers(type, sender, address_id, to_name, to_contact, to_address, to_city, to_state, to_pin, to_phone, contents, packing, boxes, vendor, service, docket_no, sent_on, invoice_no, origin, order_refs, asked_by_name, created_by_name)
    values (p_type, case when p_type = 'fr_goods' then 'Velite India' else 'Velite Healthcare' end, a.id, p_party, a.contact, coalesce(nullif(btrim(p_ship_to), ''), a.address), case when nullif(btrim(p_ship_to), '') is null then a.city end, case when nullif(btrim(p_ship_to), '') is null then a.state end,
      case when nullif(btrim(p_ship_to), '') is null then a.pin end, a.phone, 'Goods with bill', 'Case', nullif(p_boxes, 0), v, s, nullif(btrim(p_docket), ''), p_sent, inv, p_origin, array[p_ref], initcap(p_origin), initcap(p_origin));
  end if;
  perform set_config('hub.courier_sync', '', true);
end $$;
revoke all on function public.courier_from_goods(text, boolean, text, text, text, text, uuid, text, text, date, integer, text, text) from public, anon, authenticated;

-- a problem here must never stop a dispatch or the Console reading: it is only written to the database log
create or replace function public.courier_fr_order() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if public.courier_vendor(new.transporter) is not null or (tg_op = 'UPDATE' and public.courier_vendor(old.transporter) is not null) then
    perform public.courier_from_goods('fr:' || new.id, (new.dispatched_at is not null or nullif(btrim(new.builty_no), '') is not null) and coalesce(new.status, '') !~* 'cancel', 'console', 'fr_goods', coalesce(nullif(btrim(new.party_name), ''), new.party_code, 'Franchisee'), new.party_code, null,
      new.transporter, new.builty_no, coalesce((new.dispatched_at at time zone 'Asia/Kolkata')::date, new.builty_date), new.cases::int, new.invoice_no, null);
  end if; return null;
exception when others then raise warning 'courier_fr_order %: %', new.id, sqlerrm; return null;
end $$;
drop trigger if exists fr_orders_courier_ins on public.fr_orders; create trigger fr_orders_courier_ins after insert on public.fr_orders for each row execute function public.courier_fr_order();
drop trigger if exists fr_orders_courier_upd on public.fr_orders; create trigger fr_orders_courier_upd after update on public.fr_orders for each row
  when ((old.transporter, old.builty_no, old.dispatched_at, old.invoice_no, old.status) is distinct from (new.transporter, new.builty_no, new.dispatched_at, new.invoice_no, new.status)) execute function public.courier_fr_order();

create or replace function public.courier_dispatch_entry() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if public.courier_vendor(new.transporter) is not null or (tg_op = 'UPDATE' and public.courier_vendor(old.transporter) is not null) then
    perform public.courier_from_goods(case when new.source = 'fr' and new.fr_order_id is not null then 'fr:' || new.fr_order_id else 'de:' || new.id end, new.cancelled_at is null and (new.plan_date is not null or new.dispatched_on is not null), 'dispatch',
      case when new.source = 'fr' then 'fr_goods' else 'tp_goods' end, coalesce(nullif(btrim(new.party_name), ''), 'Party'), new.fr_partner_code, new.tpo_party_id, new.transporter, new.lr_no, new.dispatched_on, new.cases, new.ref_no, new.ship_to);
  end if; return null;
exception when others then raise warning 'courier_dispatch_entry %: %', new.id, sqlerrm; return null;
end $$;
drop trigger if exists dispatch_entries_courier on public.dispatch_entries; create trigger dispatch_entries_courier after insert or update on public.dispatch_entries for each row execute function public.courier_dispatch_entry();

-- loading the old Word labels and the COURIER_TRACKER sheet. Safe to load again: what is already here is left alone or completed.
create or replace function public.courier_import_addresses(p_rows jsonb) returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare x jsonb; n int := 0; skip int := 0; k text; tp uuid; fr text;
begin
  if not public.hub_can_courier() then raise exception 'No access'; end if;
  for x in select * from jsonb_array_elements(p_rows) loop
    k := public.courier_key(x->>'name'); if k is null then skip := skip + 1; continue; end if;
    if exists (select 1 from public.courier_addresses c where public.courier_key(c.name) = k and (coalesce(c.pin, '') = coalesce(x->>'pin', '') or public.courier_key(c.address) = public.courier_key(x->>'address'))) then skip := skip + 1; continue; end if;
    tp := null; fr := null;
    if x->>'party' is not null then select id into tp from public.tpo_parties where public.courier_key(name) = public.courier_key(x->>'party') limit 1; end if;
    if x->>'fr_code' is not null then select code into fr from public.fr_partners where code = x->>'fr_code'; end if;
    insert into public.courier_addresses(kind, name, contact, address, city, state, pin, phone, fr_partner_code, tpo_party_id, needs_check, source)
    values (coalesce(nullif(x->>'kind', ''), 'other'), btrim(x->>'name'), x->>'contact', x->>'address', x->>'city', x->>'state', x->>'pin', x->>'phone', fr, tp, coalesce((x->>'needs_check')::boolean, false), 'excel');
    n := n + 1;
  end loop;
  -- goods already here without an address get it now
  perform set_config('hub.courier_sync', '1', true);
  update public.couriers c set address_id = a.id, to_contact = a.contact, to_address = a.address, to_city = a.city, to_state = a.state, to_pin = a.pin, to_phone = a.phone
    from public.courier_addresses a, public.fr_orders f where c.address_id is null and c.to_address is null and c.cancelled_at is null and a.active and a.fr_partner_code = f.party_code and c.order_refs @> array['fr:' || f.id];
  update public.couriers c set address_id = a.id, to_contact = a.contact, to_address = a.address, to_city = a.city, to_state = a.state, to_pin = a.pin, to_phone = a.phone
    from public.courier_addresses a, public.dispatch_entries e where c.address_id is null and c.to_address is null and c.cancelled_at is null and a.active and a.tpo_party_id = e.tpo_party_id and c.order_refs @> array['de:' || e.id];
  perform set_config('hub.courier_sync', '', true);
  return jsonb_build_object('added', n, 'skipped', skip);
end $$;
create or replace function public.courier_import_history(p_rows jsonb) returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare x jsonb; n int := 0; f int := 0; skip int := 0; c public.couriers; me text := public.hub_my_name();
begin
  if not public.hub_can_courier() then raise exception 'No access'; end if;
  perform set_config('hub.courier_sync', '1', true);
  for x in select * from jsonb_array_elements(p_rows) loop
    if public.courier_key(x->>'name') is null or nullif(x->>'ref', '') is null then skip := skip + 1; continue; end if;
    c := null; select * into c from public.couriers where sheet_ref = x->>'ref';
    if c.id is null and public.courier_key(x->>'docket') is not null then select * into c from public.couriers where public.courier_key(docket_no) = public.courier_key(x->>'docket') and cancelled_at is null and sheet_ref is null order by created_at limit 1; end if;
    if c.id is not null then
      update public.couriers set sheet_ref = coalesce(sheet_ref, x->>'ref'), docket_no = coalesce(docket_no, x->>'docket'), vendor = coalesce(vendor, x->>'vendor'), service = coalesce(service, x->>'service'), sent_on = coalesce(sent_on, (x->>'sent_on')::date), delivered_on = coalesce(delivered_on, (x->>'delivered_on')::date), weight_kg = coalesce(weight_kg, (x->>'weight_kg')::numeric),
        boxes = coalesce(boxes, (x->>'boxes')::int), to_city = coalesce(to_city, x->>'place'), note = coalesce(note, x->>'note'), contents = case when contents is null or contents = 'Goods with bill' then coalesce(x->>'contents', contents) else contents end where id = c.id;
      f := f + 1;
    else
      insert into public.couriers(type, sender, address_id, to_name, to_city, contents, packing, boxes, weight_kg, vendor, service, docket_no, sent_on, delivered_on, note, origin, sheet_ref, asked_by_name, created_by_name, created_at)
      values (x->>'type', x->>'sender', (select id from public.courier_addresses where id = nullif(x->>'address_id', '')::uuid), btrim(x->>'name'), x->>'place', x->>'contents', x->>'packing', (x->>'boxes')::int, (x->>'weight_kg')::numeric, x->>'vendor', x->>'service', x->>'docket', (x->>'sent_on')::date, (x->>'delivered_on')::date, x->>'note', 'sheet', x->>'ref', x->>'asked_by', me, coalesce((x->>'on')::timestamptz, now()));
      n := n + 1;
    end if;
  end loop;
  perform set_config('hub.courier_sync', '', true);
  return jsonb_build_object('added', n, 'completed', f, 'skipped', skip);
end $$;
revoke all on function public.courier_import_addresses(jsonb) from public, anon; grant execute on function public.courier_import_addresses(jsonb) to authenticated;
revoke all on function public.courier_import_history(jsonb) from public, anon; grant execute on function public.courier_import_history(jsonb) to authenticated;
do $$ begin alter publication supabase_realtime add table public.couriers, public.courier_addresses; exception when others then null; end $$;

-- goods already sent or planned by courier
do $$ declare o record; begin
  for o in select * from public.fr_orders where public.courier_vendor(transporter) is not null and (dispatched_at is not null or nullif(btrim(builty_no), '') is not null) and coalesce(status, '') !~* 'cancel' order by dispatched_at loop
    perform public.courier_from_goods('fr:' || o.id, true, 'console', 'fr_goods', coalesce(nullif(btrim(o.party_name), ''), o.party_code, 'Franchisee'), o.party_code, null, o.transporter, o.builty_no, coalesce((o.dispatched_at at time zone 'Asia/Kolkata')::date, o.builty_date), o.cases::int, o.invoice_no, null);
  end loop;
  for o in select * from public.dispatch_entries where public.courier_vendor(transporter) is not null and cancelled_at is null and (dispatched_on is not null or plan_date is not null) loop
    perform public.courier_from_goods(case when o.source = 'fr' and o.fr_order_id is not null then 'fr:' || o.fr_order_id else 'de:' || o.id end, true, 'dispatch', case when o.source = 'fr' then 'fr_goods' else 'tp_goods' end, coalesce(nullif(btrim(o.party_name), ''), 'Party'), o.fr_partner_code, o.tpo_party_id, o.transporter, o.lr_no, o.dispatched_on, o.cases, o.ref_no, o.ship_to);
  end loop;
end $$;
