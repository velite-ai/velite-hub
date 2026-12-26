-- Velite Hub: Production v19 — generic formula master (step 1 of generic bulk → mother and child batches).
-- * A generic formula is one ACTUAL production formula per approval number (prod_formulas.kind = 'generic'). Its quantities are uploaded in the Hub and are never read from the BOM app:
--   the BOM formula is a different thing. Only the raw material names are linked to the BOM list, as for every other production formula.
-- * It uses the same versions, pH range, phases and SOP as the product formulas, so planning and the batch sheet work with it as they are. Product formulas do not change.
-- * New on a generic formula: approval number, company (VP / VH) and density (kg per litre).
-- * prod_generic_brands: the brands made from it (brand, pack size, party, equivalent product). The Hub only suggests them; a person confirms or refuses each one. Nothing is linked by itself.
-- * Owners create, change and confirm. Planners can see the generic formulas and their brands, never the ingredients or quantities.

alter table public.prod_formulas add column if not exists approval_no text, add column if not exists approval_key text, add column if not exists firm_id text, add column if not exists density numeric;
alter table public.prod_formulas drop constraint if exists prod_formulas_kind_check;
alter table public.prod_formulas add constraint prod_formulas_kind_check check (kind in ('velite','third_party','generic'));
alter table public.prod_formulas drop constraint if exists prod_formulas_generic_check;
alter table public.prod_formulas add constraint prod_formulas_generic_check check (kind <> 'generic' or (coalesce(approval_key, '') <> '' and firm_id is not null and firm_id in ('VP','VH')));
alter table public.prod_formulas drop constraint if exists prod_formulas_density_check;
alter table public.prod_formulas add constraint prod_formulas_density_check check (density is null or density between 0.5 and 2);
-- product formulas: one per name, as before. Generic formulas: one per approval number (several approvals share a generic name, e.g. "Moisturizing Cream").
drop index if exists public.prod_formulas_key;
create unique index prod_formulas_key on public.prod_formulas (kind, name_key, coalesce(lower(party_name), '')) where kind <> 'generic';
create unique index if not exists prod_formulas_approval on public.prod_formulas (approval_key) where kind = 'generic';

create table if not exists public.prod_generic_brands (
  id uuid primary key default gen_random_uuid(),
  formula_id uuid not null references public.prod_formulas(id),
  brand_name text not null, brand_key text not null,
  pack_size text, pack_key text not null default '',
  party_name text, party_key text not null default '',
  equivalent_product_id uuid references public.tpo_eq_products(id) on delete set null,
  bom_code text,
  source text not null default 'typed' check (source in ('bom','orders','typed')),
  status text not null default 'confirmed' check (status in ('confirmed','refused')),
  decided_by uuid, decided_by_name text, decided_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (formula_id, brand_key, pack_key, party_key)
);
-- a brand and pack of a party is made from one generic formula only
create unique index if not exists prod_generic_brands_one on public.prod_generic_brands (brand_key, pack_key, party_key) where status = 'confirmed';
alter table public.prod_generic_brands enable row level security;
revoke all on public.prod_generic_brands from anon, authenticated;
drop trigger if exists prod_generic_brands_keep on public.prod_generic_brands;
create trigger prod_generic_brands_keep before delete on public.prod_generic_brands for each row execute function public.prod_no_delete();

-- ── small rules (the same rules are in src/lib/prodGeneric.js) ───────────
create or replace function public.prod_apn_key(t text) returns text language sql immutable as $$ select upper(regexp_replace(coalesce(t, ''), '[^A-Za-z0-9]', '', 'g')) $$;
-- VP... = Velite Pharmaceuticals, RVH-... / VH... = Velite Healthcare; anything else says nothing
create or replace function public.prod_apn_firm(t text) returns text language sql immutable as $$
  select case when public.prod_apn_key(t) ~ '^VP\d' then 'VP' when public.prod_apn_key(t) ~ '^R?VH\d' then 'VH' end $$;
