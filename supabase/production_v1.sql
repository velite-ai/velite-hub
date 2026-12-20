-- Velite Hub: Production module, step 1. Formulas (Velite and third-party, versioned, kept apart from the BOM app), the day's batch plan,
-- the chemist's access (switched on / off only by an owner), and an append-only record of every view and every batch entry, kept for audit.
-- Nobody reads these tables directly: everything goes through the functions below.
alter table public.hub_profiles add column if not exists production_access boolean not null default false;

create table if not exists public.prod_formulas (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('velite','third_party')),
  party_name text,
  name text not null,
  name_key text not null,
  created_by uuid, created_by_name text,
  created_at timestamptz not null default now()
);
create unique index if not exists prod_formulas_key on public.prod_formulas (kind, name_key, coalesce(lower(party_name), ''));

create table if not exists public.prod_formula_versions (
  id uuid primary key default gen_random_uuid(),
  formula_id uuid not null references public.prod_formulas(id),
  version int not null,
  lines jsonb not null,
  total numeric not null,
  note text,
  created_by uuid, created_by_name text,
  created_at timestamptz not null default now(),
  unique (formula_id, version)
);

create table if not exists public.prod_plans (
  id uuid primary key default gen_random_uuid(),
  plan_date date not null,
  floor text not null check (floor in ('ground','first','second')),
  formula_id uuid not null references public.prod_formulas(id),
  version_id uuid not null references public.prod_formula_versions(id),
  batch_kg numeric not null check (batch_kg > 0),
  batch_no text,
  status text not null default 'planned' check (status in ('planned','in_progress','done','cancelled')),
  planned_by uuid, planned_by_name text,
  created_at timestamptz not null default now(),
  started_at timestamptz, finished_at timestamptz, cancel_reason text
);
create index if not exists prod_plans_date on public.prod_plans (plan_date);

create table if not exists public.prod_entries (
  id bigint generated always as identity primary key,
  plan_id uuid not null references public.prod_plans(id),
  entry jsonb not null,
  by_id uuid, by_name text,
  at timestamptz not null default now()
);
create index if not exists prod_entries_plan on public.prod_entries (plan_id, at);

create table if not exists public.prod_audit (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  actor_id uuid, actor_name text,
  action text not null,
  formula_id uuid, plan_id uuid,
  detail text
);

-- kept for audit: versions, entries and the audit trail can never be changed or removed; plans are never deleted
create or replace function public.prod_no_change() returns trigger language plpgsql as $$
begin raise exception 'Production records are kept for audit and cannot be changed or deleted'; end $$;
drop trigger if exists prod_versions_keep on public.prod_formula_versions;
create trigger prod_versions_keep before update or delete on public.prod_formula_versions for each row execute function public.prod_no_change();
drop trigger if exists prod_entries_keep on public.prod_entries;
create trigger prod_entries_keep before update or delete on public.prod_entries for each row execute function public.prod_no_change();
drop trigger if exists prod_audit_keep on public.prod_audit;
create trigger prod_audit_keep before update or delete on public.prod_audit for each row execute function public.prod_no_change();
create or replace function public.prod_no_delete() returns trigger language plpgsql as $$
begin raise exception 'Plans are kept for audit: cancel instead of deleting'; end $$;
drop trigger if exists prod_plans_keep on public.prod_plans;
create trigger prod_plans_keep before delete on public.prod_plans for each row execute function public.prod_no_delete();
drop trigger if exists prod_formulas_keep on public.prod_formulas;
create trigger prod_formulas_keep before delete on public.prod_formulas for each row execute function public.prod_no_delete();

alter table public.prod_formulas enable row level security;
alter table public.prod_formula_versions enable row level security;
alter table public.prod_plans enable row level security;
alter table public.prod_entries enable row level security;
alter table public.prod_audit enable row level security;
revoke all on public.prod_formulas, public.prod_formula_versions, public.prod_plans, public.prod_entries, public.prod_audit from anon, authenticated;

-- ── helpers ──────────────────────────────────────────────────────────────
create or replace function public.prod_has_access() returns boolean language sql stable security definer set search_path = public as $$
  select public.hub_is_owner() or exists (select 1 from public.hub_profiles where id = auth.uid() and status = 'approved' and production_access) $$;
create or replace function public.prod_today() returns date language sql stable as $$ select (now() at time zone 'Asia/Kolkata')::date $$;
create or replace function public.prod_log(p_action text, p_formula uuid, p_plan uuid, p_detail text) returns void
language plpgsql security definer set search_path = public as $$
declare who text;
begin select full_name into who from public.hub_profiles where id = auth.uid();
  insert into public.prod_audit (actor_id, actor_name, action, formula_id, plan_id, detail) values (auth.uid(), who, p_action, p_formula, p_plan, left(p_detail, 500)); end $$;
