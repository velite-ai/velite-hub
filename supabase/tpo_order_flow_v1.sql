-- New-order flow (Dec 2026): advance amount / remarks, dispatch remarks, dealing-hand list,
-- printed / unprinted packing lines supplied by Velite or by the party.
alter table public.tpo_orders add column if not exists advance_amount numeric;
alter table public.tpo_orders add column if not exists advance_remarks text;
alter table public.tpo_orders add column if not exists dispatch_remarks text;

alter table public.tpo_packing add column if not exists kind text;               -- 'unprinted' | 'printed'
alter table public.tpo_packing add column if not exists by_party boolean not null default false;
alter table public.tpo_packing_materials add column if not exists print_kind text; -- 'Unprinted' | 'Printed'

create table if not exists public.tpo_dealing_hands (
  id uuid primary key default gen_random_uuid(), name text not null, is_active boolean not null default true,
  created_by uuid, created_by_name text, created_at timestamptz default now(), updated_by_name text, updated_at timestamptz default now());
create unique index if not exists tpo_dealing_hands_name on public.tpo_dealing_hands (lower(name));
alter table public.tpo_dealing_hands enable row level security;
create trigger tpo_dealing_hands_stamp before insert or update on public.tpo_dealing_hands for each row execute function public.tpo_stamp();
create policy tpo_dealing_hands_read on public.tpo_dealing_hands for select using (public.hub_can_tpo());
create policy tpo_dealing_hands_ins on public.tpo_dealing_hands for insert with check (public.hub_can_tpo());
create policy tpo_dealing_hands_upd on public.tpo_dealing_hands for update using (public.hub_can_tpo()) with check (public.hub_can_tpo());
create policy tpo_dealing_hands_del on public.tpo_dealing_hands for delete using (public.hub_is_owner());
insert into public.tpo_dealing_hands (name) values ('Ambika'), ('Aishwarya'), ('Sangeeta'), ('Sanjiv'), ('Piyush') on conflict do nothing;

-- packing material list: general kinds (not each bottle model); names added from the order form land here too
insert into public.tpo_packing_materials (material_name, material_type, print_kind, unit, is_active)
select v.n, v.t, v.k, 'pcs', true from (values
  ('Bottle','Bottle','Unprinted'), ('Airless Bottle','Bottle','Unprinted'), ('Jar','Jar','Unprinted'), ('Cap','Cap','Unprinted'),
  ('Pump','Pump / Dropper','Unprinted'), ('Dropper','Pump / Dropper','Unprinted'), ('Tray','Tray','Unprinted'),
  ('Carton','Carton','Printed'), ('Mono Carton','Carton','Printed'), ('Label','Label','Printed'), ('Tube','Tube','Printed'),
  ('Insert','Insert','Printed'), ('Hologram','Hologram','Printed')
) as v(n,t,k) where not exists (select 1 from public.tpo_packing_materials m where lower(m.material_name)=lower(v.n));