-- the BOM sometimes holds several numbers in one field ("RVH-15, RVH-17")
create or replace function public.prod_apn_has(field text, k text) returns boolean language sql immutable as $$
  select k <> '' and (public.prod_apn_key(field) = k or exists (select 1 from regexp_split_to_table(coalesce(field, ''), '[,;/&+\n]') p where public.prod_apn_key(p) = k)) $$;
-- "50 gm" = "50G", "100 ML" = "100ml", "1 Ltr" = "1L"
create or replace function public.prod_pack_key(t text) returns text language sql immutable as $$
  select regexp_replace(regexp_replace(regexp_replace(upper(coalesce(t, '')), '[^A-Z0-9.]', '', 'g'), '(\d)(GMS?|GRAMS?)$', '\1G'), '(\d)(LTRS?|LITRES?|LITERS?)$', '\1L') $$;
revoke execute on function public.prod_apn_key(text), public.prod_apn_firm(text), public.prod_apn_has(text, text), public.prod_pack_key(text) from public, anon, authenticated;

-- ── the list and the approval numbers to choose from ─────────────────────
create or replace function public.prod_formula_list() returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.prod_planner() then raise exception 'Not allowed to plan production'; end if;
  return coalesce((select jsonb_agg(x order by x->>'name') from (
    select jsonb_build_object('id', f.id, 'kind', f.kind, 'party_name', f.party_name, 'name', f.name, 'version', v.version, 'total', case when public.hub_is_owner() then v.total end, 'ingredients', jsonb_array_length(v.lines), 'updated', v.created_at, 'updated_by', v.created_by_name,
      'approval_no', f.approval_no, 'firm_id', f.firm_id, 'density', f.density, 'ph_min', f.ph_min, 'ph_max', f.ph_max,
      'sop', case when f.kind = 'generic' then (select s.status from public.prod_sops s where s.version_id = v.id order by (s.status = 'approved') desc, s.revision desc limit 1) end,
      'brands', case when f.kind = 'generic' then coalesce((select jsonb_agg(distinct b.brand_name) from public.prod_generic_brands b where b.formula_id = f.id and b.status = 'confirmed'), '[]'::jsonb) end) x
    from public.prod_formulas f join lateral (select * from public.prod_formula_versions where formula_id = f.id order by version desc limit 1) v on true) s), '[]'::jsonb);
end $$;

create or replace function public.prod_generic_approvals() returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.hub_is_owner() then raise exception 'Only an owner'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('no', a.approval_no, 'name', a.cosmetic_name, 'products', a.product_name, 'firm', public.prod_apn_firm(a.approval_no)) order by a.approval_no) from public.bom_approvals a), '[]'::jsonb);
end $$;

