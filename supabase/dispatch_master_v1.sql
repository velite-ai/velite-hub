-- Dispatch board <-> Party master: an entry can point at the master party (third-party or franchisee).
-- The typed party_name stays (history, sheets, PDF, CSV); the link is extra and optional.
alter table public.dispatch_entries
  add column if not exists tpo_party_id uuid references public.tpo_parties(id) on delete set null,
  add column if not exists fr_partner_code text references public.fr_partners(code) on delete set null;
do $$ begin
  alter table public.dispatch_entries add constraint dispatch_entries_party_link_chk
    check ((source = 'tp' or tpo_party_id is null) and (source = 'fr' or fr_partner_code is null));
exception when duplicate_object then null; end $$;
create index if not exists dispatch_entries_tpo_party_idx on public.dispatch_entries (tpo_party_id) where tpo_party_id is not null;
create index if not exists dispatch_entries_fr_partner_idx on public.dispatch_entries (fr_partner_code) where fr_partner_code is not null;

-- one-time link of existing entries: franchisee by the console order's party code, else by exact name; third-party by exact name when only one party has it
update public.dispatch_entries d set fr_partner_code = p.code
  from public.fr_orders o join public.fr_partners p on p.code = o.party_code
 where d.source = 'fr' and d.fr_partner_code is null and d.fr_order_id = o.id;
update public.dispatch_entries d set fr_partner_code = p.code
  from public.fr_partners p
 where d.source = 'fr' and d.fr_partner_code is null and lower(btrim(d.party_name)) = lower(btrim(p.name))
   and (select count(*) from public.fr_partners q where lower(btrim(q.name)) = lower(btrim(d.party_name))) = 1;
update public.dispatch_entries d set tpo_party_id = p.id
  from public.tpo_parties p
 where d.source = 'tp' and d.tpo_party_id is null and lower(btrim(d.party_name)) = lower(btrim(p.name))
   and (select count(*) from public.tpo_parties q where lower(btrim(q.name)) = lower(btrim(d.party_name))) = 1;