revoke execute on function public.prod_log(text, uuid, uuid, text) from public, anon, authenticated;

-- ── formulas (owners only) ───────────────────────────────────────────────
create or replace function public.prod_formula_save(p_kind text, p_party text, p_name text, p_lines jsonb, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare nm text := regexp_replace(btrim(coalesce(p_name,'')), '\s+', ' ', 'g'); pk text := nullif(lower(btrim(coalesce(p_party,''))), '');
  fid uuid; ver int; norm jsonb; tot numeric; last_lines jsonb; who text; i int := 0; el jsonb; q numeric; ing text; u text;
begin
  if not public.hub_is_owner() then raise exception 'Only an owner can save formulas'; end if;
  if p_kind not in ('velite','third_party') then raise exception 'Choose Velite or Third-party'; end if;
  if p_kind = 'third_party' and pk is null then raise exception 'Third-party formulas need the party name'; end if;
  if p_kind = 'velite' then pk := null; end if;
  if length(nm) < 2 or length(nm) > 120 then raise exception 'Product name must be 2 to 120 letters'; end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) < 1 or jsonb_array_length(p_lines) > 80 then raise exception 'A formula needs 1 to 80 ingredients'; end if;
  norm := '[]'::jsonb; tot := 0;
  for el in select * from jsonb_array_elements(p_lines) loop
    i := i + 1; ing := btrim(coalesce(el->>'ingredient','')); u := upper(btrim(coalesce(el->>'unit','KG')));
    begin q := (el->>'qty')::numeric; exception when others then q := null; end;
    if ing = '' or length(ing) > 120 then raise exception 'Ingredient % has no name', i; end if;
    if q is null or q <= 0 then raise exception 'Ingredient % (%) needs a quantity above zero', i, ing; end if;
    if u not in ('KG') then raise exception 'Ingredient % (%): quantities must be in KG', i, ing; end if;
    norm := norm || jsonb_build_array(jsonb_build_object('sr', i, 'ingredient', ing, 'unit', 'KG', 'qty', round(q, 4)));
    tot := tot + round(q, 4);
  end loop;
  select id into fid from public.prod_formulas where kind = p_kind and name_key = lower(nm) and coalesce(lower(party_name),'') = coalesce(pk,'');
  select full_name into who from public.hub_profiles where id = auth.uid();
  if fid is null then
    insert into public.prod_formulas (kind, party_name, name, name_key, created_by, created_by_name)
      values (p_kind, case when p_kind = 'third_party' then btrim(p_party) end, nm, lower(nm), auth.uid(), who) returning id into fid;
  end if;
  select version, lines into ver, last_lines from public.prod_formula_versions where formula_id = fid order by version desc limit 1;
  if last_lines is not null and (select jsonb_agg(jsonb_build_object('i', e->>'ingredient', 'q', (e->>'qty')::numeric) order by (e->>'sr')::int) from jsonb_array_elements(last_lines) e)
       = (select jsonb_agg(jsonb_build_object('i', e->>'ingredient', 'q', (e->>'qty')::numeric) order by (e->>'sr')::int) from jsonb_array_elements(norm) e) then
    return jsonb_build_object('formula_id', fid, 'version', ver, 'status', 'unchanged'); end if;
  ver := coalesce(ver, 0) + 1;
  insert into public.prod_formula_versions (formula_id, version, lines, total, note, created_by, created_by_name) values (fid, ver, norm, tot, nullif(btrim(coalesce(p_note,'')),''), auth.uid(), who);
  perform public.prod_log('formula_save', fid, null, nm || ' v' || ver || ' total ' || tot);
  return jsonb_build_object('formula_id', fid, 'version', ver, 'status', case when ver = 1 then 'created' else 'new_version' end);
end $$;

create or replace function public.prod_formula_list() returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.hub_is_owner() then raise exception 'Only an owner can see the formula list'; end if;
  return coalesce((select jsonb_agg(x order by x->>'name') from (
    select jsonb_build_object('id', f.id, 'kind', f.kind, 'party_name', f.party_name, 'name', f.name, 'version', v.version, 'total', v.total, 'ingredients', jsonb_array_length(v.lines), 'updated', v.created_at, 'updated_by', v.created_by_name) x
    from public.prod_formulas f join lateral (select * from public.prod_formula_versions where formula_id = f.id order by version desc limit 1) v on true) s), '[]'::jsonb);
end $$;