-- ── saving a generic formula: a new one, or a new version of the one under this approval number ────
create or replace function public.prod_generic_save(p_approval text, p_firm text, p_name text, p_density numeric, p_lines jsonb, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare nm text := regexp_replace(btrim(coalesce(p_name,'')), '\s+', ' ', 'g'); ap text := regexp_replace(btrim(coalesce(p_approval,'')), '\s+', ' ', 'g'); k text := public.prod_apn_key(p_approval);
  f record; fid uuid; ver int; norm jsonb := '[]'::jsonb; tot numeric := 0; last_lines jsonb; who text; i int := 0; el jsonb; q numeric; ing text; rid text; rname text;
begin
  if not public.hub_is_owner() then raise exception 'Only an owner can save formulas'; end if;
  if length(ap) > 40 or k !~ '\d' then raise exception 'Give the approval number'; end if;
  if p_firm is null or p_firm not in ('VP','VH') then raise exception 'Choose the company: VP or VH'; end if;
  if public.prod_apn_firm(ap) <> p_firm then raise exception 'Approval number % belongs to %, not %', ap, public.prod_apn_firm(ap), p_firm; end if;
  if p_density is not null and (p_density < 0.5 or p_density > 2) then raise exception 'Density must be between 0.5 and 2 kg per litre'; end if;
  if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) < 1 or jsonb_array_length(p_lines) > 80 then raise exception 'A formula needs 1 to 80 ingredients'; end if;
  for el in select * from jsonb_array_elements(p_lines) loop
    i := i + 1; ing := btrim(coalesce(el->>'ingredient','')); rid := btrim(coalesce(el->>'rm_id',''));
    begin q := round((el->>'qty')::numeric, 4); exception when others then q := null; end;
    if ing = '' or length(ing) > 120 then raise exception 'Ingredient % has no name, or it is too long', i; end if;
    if q is null or q <= 0 or q = 'NaN' then raise exception 'Ingredient % (%) needs a quantity above zero', i, ing; end if;
    if upper(btrim(coalesce(el->>'unit','KG'))) <> 'KG' then raise exception 'Ingredient % (%): quantities must be in KG', i, ing; end if;
    rid := coalesce((select canonical_id from public.prod_rm_same where rm_id = rid), rid);
    select name into rname from public.bom_raw_materials where id = rid;
    if rname is null then raise exception 'Ingredient % (%) is not linked to a raw material of the BOM app', i, ing; end if;
    norm := norm || jsonb_build_array(jsonb_build_object('sr', i, 'ingredient', ing, 'unit', 'KG', 'qty', q, 'rm_id', rid, 'rm_name', rname));
    tot := tot + q;
  end loop;
  select full_name into who from public.hub_profiles where id = auth.uid();
  perform pg_advisory_xact_lock(hashtext('prod_generic:' || k));
  select * into f from public.prod_formulas where kind = 'generic' and approval_key = k;
  if f.id is null then
    if length(nm) < 2 or length(nm) > 120 then raise exception 'The generic name must be 2 to 120 letters'; end if;
    insert into public.prod_formulas (kind, name, name_key, approval_no, approval_key, firm_id, density, created_by, created_by_name)
      values ('generic', nm, lower(nm), ap, k, p_firm, p_density, auth.uid(), who) returning id into fid;
  else
    -- the name and density of an existing generic formula are changed with "Edit details", not by an upload; an empty density is filled in
    fid := f.id; nm := f.name;
    if f.density is null and p_density is not null then update public.prod_formulas set density = p_density where id = fid; end if;
  end if;
  insert into public.prod_rm_alias (key, rm_id, ingredient, created_by)
    select distinct on (1) lower(regexp_replace(e->>'ingredient', '[^A-Za-z0-9]', '', 'g')), e->>'rm_id', e->>'ingredient', auth.uid() from jsonb_array_elements(norm) e where e->>'ingredient' ~ '[A-Za-z0-9]' order by 1, (e->>'sr')::int desc
    on conflict (key) do update set rm_id = excluded.rm_id, ingredient = excluded.ingredient, created_by = excluded.created_by;
  select version, lines into ver, last_lines from public.prod_formula_versions where formula_id = fid order by version desc limit 1;
  if last_lines = norm or (last_lines is not null and (select jsonb_agg(jsonb_build_array(e->>'ingredient', (e->>'qty')::numeric, e->>'rm_id') order by (e->>'sr')::int) from jsonb_array_elements(last_lines) e)
       = (select jsonb_agg(jsonb_build_array(e->>'ingredient', (e->>'qty')::numeric, e->>'rm_id') order by (e->>'sr')::int) from jsonb_array_elements(norm) e)) then
    return jsonb_build_object('formula_id', fid, 'version', ver, 'status', 'unchanged'); end if;
  ver := coalesce(ver, 0) + 1;
  insert into public.prod_formula_versions (formula_id, version, lines, total, note, created_by, created_by_name) values (fid, ver, norm, tot, nullif(btrim(coalesce(p_note,'')),''), auth.uid(), who);
  perform public.prod_log('generic_save', fid, null, ap || ' ' || nm || ' v' || ver || ' total ' || tot);
  return jsonb_build_object('formula_id', fid, 'version', ver, 'status', case when ver = 1 then 'created' else 'new_version' end);
