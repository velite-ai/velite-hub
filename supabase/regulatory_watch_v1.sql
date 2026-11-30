-- Regulatory watch (inside Compliance): notices read from official sites, reviewed by a person, turned into Compliance items.
create table if not exists public.hub_reg_sources (
  id text primary key, name text not null, authority text, url text not null, kind text not null,
  active boolean not null default true, readable boolean not null default true, note text, sort int default 0,
  last_run_at timestamptz, last_ok_at timestamptz, last_status text, last_error text, last_count int);
create table if not exists public.hub_reg_updates (
  id uuid primary key default gen_random_uuid(),
  source_id text not null references public.hub_reg_sources(id),
  fingerprint text not null unique,
  title text not null, url text, doc_no text, published_on date, doc_kind text,           -- doc_kind: what the title suggests (draft / gazette / circular / notice / other)
  relevance text not null default 'none', score numeric default 0, tags text[] default '{}', firms text[] default '{}',   -- sorted by fixed keyword rules, not by a person
  status text not null default 'new' check (status in ('new','relevant','not_relevant','actioned','hidden')),
  -- filled in by the reviewer
  legal_status text, applies_firms text[] default '{}', effective_on date, summary text, change_text text, action_text text,
  owner_id uuid, deadline date, priority text, cmp_item_ids uuid[] default '{}',
  reviewed_by uuid, reviewed_by_name text, reviewed_at timestamptz,
  found_at timestamptz default now(), updated_at timestamptz default now());
create index if not exists hub_reg_updates_status on public.hub_reg_updates (status, published_on desc);
create table if not exists public.hub_reg_runs (
  id uuid primary key default gen_random_uuid(), source_id text not null, started_at timestamptz default now(),
  ok boolean, found int, new_count int, error text, ms int);
create table if not exists public.hub_reg_config (key text primary key, value text not null);   -- private: no policies, only the server function reads it

alter table public.hub_reg_sources enable row level security; alter table public.hub_reg_updates enable row level security;
alter table public.hub_reg_runs enable row level security; alter table public.hub_reg_config enable row level security;
create policy hub_reg_sources_read on public.hub_reg_sources for select using (public.hub_can_edit_ipr());
create policy hub_reg_sources_upd on public.hub_reg_sources for update using (public.hub_is_owner()) with check (public.hub_is_owner());
create policy hub_reg_updates_read on public.hub_reg_updates for select using (public.hub_can_edit_ipr());
create policy hub_reg_updates_upd on public.hub_reg_updates for update using (public.hub_can_edit_ipr()) with check (public.hub_can_edit_ipr());
create policy hub_reg_runs_read on public.hub_reg_runs for select using (public.hub_can_edit_ipr());

-- sources: the three CDSCO lists can be read today; the others could not be read by the Supabase server (see note) and are listed so nobody assumes they are covered
insert into public.hub_reg_sources (id, name, authority, url, kind, active, readable, note, sort) values
 ('cdsco_gazette', 'CDSCO — Gazette notifications', 'CDSCO', 'https://cdsco.gov.in/opencms/opencms/en/Notifications/Gazette-Notifications/', 'cdsco_table', true, true, 'Drugs and Cosmetics Acts and Rules: draft and final notifications (G.S.R. / S.O.)', 1),
 ('cdsco_notices', 'CDSCO — Public notices', 'CDSCO', 'https://cdsco.gov.in/opencms/opencms/en/Notifications/Public-Notices/', 'cdsco_table', true, true, 'Public notices and orders', 2),
 ('cdsco_circulars', 'CDSCO — Circulars', 'CDSCO', 'https://cdsco.gov.in/opencms/opencms/en/Notifications/Circulars/', 'cdsco_table', true, true, 'Circulars to industry and state regulators', 3),
 ('bis', 'BIS — standards and drafts', 'Bureau of Indian Standards', 'https://standards.bis.gov.in/website/wc-drafts', 'browser', false, false, 'Page is built by JavaScript and cannot be read with a plain fetch. Needs a browser worker (Phase B).', 10),
 ('nppa', 'NPPA — drug price notifications', 'NPPA', 'https://www.nppaindia.nic.in/', 'browser', false, false, 'The Supabase server could not connect (tested 28 Nov 2026). Needs a worker with a route to the site.', 11),
 ('legal_metrology', 'Legal Metrology', 'Dept of Consumer Affairs', 'https://legalmetrology.gov.in/', 'browser', false, false, 'The Supabase server could not connect (tested 28 Nov 2026). Needs a worker with a route to the site.', 12),
 ('egazette', 'e-Gazette of India', 'Govt of India Press', 'https://egazette.gov.in/', 'browser', false, false, 'The Supabase server could not connect, and the search needs a CAPTCHA, which is not bypassed. Check manually.', 13),
 ('mohfw', 'Ministry of Health and Family Welfare', 'MoHFW', 'https://mohfw.gov.in/', 'browser', false, false, 'Home page is a JavaScript shell with no notice list to read.', 14)
on conflict (id) do nothing;

-- Compliance library entries used when a reviewed notice becomes a Compliance item (one-off, created by hand, never generated by the calendar)
insert into public.hub_cmp_library (code, dept, title, what, applies, rule, risk, lead, law, authority, portal, form, penalty, evidence, src, active, sort) values
 ('RW01', 'Regulatory – Drugs', 'Regulatory update — action needed (drugs)', 'Created from the Regulatory watch: a notice that needs action by a date.', '', '{"t":"event","offset":0}', 'M', 0, '—', '—', '—', '—', '—', 'Note of action taken', 'https://cdsco.gov.in', true, 144),
 ('RW02', 'Regulatory – Cosmetics', 'Regulatory update — action needed (cosmetics)', 'Created from the Regulatory watch: a notice that needs action by a date.', '', '{"t":"event","offset":0}', 'M', 0, '—', '—', '—', '—', '—', 'Note of action taken', 'https://cdsco.gov.in', true, 145)
on conflict (code) do nothing;