create or replace function public.prod_formula_get(p_formula uuid, p_version int default null) returns jsonb language plpgsql security definer set search_path = public as $$
declare f record; v record;
begin
  if not public.hub_is_owner() then raise exception 'Only an owner can open a formula directly'; end if;
  select * into f from public.prod_formulas where id = p_formula; if f.id is null then raise exception 'Formula not found'; end if;
  select * into v from public.prod_formula_versions where formula_id = p_formula and (p_version is null or version = p_version) order by version desc limit 1;
  perform public.prod_log('formula_view', p_formula, null, f.name || ' v' || v.version);
  return jsonb_build_object('id', f.id, 'name', f.name, 'kind', f.kind, 'party_name', f.party_name, 'version', v.version, 'lines', v.lines, 'total', v.total, 'note', v.note, 'created_by_name', v.created_by_name, 'created_at', v.created_at,
    'versions', (select jsonb_agg(jsonb_build_object('version', x.version, 'total', x.total, 'at', x.created_at, 'by', x.created_by_name, 'note', x.note) order by x.version desc) from public.prod_formula_versions x where x.formula_id = p_formula));
end $$;

-- ── the day's plan (owners plan; the chemist sees only that day's batches) ────
create or replace function public.prod_plan_add(p_date date, p_floor text, p_formula uuid, p_kg numeric, p_batch_no text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare vid uuid; pid uuid; who text; nm text;
begin
  if not public.hub_is_owner() then raise exception 'Only an owner can plan a batch'; end if;
  if p_date is null or p_date < public.prod_today() - 7 then raise exception 'Choose today or a coming date'; end if;
  select id into vid from public.prod_formula_versions where formula_id = p_formula order by version desc limit 1;
  if vid is null then raise exception 'Formula not found'; end if;
  select full_name into who from public.hub_profiles where id = auth.uid();
  insert into public.prod_plans (plan_date, floor, formula_id, version_id, batch_kg, batch_no, planned_by, planned_by_name)
    values (p_date, p_floor, p_formula, vid, p_kg, nullif(btrim(coalesce(p_batch_no,'')),''), auth.uid(), who) returning id into pid;
  select name into nm from public.prod_formulas where id = p_formula;
  perform public.prod_log('plan_add', p_formula, pid, nm || ' ' || p_kg || ' kg, ' || p_floor || ' floor, ' || p_date);
  return pid;
end $$;

create or replace function public.prod_plan_cancel(p_plan uuid, p_reason text) returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.hub_is_owner() then raise exception 'Only an owner can cancel a batch'; end if;
  if length(btrim(coalesce(p_reason,''))) < 3 then raise exception 'Give a reason'; end if;
  update public.prod_plans set status = 'cancelled', cancel_reason = btrim(p_reason) where id = p_plan and status in ('planned','in_progress');
  if not found then raise exception 'This batch cannot be cancelled'; end if;
  perform public.prod_log('plan_cancel', null, p_plan, p_reason);
end $$;

create or replace function public.prod_plan_list(p_date date) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare owner boolean := public.hub_is_owner();
begin
  if not public.prod_has_access() then raise exception 'No production access'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'plan_date', p.plan_date, 'floor', p.floor, 'name', f.name, 'kind', f.kind, 'party_name', f.party_name, 'batch_kg', p.batch_kg, 'batch_no', p.batch_no,
      'status', p.status, 'version', v.version, 'started_at', p.started_at, 'finished_at', p.finished_at, 'planned_by_name', p.planned_by_name, 'cancel_reason', p.cancel_reason) order by p.floor, p.created_at)
    from public.prod_plans p join public.prod_formulas f on f.id = p.formula_id join public.prod_formula_versions v on v.id = p.version_id
    where (owner and p.plan_date = p_date) or (not owner and p.status <> 'cancelled' and ((p.plan_date = public.prod_today() and p_date = p.plan_date and p.status <> 'done') or p.status = 'in_progress' and p_date = public.prod_today()))), '[]'::jsonb);
end $$;