end $$;

-- generic name and density (the approval number and company stay: they are what the formula is)
create or replace function public.prod_generic_edit(p_formula uuid, p_name text, p_density numeric) returns void language plpgsql security definer set search_path = public as $$
declare f record; nm text := regexp_replace(btrim(coalesce(p_name,'')), '\s+', ' ', 'g');
begin
  if not public.hub_is_owner() then raise exception 'Only an owner can change a formula'; end if;
  select * into f from public.prod_formulas where id = p_formula and kind = 'generic' for update; if f.id is null then raise exception 'Generic formula not found'; end if;
  if length(nm) < 2 or length(nm) > 120 then raise exception 'The generic name must be 2 to 120 letters'; end if;
  if p_density is not null and (p_density < 0.5 or p_density > 2) then raise exception 'Density must be between 0.5 and 2 kg per litre'; end if;
  if f.name = nm and f.density is not distinct from p_density then return; end if;
  update public.prod_formulas set name = nm, name_key = lower(nm), density = p_density where id = f.id;
  perform public.prod_log('generic_edit', f.id, null, f.approval_no || ': ' || f.name || ' -> ' || nm || ', density ' || coalesce(f.density::text, '-') || ' -> ' || coalesce(p_density::text, '-'));
end $$;

-- ── the brands under a generic formula ───────────────────────────────────
-- planners: the confirmed brands. Owners also get the suggestions, the refused ones and the equivalent products to choose from.
create or replace function public.prod_generic_open(p_formula uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare f record; owner boolean := public.hub_is_owner(); res jsonb;
begin
  if not public.prod_planner() then raise exception 'Not allowed to plan production'; end if;
  select * into f from public.prod_formulas where id = p_formula and kind = 'generic'; if f.id is null then raise exception 'Generic formula not found'; end if;
  res := jsonb_build_object('id', f.id, 'name', f.name, 'approval_no', f.approval_no, 'firm_id', f.firm_id, 'density', f.density, 'ph_min', f.ph_min, 'ph_max', f.ph_max,
    'brands', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'brand', b.brand_name, 'pack', b.pack_size, 'party', b.party_name, 'eq_id', b.equivalent_product_id, 'eq', e.product_name, 'source', b.source, 'by', b.decided_by_name, 'at', b.decided_at) order by b.brand_name, b.pack_size)
      from public.prod_generic_brands b left join public.tpo_eq_products e on e.id = b.equivalent_product_id where b.formula_id = f.id and b.status = 'confirmed'), '[]'::jsonb));
  if not owner then return res; end if;
  return res || jsonb_build_object(
    'refused', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'brand', b.brand_name, 'pack', b.pack_size, 'party', b.party_name, 'by', b.decided_by_name, 'at', b.decided_at) order by b.brand_name) from public.prod_generic_brands b where b.formula_id = f.id and b.status = 'refused'), '[]'::jsonb),
    'equivalents', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', product_name) order by product_name) from public.tpo_eq_products where is_active), '[]'::jsonb),
    'suggestions', coalesce((
      with bom as (
        select distinct on (x.bk, x.pk, x.party_key) x.* from (
          select public.prod_base_product(b.name) brand, public.prod_product_key(public.prod_base_product(b.name)) bk,
            coalesce(nullif(btrim(coalesce(trim_scale(b.fill_ml)::text || case when coalesce(b.fill_unit, '') ~* '^g' then 'G' when coalesce(b.fill_unit, '') ~* '^k' then 'KG' when coalesce(b.fill_unit, '') ~* '^l' then 'L' else 'ML' end, '')), ''), '') pack,
            nullif(btrim(b.brand), '') party, public.prod_product_key(b.brand) party_key, b.code, coalesce(c.cats->>'approved', '') = 'true' approved
          from public.bom_formulas b left join public.bom_formula_costs c on c.code = b.code
          where public.prod_apn_has(c.cats->>'apn', f.approval_key) or exists (select 1 from public.bom_approvals a where a.formula_code = b.code and public.prod_apn_key(a.approval_no) = f.approval_key)) y
          cross join lateral (select y.*, public.prod_pack_key(y.pack) pk) x
        where x.bk <> '' order by x.bk, x.pk, x.party_key, x.approved desc, x.code),
      ord as (
        select distinct on (x.bk, x.pk, x.party_key) x.* from (
          select public.prod_base_product(o.brand_name) brand, public.prod_product_key(public.prod_base_product(o.brand_name)) bk, coalesce(btrim(o.pack_size), '') pack, public.prod_pack_key(o.pack_size) pk,
            nullif(btrim(o.company_name), '') party, public.prod_product_key(o.company_name) party_key, o.equivalent_product_id eq, o.order_date
          from public.tpo_orders o where o.deleted_at is null and public.prod_apn_has(o.retention_approval_number, f.approval_key)) x
        where x.bk <> '' order by x.bk, x.pk, x.party_key, (x.eq is not null) desc, x.order_date desc nulls last),
      sug as (
        select brand, bk, pack, pk, party, party_key, code, approved, 'bom' source from bom
        union all
        -- an order adds a brand the BOM does not have under this approval number
        select brand, bk, pack, pk, party, party_key, null, null, 'orders' from ord o where not exists (select 1 from bom b where b.bk = o.bk and b.pk = o.pk))
      select jsonb_agg(jsonb_build_object('brand', s.brand, 'pack', s.pack, 'party', s.party, 'bom_code', s.code, 'approved', s.approved, 'source', s.source, 'eq_id', e.id, 'eq', e.product_name,
          'elsewhere', (select g.approval_no || ' ' || g.name from public.prod_generic_brands b join public.prod_formulas g on g.id = b.formula_id where b.status = 'confirmed' and b.formula_id <> f.id and b.brand_key = s.bk and b.pack_key = s.pk limit 1)) order by s.brand, s.pack)
      from sug s
      left join lateral (select coalesce(
          (select o.eq from ord o where o.bk = s.bk and o.eq is not null order by (o.pk = s.pk) desc, o.order_date desc nulls last limit 1),
          (select t.equivalent_product_id from public.tpo_products t where t.equivalent_product_id is not null and public.prod_product_key(public.prod_base_product(t.brand_name)) = s.bk order by (public.prod_pack_key(t.pack_size) = s.pk) desc, t.id limit 1)) id) q on true
      left join public.tpo_eq_products e on e.id = q.id
      where not exists (select 1 from public.prod_generic_brands b where b.formula_id = f.id and b.brand_key = s.bk and b.pack_key = s.pk and (b.party_key = s.party_key or b.status = 'confirmed'))), '[]'::jsonb));
