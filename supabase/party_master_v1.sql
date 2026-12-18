-- Party master v1 (Dec 2026): one profile per franchisee and per third-party party, with a validation status.
-- Franchisees stay mastered in the console (fr_partners is a read-only copy written by the party-sync function).
-- Third-party identity stays in tpo_parties; everything the other apps hold beyond it lives in party_profiles.

create table if not exists public.fr_partners (
  code text primary key,
  console_id text,
  name text not null, owner_name text, phone text, gstin text, city text, state text, country text,
  kind text, tier text, special_discount_pct numeric, credit_limit numeric, credit_days integer,
  territory_state text, divisions text[], is_active boolean not null default true, since date,
  synced_at timestamptz not null default now()
);
alter table public.fr_partners enable row level security;
drop policy if exists frp_read on public.fr_partners; create policy frp_read on public.fr_partners for select using (public.hub_can_tpo());

create table if not exists public.party_profiles (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('franchisee', 'third_party')),
  tpo_party_id uuid unique references public.tpo_parties(id) on delete cascade,
  fr_partner_code text unique references public.fr_partners(code) on delete cascade,
  legal_name text, entity_type text, owner_name text, pan text, drug_licence_no text, drug_licence_expiry date,
  contact_name text, contact_designation text, whatsapp text, email text,
  accounts_contact_name text, accounts_contact_phone text, accounts_contact_email text,
  customer_care_no text, customer_care_email text,
  billing_address text, delivery_address text, district text, region text, pin_billing text, pin_delivery text,
  delivery_type text, dispatch_through text, usual_transporters text, destination_station text, special_instructions text,
  bom_client_ref text, crm_client_ref text, notes text,
  validation_status text not null default 'not_validated' check (validation_status in ('not_validated', 'submitted', 'validated', 'needs_review')),
  validated_by_name text, validated_at timestamptz, validation_note text,
  created_by_name text, created_at timestamptz not null default now(), updated_by_name text, updated_at timestamptz not null default now(),
  check ((kind = 'franchisee' and fr_partner_code is not null and tpo_party_id is null) or (kind = 'third_party' and tpo_party_id is not null and fr_partner_code is null))
);
alter table public.party_profiles enable row level security;
drop policy if exists pp_read on public.party_profiles; create policy pp_read on public.party_profiles for select using (public.hub_can_tpo());
drop policy if exists pp_ins on public.party_profiles;  create policy pp_ins on public.party_profiles for insert with check (public.hub_can_tpo());
drop policy if exists pp_upd on public.party_profiles;  create policy pp_upd on public.party_profiles for update using (public.hub_can_tpo()) with check (public.hub_can_tpo());

create table if not exists public.party_log (
  id bigserial primary key,
  kind text not null, tpo_party_id uuid, fr_partner_code text,
  action text not null, detail jsonb, by_name text, at timestamptz not null default now()
);
create index if not exists party_log_tpo on public.party_log (tpo_party_id, at desc);
create index if not exists party_log_fr on public.party_log (fr_partner_code, at desc);
alter table public.party_log enable row level security;
drop policy if exists pl_read on public.party_log; create policy pl_read on public.party_log for select using (public.hub_can_tpo());

-- who and when; an edit to a validated profile asks for another look; every change is logged
create or replace function public.party_profiles_guard() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare me text := case when auth.uid() is null then 'System' else public.hub_my_name() end;
        skip text[] := array['validation_status','validated_by_name','validated_at','validation_note','updated_by_name','updated_at','created_by_name','created_at'];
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
drop trigger if exists party_profiles_guard on public.party_profiles;
create trigger party_profiles_guard before insert or update on public.party_profiles for each row execute function public.party_profiles_guard();

-- a change to the identity a profile sits on (third-party row, or the console's copy) also asks for another look
create or replace function public.party_base_changed_tpo() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if (new.name, new.location, new.state, new.region, new.email, new.phone, new.gst_no, new.billing_address, new.delivery_address, new.delivery_type, new.dispatch_through, new.customer_care_no, new.customer_care_email, new.is_active)
     is distinct from (old.name, old.location, old.state, old.region, old.email, old.phone, old.gst_no, old.billing_address, old.delivery_address, old.delivery_type, old.dispatch_through, old.customer_care_no, old.customer_care_email, old.is_active) then
    update public.party_profiles set validation_status = 'needs_review', validated_by_name = null, validated_at = null where tpo_party_id = new.id and validation_status = 'validated';
    if found then insert into public.party_log(kind, tpo_party_id, action, detail, by_name) values ('third_party', new.id, 'base_edited', null, case when auth.uid() is null then 'System' else public.hub_my_name() end); end if;
  end if;
  return new;
end $$;
drop trigger if exists party_base_changed on public.tpo_parties;
create trigger party_base_changed after update on public.tpo_parties for each row execute function public.party_base_changed_tpo();

create or replace function public.party_base_changed_fr() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if (new.name, new.owner_name, new.phone, new.gstin, new.city, new.state, new.is_active) is distinct from (old.name, old.owner_name, old.phone, old.gstin, old.city, old.state, old.is_active) then
    update public.party_profiles set validation_status = 'needs_review', validated_by_name = null, validated_at = null where fr_partner_code = new.code and validation_status = 'validated';
    if found then insert into public.party_log(kind, fr_partner_code, action, detail, by_name) values ('franchisee', new.code, 'console_changed', null, 'Console'); end if;
  end if;
  return new;
end $$;
drop trigger if exists party_base_changed on public.fr_partners;
create trigger party_base_changed after update on public.fr_partners for each row execute function public.party_base_changed_fr();
