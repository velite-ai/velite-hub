-- A separate permission for the Party master (Dec 2026): people ticked "Party master" in Admin see only that tab.
-- They can read and edit party identity data, send the party form, review submissions and link BOM / CRM records.
-- They get no orders, rates, products, dispatch or franchisee commercial terms (credit, discount, tier).
alter table public.hub_profiles add column if not exists party_master_access boolean not null default false;

create or replace function public.hub_can_party() returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.hub_profiles where id = auth.uid() and status = 'approved' and (role = 'owner' or tpo_access or party_master_access)) $$;

create or replace function public.hub_admin_set_party(p_user uuid, p_on boolean) returns void language plpgsql security definer set search_path to 'public' as $$
begin
  if not public.hub_is_owner() then raise exception 'Owners only'; end if;
  update public.hub_profiles set party_master_access = p_on where id = p_user;
end $$;

-- policies: the party tables follow the new helper (owners and Third-Party Orders people still pass it)
drop policy if exists tpo_parties_read on public.tpo_parties; create policy tpo_parties_read on public.tpo_parties for select using (public.hub_can_party());
drop policy if exists tpo_parties_ins on public.tpo_parties;  create policy tpo_parties_ins on public.tpo_parties for insert with check (public.hub_can_party());
drop policy if exists tpo_parties_upd on public.tpo_parties;  create policy tpo_parties_upd on public.tpo_parties for update using (public.hub_can_party()) with check (public.hub_can_party());
drop policy if exists pp_read on public.party_profiles; create policy pp_read on public.party_profiles for select using (public.hub_can_party());
drop policy if exists pp_ins on public.party_profiles;  create policy pp_ins on public.party_profiles for insert with check (public.hub_can_party());
drop policy if exists pp_upd on public.party_profiles;  create policy pp_upd on public.party_profiles for update using (public.hub_can_party()) with check (public.hub_can_party());
drop policy if exists pl_read on public.party_log; create policy pl_read on public.party_log for select using (public.hub_can_party());
drop policy if exists pfl_read on public.party_form_links; create policy pfl_read on public.party_form_links for select using (public.hub_can_party());
drop policy if exists pfl_upd on public.party_form_links;  create policy pfl_upd on public.party_form_links for update using (public.hub_can_party()) with check (public.hub_can_party());
drop policy if exists ps_read on public.party_submissions; create policy ps_read on public.party_submissions for select using (public.hub_can_party());
drop policy if exists ps_upd on public.party_submissions;  create policy ps_upd on public.party_submissions for update using (public.hub_can_party()) with check (public.hub_can_party());
drop policy if exists ap_read on public.app_parties; create policy ap_read on public.app_parties for select using (public.hub_can_party());
drop policy if exists pa_read on public.party_addresses; create policy pa_read on public.party_addresses for select using (public.hub_can_party());
drop policy if exists pa_ins on public.party_addresses;  create policy pa_ins on public.party_addresses for insert with check (public.hub_can_party());
drop policy if exists pa_upd on public.party_addresses;  create policy pa_upd on public.party_addresses for update using (public.hub_can_party()) with check (public.hub_can_party());
drop policy if exists pa_del on public.party_addresses;  create policy pa_del on public.party_addresses for delete using (public.hub_can_party());

-- franchisees: the table keeps the commercial terms for Third-Party Orders people; the Party master people read a view without them
drop policy if exists frp_read on public.fr_partners; create policy frp_read on public.fr_partners for select using (public.hub_can_tpo());
create or replace view public.fr_partners_lite as
  select code, console_id, name, owner_name, phone, gstin, city, state, country, kind, is_active, since, synced_at
    from public.fr_partners where public.hub_can_party();
revoke all on public.fr_partners_lite from anon;
grant select on public.fr_partners_lite to authenticated;

-- the party form and the BOM / CRM link calls accept the new permission
create or replace function public.party_form_create(p_kind text, p_key text, p_name text, p_spec jsonb, p_prefill jsonb, p_days integer default 14)
returns text language plpgsql security definer set search_path to 'public', 'extensions' as $$
declare tok text; me text;
begin
  if not public.hub_can_party() then raise exception 'No access'; end if;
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

create or replace function public.party_link_set(p_kind text, p_key text, p_col text, p_ref text)
returns void language plpgsql security definer set search_path to 'public' as $$
declare me text; pid uuid; r text := nullif(trim(coalesce(p_ref, '')), ''); v_app text; nm text;
begin
  if not public.hub_can_party() then raise exception 'No access'; end if;
  if p_col not in ('bom_client_ref', 'crm_client_ref', 'crm_party_ref') or p_kind not in ('franchisee', 'third_party') then raise exception 'Bad request'; end if;
  me := public.hub_my_name();
  v_app := case p_col when 'bom_client_ref' then 'bom_client' when 'crm_client_ref' then 'crm_client' else 'crm_party' end;
  if r is not null then select name into nm from public.app_parties where app_parties.app = v_app and ref = r; end if;
  if p_kind = 'third_party' then select id into pid from public.party_profiles where tpo_party_id = p_key::uuid;
  else select id into pid from public.party_profiles where fr_partner_code = p_key; end if;
  begin
    if pid is null then
      if p_kind = 'third_party' then insert into public.party_profiles(kind, tpo_party_id) values (p_kind, p_key::uuid) returning id into pid;
      else insert into public.party_profiles(kind, fr_partner_code) values (p_kind, p_key) returning id into pid; end if;
    end if;
    execute format('update public.party_profiles set %I = $1 where id = $2', p_col) using r, pid;
  exception when unique_violation then raise exception 'That record is already linked to another party.';
  end;
  insert into public.party_log(kind, tpo_party_id, fr_partner_code, action, detail, by_name)
  values (p_kind, case when p_kind = 'third_party' then p_key::uuid end, case when p_kind = 'franchisee' then p_key end,
          case when r is null then 'unlinked' else 'linked' end, jsonb_build_object('app', v_app, 'ref', r, 'name', nm), me);
end $$;