end $$;

-- one decision by an owner: confirm a brand (suggested or typed), or refuse a suggestion. Deciding again changes the earlier decision; every decision is in the audit list.
create or replace function public.prod_generic_brand_set(p_formula uuid, p_brand text, p_pack text, p_party text, p_equivalent uuid, p_confirm boolean, p_bom_code text default null, p_source text default 'typed') returns uuid
language plpgsql security definer set search_path = public as $$
declare f record; nm text := regexp_replace(btrim(coalesce(p_brand,'')), '\s+', ' ', 'g'); pk text := nullif(regexp_replace(btrim(coalesce(p_pack,'')), '\s+', ' ', 'g'), ''); pt text := nullif(regexp_replace(btrim(coalesce(p_party,'')), '\s+', ' ', 'g'), '');
  bk text; other text; who text; bid uuid;
begin
  if not public.hub_is_owner() then raise exception 'Only an owner can link a brand'; end if;
  select * into f from public.prod_formulas where id = p_formula and kind = 'generic'; if f.id is null then raise exception 'Generic formula not found'; end if;
  nm := public.prod_base_product(nm); bk := public.prod_product_key(nm);
  if bk = '' or length(nm) > 120 or length(coalesce(pk, '')) > 60 or length(coalesce(pt, '')) > 160 then raise exception 'Give the brand name'; end if;
  if p_confirm is null then raise exception 'Confirm or refuse'; end if;
  if p_confirm and pk is null then raise exception 'Give the pack size of %', nm; end if;
  if p_confirm then
    select g.approval_no || ' ' || g.name into other from public.prod_generic_brands b join public.prod_formulas g on g.id = b.formula_id
      where b.status = 'confirmed' and b.formula_id <> f.id and b.brand_key = bk and b.pack_key = public.prod_pack_key(pk) and b.party_key = public.prod_product_key(pt) limit 1;
    if other is not null then raise exception '% % is already under %. Remove it there first.', nm, pk, other; end if;
  end if;
  select full_name into who from public.hub_profiles where id = auth.uid();
  insert into public.prod_generic_brands as b (formula_id, brand_name, brand_key, pack_size, pack_key, party_name, party_key, equivalent_product_id, bom_code, source, status, decided_by, decided_by_name)
    values (f.id, nm, bk, pk, public.prod_pack_key(pk), pt, public.prod_product_key(pt), p_equivalent, nullif(btrim(coalesce(p_bom_code,'')), ''), case when p_source in ('bom','orders') then p_source else 'typed' end, case when p_confirm then 'confirmed' else 'refused' end, auth.uid(), who)
    on conflict (formula_id, brand_key, pack_key, party_key) do update set brand_name = excluded.brand_name, pack_size = excluded.pack_size, party_name = excluded.party_name, equivalent_product_id = excluded.equivalent_product_id,
      bom_code = coalesce(excluded.bom_code, b.bom_code), status = excluded.status, decided_by = excluded.decided_by, decided_by_name = excluded.decided_by_name, decided_at = now()
    returning id into bid;
  perform public.prod_log(case when p_confirm then 'generic_brand_confirm' else 'generic_brand_refuse' end, f.id, null, f.approval_no || ': ' || nm || coalesce(' ' || pk, '') || coalesce(' · ' || pt, ''));
  return bid;
