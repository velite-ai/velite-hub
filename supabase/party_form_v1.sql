-- Party form (stage B, Dec 2026): a private, expiring link a party opens without logging in.
-- Answers are kept apart (party_submissions) and never overwrite the master; the team accepts them field by field.

create table if not exists public.party_form_links (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique,                 -- sha-256 of the code in the link; the code itself is never stored
  kind text not null check (kind in ('franchisee', 'third_party')),
  tpo_party_id uuid references public.tpo_parties(id) on delete cascade,
  fr_partner_code text references public.fr_partners(code) on delete cascade,
  party_name text not null,
  spec jsonb not null,                              -- the fields the party is asked for
  prefill jsonb not null default '{}'::jsonb,       -- what we already have, shown for correcting
  status text not null default 'open' check (status in ('open', 'submitted', 'cancelled')),
  expires_at timestamptz not null,
  created_by_name text, created_at timestamptz not null default now(), opened_at timestamptz, submitted_at timestamptz,
  check ((kind = 'franchisee' and fr_partner_code is not null and tpo_party_id is null) or (kind = 'third_party' and tpo_party_id is not null and fr_partner_code is null))
);
create index if not exists party_form_links_tpo on public.party_form_links (tpo_party_id);
create index if not exists party_form_links_fr on public.party_form_links (fr_partner_code);
alter table public.party_form_links enable row level security;
drop policy if exists pfl_read on public.party_form_links; create policy pfl_read on public.party_form_links for select using (public.hub_can_tpo());
drop policy if exists pfl_upd on public.party_form_links;  create policy pfl_upd on public.party_form_links for update using (public.hub_can_tpo()) with check (public.hub_can_tpo());

create table if not exists public.party_submissions (
  id uuid primary key default gen_random_uuid(),
  link_id uuid not null unique references public.party_form_links(id) on delete cascade,
  kind text not null, tpo_party_id uuid, fr_partner_code text, party_name text not null,
  answers jsonb not null, current_values jsonb not null default '{}'::jsonb,
  submitted_at timestamptz not null default now(),
  status text not null default 'pending' check (status in ('pending', 'reviewed')),
  reviewed_by_name text, reviewed_at timestamptz, decisions jsonb
);
create index if not exists party_submissions_tpo on public.party_submissions (tpo_party_id);
create index if not exists party_submissions_fr on public.party_submissions (fr_partner_code);
alter table public.party_submissions enable row level security;
drop policy if exists ps_read on public.party_submissions; create policy ps_read on public.party_submissions for select using (public.hub_can_tpo());
drop policy if exists ps_upd on public.party_submissions;  create policy ps_upd on public.party_submissions for update using (public.hub_can_tpo()) with check (public.hub_can_tpo());

-- makes a link for one party and returns its code once; an earlier open link for the same party is cancelled
create or replace function public.party_form_create(p_kind text, p_key text, p_name text, p_spec jsonb, p_prefill jsonb, p_days int default 14)
returns text language plpgsql security definer set search_path to 'public', 'extensions' as $$
declare tok text; me text;
begin
  if not public.hub_can_tpo() then raise exception 'No access'; end if;
  if p_kind not in ('franchisee', 'third_party') or coalesce(trim(p_name), '') = '' or jsonb_typeof(p_spec) <> 'array' then raise exception 'Bad request'; end if;
  me := public.hub_my_name();
  if p_kind = 'third_party' then
    update public.party_form_links set status = 'cancelled' where tpo_party_id = p_key::uuid and status = 'open';
  else
    update public.party_form_links set status = 'cancelled' where fr_partner_code = p_key and status = 'open';
  end if;
  tok := rtrim(translate(encode(gen_random_bytes(24), 'base64'), '+/', '-_'), '=');
  insert into public.party_form_links(token_hash, kind, tpo_party_id, fr_partner_code, party_name, spec, prefill, expires_at, created_by_name)
  values (encode(digest(tok, 'sha256'), 'hex'), p_kind, case when p_kind = 'third_party' then p_key::uuid end, case when p_kind = 'franchisee' then p_key end,
          trim(p_name), p_spec, coalesce(p_prefill, '{}'::jsonb), now() + make_interval(days => greatest(1, least(p_days, 60))), me);
  return tok;
end $$;
revoke all on function public.party_form_create(text, text, text, jsonb, jsonb, int) from public, anon;
grant execute on function public.party_form_create(text, text, text, jsonb, jsonb, int) to authenticated;
