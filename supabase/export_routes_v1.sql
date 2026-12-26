-- Export: ports and destinations remembered for each buyer (master list).
-- Saving a shipment with a new port of discharge / final destination keeps it here by itself; choosing the buyer later fills the latest one.
-- Correcting or removing an entry here never changes a shipment or a paper.

create table if not exists public.exp_routes (
  id uuid primary key default gen_random_uuid(),
  party_id uuid not null references public.exp_parties(id) on delete cascade,
  entry_point text, port_discharge text, final_destination text,
  port_key text not null default '', dest_key text not null default '',   -- for comparing: no spaces, signs or capitals
  last_used timestamptz not null default now(),
  source_shipment uuid references public.exp_shipments(id) on delete set null,   -- the shipment that first brought it; empty once the team has edited it
  created_by uuid, created_by_name text, created_at timestamptz default now(), updated_by_name text, updated_at timestamptz default now(),
  unique (party_id, port_key, dest_key),
  check (port_key <> '' or dest_key <> ''));

create or replace function public.exp_place_key(v text, p_country text default null) returns text language sql immutable set search_path = public as $$
  select case when k <> c and c <> '' and right(k, length(c)) = c then left(k, length(k) - length(c)) else k end
  from (select regexp_replace(lower(coalesce(v,'')), '[^[:alnum:]]+', '', 'g') k, regexp_replace(lower(coalesce(p_country,'')), '[^[:alnum:]]+', '', 'g') c) x;
$$;

create or replace function public.exp_routes_keys() returns trigger language plpgsql set search_path = public as $$
declare c text := (select country from public.exp_parties where id = new.party_id);
begin
  new.entry_point := nullif(btrim(new.entry_point), ''); new.port_discharge := nullif(btrim(new.port_discharge), ''); new.final_destination := nullif(btrim(new.final_destination), '');
  new.port_key := public.exp_place_key(new.port_discharge, c); new.dest_key := public.exp_place_key(new.final_destination, c);
  return new;
end $$;

-- remembers what a saved shipment used
create or replace function public.exp_route_remember() returns trigger language plpgsql security definer set search_path = public as $$
declare c text; pk text; dk text; opk text; odk text; hit uuid; mine public.exp_routes; moved boolean := true;
begin
  if new.party_id is null or new.deleted_at is not null then return null; end if;
  select country into c from public.exp_parties where id = new.party_id;
  pk := public.exp_place_key(new.port_discharge, c); dk := public.exp_place_key(new.final_destination, c);
  if tg_op = 'UPDATE' then
    opk := public.exp_place_key(old.port_discharge, c); odk := public.exp_place_key(old.final_destination, c);
    moved := new.party_id is distinct from old.party_id or pk <> opk or dk <> odk;
    if not moved and new.entry_point is not distinct from old.entry_point then return null; end if;   -- saving an old shipment again changes nothing here
  end if;
  if pk = '' and dk = '' then return null; end if;
  -- already in the list
  select id into hit from public.exp_routes where party_id = new.party_id and port_key = pk and dest_key = dk;
  if not moved then   -- only the entry point was changed
    update public.exp_routes set entry_point = coalesce(nullif(btrim(new.entry_point), ''), entry_point) where id = hit; return null;
  end if;
  -- what this same shipment brought earlier and nobody else uses: a spelling corrected, or the second box filled later
  select * into mine from public.exp_routes r where r.source_shipment = new.id and r.party_id = new.party_id and r.id is distinct from hit
    and not exists (select 1 from public.exp_shipments s where s.id <> new.id and s.deleted_at is null and s.party_id = r.party_id
      and public.exp_place_key(s.port_discharge, c) = r.port_key and public.exp_place_key(s.final_destination, c) = r.dest_key) limit 1;
  if hit is not null then
    update public.exp_routes set last_used = now(), entry_point = coalesce(entry_point, new.entry_point) where id = hit;
    if mine.id is not null then delete from public.exp_routes where id = mine.id; end if;
    return null;
  end if;
  if mine.id is null then   -- a half-filled entry that this one completes
    select * into mine from public.exp_routes r where r.party_id = new.party_id and pk <> '' and dk <> '' and ((r.port_key = pk and r.dest_key = '') or (r.port_key = '' and r.dest_key = dk)) limit 1;
  end if;
  if mine.id is not null then
    update public.exp_routes set port_discharge = new.port_discharge, final_destination = new.final_destination, entry_point = coalesce(nullif(btrim(new.entry_point), ''), entry_point), last_used = now() where id = mine.id;
    return null;
  end if;
  -- one box left empty, and the other is already part of an entry: nothing new to remember
  if (pk = '' or dk = '') and exists (select 1 from public.exp_routes r where r.party_id = new.party_id and (dk = '' and r.port_key = pk or pk = '' and r.dest_key = dk)) then return null; end if;
  insert into public.exp_routes(party_id, entry_point, port_discharge, final_destination, source_shipment)
  values (new.party_id, new.entry_point, new.port_discharge, new.final_destination, new.id) on conflict (party_id, port_key, dest_key) do update set last_used = now();
  return null;
end $$;
revoke all on function public.exp_route_remember(), public.exp_routes_keys() from public, anon, authenticated;

drop trigger if exists exp_routes_stamp on public.exp_routes;
create trigger exp_routes_stamp before insert or update on public.exp_routes for each row execute function public.exp_stamp();
drop trigger if exists exp_routes_keys on public.exp_routes;
create trigger exp_routes_keys before insert or update on public.exp_routes for each row execute function public.exp_routes_keys();
drop trigger if exists exp_shipments_route on public.exp_shipments;
create trigger exp_shipments_route after insert or update on public.exp_shipments for each row execute function public.exp_route_remember();

alter table public.exp_routes enable row level security;
revoke all on public.exp_routes from anon;
drop policy if exists exp_routes_read on public.exp_routes; drop policy if exists exp_routes_ins on public.exp_routes; drop policy if exists exp_routes_upd on public.exp_routes; drop policy if exists exp_routes_del on public.exp_routes;
create policy exp_routes_read on public.exp_routes for select using (public.hub_can_export());
create policy exp_routes_ins on public.exp_routes for insert with check (public.hub_can_export());
create policy exp_routes_upd on public.exp_routes for update using (public.hub_can_export()) with check (public.hub_can_export());
create policy exp_routes_del on public.exp_routes for delete using (public.hub_can_export());

-- start-up list from the shipments already filled: one spelling for Biratnagar, and NEPALGUNI corrected to NEPALGUNJ (the shipments themselves stay as they are)
insert into public.exp_routes(party_id, entry_point, port_discharge, final_destination, last_used, created_by_name)
select party_id, entry_point, regexp_replace(port_discharge, '\s*,\s*NEPAL$', ''), replace(final_destination, 'NEPALGUNI', 'NEPALGUNJ'), created_at, 'Start-up list'
from public.exp_shipments where deleted_at is null and party_id is not null and port_discharge is not null and final_destination is not null and not exists (select 1 from public.exp_routes)
order by created_at desc
on conflict (party_id, port_key, dest_key) do nothing;

do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and tablename='exp_routes') then alter publication supabase_realtime add table public.exp_routes; end if;
end $$;
