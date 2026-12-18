-- Party links (Dec 2026): read-only copies of the BOM app's clients and the CRM's clients and ledger parties,
-- and the links from a master party to them. Links are confirmed by the team, never made on a name alone.

create table if not exists public.app_parties (
  app text not null check (app in ('bom_client', 'crm_client', 'crm_party')),
  ref text not null,
  name text not null, gstin text, phone text, email text, city text, state text, address text, contact text, status text,
  synced_at timestamptz not null default now(),
  primary key (app, ref)
);
alter table public.app_parties enable row level security;
drop policy if exists ap_read on public.app_parties; create policy ap_read on public.app_parties for select using (public.hub_can_tpo());

alter table public.party_profiles add column if not exists crm_party_ref text;
create unique index if not exists party_profiles_bom_ref on public.party_profiles (bom_client_ref) where bom_client_ref is not null and bom_client_ref <> '';
create unique index if not exists party_profiles_crm_ref on public.party_profiles (crm_client_ref) where crm_client_ref is not null and crm_client_ref <> '';
create unique index if not exists party_profiles_crm_party_ref on public.party_profiles (crm_party_ref) where crm_party_ref is not null and crm_party_ref <> '';

-- a link is not the party's own data: it must not send a validated record back for review
create or replace function public.party_profiles_guard() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare me text := case when auth.uid() is null then 'System' else public.hub_my_name() end;
        skip text[] := array['validation_status','validated_by_name','validated_at','validation_note','updated_by_name','updated_at','created_by_name','created_at','bom_client_ref','crm_client_ref','crm_party_ref'];
        changed text[];
begin
  if tg_op = 'INSERT' then
    new.created_by_name := me; new.updated_by_name := me; new.created_at := now(); new.updated_at := now();
    if new.validation_status = 'validated' then new.validated_by_name := me; new.validated_at := now(); end if;
    return new;
  end if;
  new.updated_by_name := me; new.updated_at := now();
  select coalesce(array_agg(n.key order by n.key), '{}') into changed
    from jsonb_each(to_jsonb(new)) n join jsonb_each(to_jsonb(old)) o on o.key = n.key
   where n.value is distinct from o.value and not (n.key = any(skip));
  if new.validation_status is distinct from old.validation_status then
    if new.validation_status = 'validated' then new.validated_by_name := me; new.validated_at := now();
      insert into public.party_log(kind, tpo_party_id, fr_partner_code, action, detail, by_name) values (new.kind, new.tpo_party_id, new.fr_partner_code, 'validated', jsonb_build_object('note', new.validation_note), me);
    else
      if old.validation_status = 'validated' then new.validated_by_name := null; new.validated_at := null; end if;
      insert into public.party_log(kind, tpo_party_id, fr_partner_code, action, detail, by_name) values (new.kind, new.tpo_party_id, new.fr_partner_code, 'status_' || new.validation_status, jsonb_build_object('note', new.validation_note), me);
    end if;
  elsif array_length(changed, 1) is not null and old.validation_status = 'validated' then
    new.validation_status := 'needs_review'; new.validated_by_name := null; new.validated_at := null;
  end if;
  if array_length(changed, 1) is not null then
    insert into public.party_log(kind, tpo_party_id, fr_partner_code, action, detail, by_name)
      values (new.kind, new.tpo_party_id, new.fr_partner_code, 'edited', jsonb_build_object('fields', to_jsonb(changed), 'was_validated', old.validation_status = 'validated'), me);
  end if;
  return new;
end $$;

-- link or unlink one app record (p_ref null or empty = unlink); logged
create or replace function public.party_link_set(p_kind text, p_key text, p_col text, p_ref text)
returns void language plpgsql security definer set search_path to 'public' as $$
declare me text; pid uuid; r text := nullif(trim(coalesce(p_ref, '')), ''); v_app text; nm text;
begin
  if not public.hub_can_tpo() then raise exception 'No access'; end if;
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
revoke all on function public.party_link_set(text, text, text, text) from public, anon;
grant execute on function public.party_link_set(text, text, text, text) to authenticated;