end $$;

-- take a confirmed brand off again (kept as refused, with the reason in the audit list)
create or replace function public.prod_generic_brand_remove(p_id uuid, p_reason text) returns void language plpgsql security definer set search_path = public as $$
declare b record; who text;
begin
  if not public.hub_is_owner() then raise exception 'Only an owner can remove a brand'; end if;
  if length(btrim(coalesce(p_reason,''))) < 3 then raise exception 'Give a reason'; end if;
  select full_name into who from public.hub_profiles where id = auth.uid();
  update public.prod_generic_brands set status = 'refused', decided_by = auth.uid(), decided_by_name = who, decided_at = now() where id = p_id and status = 'confirmed' returning * into b;
  if b.id is null then raise exception 'That brand is not linked'; end if;
  perform public.prod_log('generic_brand_remove', b.formula_id, null, b.brand_name || coalesce(' ' || b.pack_size, '') || coalesce(' · ' || b.party_name, '') || ': ' || btrim(p_reason));
end $$;

revoke execute on function public.prod_formula_list(), public.prod_generic_approvals(), public.prod_generic_save(text,text,text,numeric,jsonb,text), public.prod_generic_edit(uuid,text,numeric), public.prod_generic_open(uuid),
  public.prod_generic_brand_set(uuid,text,text,text,uuid,boolean,text,text), public.prod_generic_brand_remove(uuid,text) from public, anon;
grant execute on function public.prod_formula_list(), public.prod_generic_approvals(), public.prod_generic_save(text,text,text,numeric,jsonb,text), public.prod_generic_edit(uuid,text,numeric), public.prod_generic_open(uuid),
  public.prod_generic_brand_set(uuid,text,text,text,uuid,boolean,text,text), public.prod_generic_brand_remove(uuid,text) to authenticated;