create or replace function public.prod_plan_open(p_plan uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare p record; f record; v record; owner boolean := public.hub_is_owner(); k numeric;
begin
  if not public.prod_has_access() then raise exception 'No production access'; end if;
  select * into p from public.prod_plans where id = p_plan; if p.id is null then raise exception 'Batch not found'; end if;
  if not owner and (p.status in ('cancelled','done') or (p.plan_date <> public.prod_today() and p.status <> 'in_progress')) then raise exception 'This batch is not open for you today'; end if;
  select * into f from public.prod_formulas where id = p.formula_id; select * into v from public.prod_formula_versions where id = p.version_id;
  k := p.batch_kg / 100;
  perform public.prod_log('formula_view', p.formula_id, p.id, f.name || ' v' || v.version || ' for ' || p.batch_kg || ' kg');
  return jsonb_build_object('id', p.id, 'plan_date', p.plan_date, 'floor', p.floor, 'name', f.name, 'kind', f.kind, 'party_name', f.party_name, 'version', v.version, 'batch_kg', p.batch_kg, 'batch_no', p.batch_no, 'status', p.status,
    'total_per_100', v.total, 'yield_kg', p.batch_kg, 'weigh_total', round(v.total * k, 3),
    'lines', (select jsonb_agg(jsonb_build_object('sr', (e->>'sr')::int, 'ingredient', e->>'ingredient', 'unit', 'KG', 'qty', round((e->>'qty')::numeric * k, 3)) order by (e->>'sr')::int) from jsonb_array_elements(v.lines) e));
end $$;

create or replace function public.prod_plan_status(p_plan uuid, p_status text) returns void language plpgsql security definer set search_path = public as $$
declare p record; owner boolean := public.hub_is_owner();
begin
  if not public.prod_has_access() then raise exception 'No production access'; end if;
  select * into p from public.prod_plans where id = p_plan for update; if p.id is null then raise exception 'Batch not found'; end if;
  if p_status = 'in_progress' and p.status = 'planned' and (owner or p.plan_date = public.prod_today()) then
    update public.prod_plans set status = 'in_progress', started_at = now() where id = p_plan;
  elsif p_status = 'done' and p.status = 'in_progress' then
    update public.prod_plans set status = 'done', finished_at = now() where id = p_plan;
  else raise exception 'That change is not allowed'; end if;
  perform public.prod_log('plan_' || p_status, p.formula_id, p_plan, null);
end $$;

create or replace function public.prod_entry_add(p_plan uuid, p_entry jsonb) returns bigint language plpgsql security definer set search_path = public as $$
declare p record; who text; eid bigint;
begin
  if not public.prod_has_access() then raise exception 'No production access'; end if;
  select * into p from public.prod_plans where id = p_plan; if p.id is null then raise exception 'Batch not found'; end if;
  if p.status in ('cancelled') or (p.status = 'done' and not public.hub_is_owner()) or (p.status = 'planned') then raise exception 'Start the batch first'; end if;
  if jsonb_typeof(p_entry) <> 'object' or length(p_entry::text) > 30000 then raise exception 'The record is too large'; end if;
  select full_name into who from public.hub_profiles where id = auth.uid();
  insert into public.prod_entries (plan_id, entry, by_id, by_name) values (p_plan, p_entry, auth.uid(), who) returning id into eid;
  perform public.prod_log('entry_add', p.formula_id, p_plan, null);
  return eid;
end $$;

create or replace function public.prod_entries(p_plan uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.prod_has_access() then raise exception 'No production access'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', id, 'entry', entry, 'by_name', by_name, 'at', at) order by id) from public.prod_entries where plan_id = p_plan), '[]'::jsonb);
end $$;

-- ── access (owners only) ─────────────────────────────────────────────────
create or replace function public.prod_access_list() returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.hub_is_owner() then raise exception 'Only an owner'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', id, 'full_name', full_name, 'role', role, 'on', production_access) order by full_name) from public.hub_profiles where status = 'approved' and role <> 'owner'), '[]'::jsonb);
end $$;
create or replace function public.prod_access_set(p_user uuid, p_on boolean) returns void language plpgsql security definer set search_path = public as $$
declare nm text;
begin
  if not public.hub_is_owner() then raise exception 'Only an owner can give or remove production access'; end if;
  update public.hub_profiles set production_access = p_on where id = p_user returning full_name into nm;
  if nm is null then raise exception 'Person not found'; end if;
  perform public.prod_log(case when p_on then 'access_on' else 'access_off' end, null, null, nm);
end $$;
create or replace function public.prod_audit_list(p_limit int default 300) returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.hub_is_owner() then raise exception 'Only an owner'; end if;
  return coalesce((select jsonb_agg(to_jsonb(a) order by a.id desc) from (select id, at, actor_name, action, detail from public.prod_audit order by id desc limit least(greatest(p_limit,1), 1000)) a), '[]'::jsonb);
end $$;

revoke execute on function public.prod_formula_save(text,text,text,jsonb,text), public.prod_formula_list(), public.prod_formula_get(uuid,int), public.prod_plan_add(date,text,uuid,numeric,text), public.prod_plan_cancel(uuid,text),
  public.prod_plan_list(date), public.prod_plan_open(uuid), public.prod_plan_status(uuid,text), public.prod_entry_add(uuid,jsonb), public.prod_entries(uuid), public.prod_access_list(), public.prod_access_set(uuid,boolean), public.prod_audit_list(int),
  public.prod_has_access(), public.prod_today() from public, anon;
grant execute on function public.prod_formula_save(text,text,text,jsonb,text), public.prod_formula_list(), public.prod_formula_get(uuid,int), public.prod_plan_add(date,text,uuid,numeric,text), public.prod_plan_cancel(uuid,text),
  public.prod_plan_list(date), public.prod_plan_open(uuid), public.prod_plan_status(uuid,text), public.prod_entry_add(uuid,jsonb), public.prod_entries(uuid), public.prod_access_list(), public.prod_access_set(uuid,boolean), public.prod_audit_list(int),
  public.prod_has_access(), public.prod_today() to authenticated;
