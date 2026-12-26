-- Velite Hub: Production v21 — batch log and search (step 3).
-- * The log = every batch of Batch Detail, every bulk (mother), and every production batch that has no Batch Detail entry yet.
-- * Search by product, batch number, generic name, approval number, ingredient, company, dates, stage; owners also by party.
-- * Where the ingredients of a batch are known from is always told apart:
--     'made' = the formula version the batch was made to in Production (plus a brand's own last-step ingredients)
--     'bom'  = the BOM app's formula of the same product. The formula actually made can differ from the BOM, so this is an indication only.
--   Batches whose ingredients are not known are counted and reported, never silently left out.
-- * Confidentiality: in an ingredient search everybody but an owner gets the batch and the product name (with company and month, which make a batch number unique). Quantities and party names go to owners only.
-- * Old batches are linked, not changed: prod_log_links ties a product name of Batch Detail to a BOM product and / or an approval number.

create table if not exists public.prod_log_links (
  firm_id text not null check (firm_id in ('VP','VH')), product_key text not null, product_name text not null,
  bom_code text, approval_no text, not_found boolean not null default false,
  decided_by uuid, decided_by_name text, decided_at timestamptz not null default now(),
  primary key (firm_id, product_key), check (not_found = (bom_code is null and approval_no is null)));
alter table public.prod_log_links enable row level security; revoke all on public.prod_log_links from anon, authenticated;

create or replace function public.prod_log_ok() returns boolean language sql stable security definer set search_path = public as $$ select public.hub_is_owner() or public.prod_planner() or public.hub_can_batch_view() $$;
-- "RVH-15, RVH-17" -> {RVH15,RVH17}; only numbers of that company
create or replace function public.prod_log_apns(t text, p_firm text) returns text[] language sql immutable as $$
  select coalesce(array_agg(distinct k), '{}') from (select public.prod_apn_key(m[1]) k from regexp_matches(upper(coalesce(t, '')), '(R?VH[\s./-]*\d+|VP[\s./-]*\d+)', 'g') m) x where public.prod_apn_firm(k) = p_firm $$;
create or replace function public.prod_log_apn_text(k text) returns text language sql stable security definer set search_path = public as $$
  select coalesce((select a.approval_no from public.bom_approvals a where public.prod_apn_key(a.approval_no) = k limit 1), regexp_replace(k, '^([A-Z]+)(\d+)$', '\1-\2')) $$;
create or replace function public.prod_log_rm_ids(p_lines jsonb, p_field text) returns text[] language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(distinct coalesce(s.canonical_id, e->>p_field)), '{}') from jsonb_array_elements(case when jsonb_typeof(p_lines) = 'array' then p_lines else '[]'::jsonb end) e left join public.prod_rm_same s on s.rm_id = e->>p_field where coalesce(e->>p_field, '') <> '' $$;

-- internal: one row per batch, with everything a search looks at
create or replace function public.prod_log_base() returns table (id uuid, src text, firm_id text, kind text, batch_no text, product text, pkey text, mfg date, exp date, stage text, pieces int, kg numeric, unit text, bulk_no text, plan_id uuid,
  apns text[], generic text, ing_src text, rms text[], bom_codes text[], party text, flagged boolean, sort_at timestamptz) language sql stable security definer set search_path = public as $$
  with b as materialized (select h.*, public.prod_product_key(h.product_name) fk, public.prod_product_key(public.prod_base_product(h.product_name)) bk from public.hub_batches h where h.deleted_at is null),
  bom as materialized (
    select f.code, public.prod_product_key(f.name) fk, public.prod_product_key(public.prod_base_product(f.name)) bk, nullif(btrim(f.brand), '') party, public.prod_log_rm_ids(i.ingredients, 'id') rms,
      concat_ws(',', c.cats->>'apn', (select string_agg(a.approval_no, ',') from public.bom_approvals a where a.formula_code = f.code)) apn
    from public.bom_formulas f left join public.bom_formula_ingredients i on i.code = f.code left join public.bom_formula_costs c on c.code = f.code),
  ord as materialized (
    select public.prod_product_key(public.prod_base_product(o.brand_name)) bk, string_agg(distinct o.retention_approval_number, ',') apn, string_agg(distinct nullif(btrim(o.company_name), ''), ', ') party from public.tpo_orders o where o.deleted_at is null group by 1),
  prods as materialized (select distinct b.firm_id, b.fk, b.bk from b),
  -- a product: the link a person made, else the BOM product with the same name and pack size, else with the same name
  pr as materialized (
    select p.firm_id, p.fk, p.bk, l.not_found, l.approval_no l_apn, m.codes, m.rms, m.apn, m.party, o.apn o_apn, o.party o_party
    from prods p left join public.prod_log_links l on l.firm_id = p.firm_id and l.product_key = p.bk left join ord o on o.bk = p.bk and p.bk <> ''
    left join lateral (select array_agg(x.code order by x.code) codes, (select array_agg(distinct r) from bom y, unnest(y.rms) r where y.code = any(array_agg(x.code))) rms, string_agg(x.apn, ',') apn, string_agg(distinct x.party, ', ') party
      from bom x where case when l.bom_code is not null then x.code = l.bom_code when l.not_found then false when p.bk = '' then false when exists (select 1 from bom z where z.fk = p.fk) then x.fk = p.fk else x.bk = p.bk end) m on true),
  vers as materialized (select v.id, public.prod_log_rm_ids(v.lines, 'rm_id') rms from public.prod_formula_versions v),
  pl as materialized (select distinct on (p.hub_batch_id) p.* from public.prod_plans p where p.hub_batch_id is not null and p.status <> 'cancelled' order by p.hub_batch_id, p.created_at desc),
  gen as materialized (select f.approval_key k, min(f.name) name from public.prod_formulas f where f.kind = 'generic' group by 1),
  app as materialized (select public.prod_apn_key(a.approval_no) k, min(a.cosmetic_name) name from public.bom_approvals a group by 1),
  allrows as (
    select b.id, 'batch' src, b.firm_id, b.kind, b.batch_no, b.product_name product, b.bk pkey, b.mfg, b.exp, b.status stage, b.pieces, b.batch_size kg, b.batch_size_unit unit, mo.batch_no bulk_no, coalesce(mo.plan_id, pl.id) plan_id,
      case when f.approval_key is not null then array[f.approval_key] when cardinality(public.prod_log_apns(pr.l_apn, b.firm_id)) > 0 then public.prod_log_apns(pr.l_apn, b.firm_id)
        when cardinality(public.prod_log_apns(pr.apn, b.firm_id)) > 0 then public.prod_log_apns(pr.apn, b.firm_id) else public.prod_log_apns(pr.o_apn, b.firm_id) end apns,
      case when f.kind = 'generic' then f.name end fname, case when v.id is not null then 'made' when cardinality(coalesce(pr.rms, '{}')) > 0 then 'bom' end ing_src,
      case when v.id is not null then v.rms || public.prod_log_rm_ids(c.extras, 'rm_id') else coalesce(pr.rms, '{}') end rms, pr.codes bom_codes, coalesce(gb.party_name, pr.party, pr.o_party) party,
      coalesce(cardinality(b.import_flags) > 0 and not b.review_done, false) flagged, b.created_at sort_at
    from b join pr on pr.firm_id = b.firm_id and pr.fk = b.fk and pr.bk = b.bk left join public.prod_mothers mo on mo.plan_id = b.bulk_plan_id left join public.prod_children c on c.hub_batch_id = b.id left join public.prod_generic_brands gb on gb.id = c.brand_id
      left join pl on pl.hub_batch_id = b.id left join public.prod_plans mp on mp.id = b.bulk_plan_id left join public.prod_formulas f on f.id = coalesce(mp.formula_id, pl.formula_id) left join vers v on v.id = coalesce(mp.version_id, pl.version_id)
    union all
    select p.id, case when mo.plan_id is not null then 'bulk' else 'production' end, coalesce(mo.firm_id, f.firm_id), mo.kind, coalesce(mo.batch_no, p.batch_no, ''), f.name, public.prod_product_key(f.name), coalesce(mo.mfg, date_trunc('month', p.plan_date)::date), null, case p.status when 'done' then 'made' else 'planned' end,
      null, coalesce(p.actual_kg, p.batch_kg), 'kg', null, p.id, case when f.approval_key is not null then array[f.approval_key] else '{}' end, case when f.kind = 'generic' then f.name end, 'made', v.rms, null, f.party_name, false, p.created_at
    from public.prod_plans p join public.prod_formulas f on f.id = p.formula_id join vers v on v.id = p.version_id left join public.prod_mothers mo on mo.plan_id = p.id where p.status <> 'cancelled' and p.hub_batch_id is null)
  select r.id, r.src, r.firm_id, r.kind, r.batch_no, r.product, r.pkey, r.mfg, r.exp, r.stage, r.pieces, r.kg, r.unit, r.bulk_no, r.plan_id, r.apns,
    coalesce(r.fname, (select string_agg(distinct coalesce(gen.name, app.name), ' / ') from unnest(r.apns) u(a) left join gen on gen.k = u.a left join app on app.k = u.a)), r.ing_src, r.rms, r.bom_codes, r.party, r.flagged, r.sort_at
  from allrows r $$;

-- internal: the search itself. p = {q, in: all|product|batch|generic|approval, ing, rm, firm, from, to, stage, src: made, party, view: batches|products}
create or replace function public.prod_log_core(p jsonb, p_limit int, p_offset int) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare ow boolean := public.hub_is_owner(); bv boolean := public.hub_can_batch_view(); q text := lower(btrim(coalesce(p->>'q', ''))); qk text; qa text; w text := coalesce(nullif(p->>'in', ''), 'all'); ing text := lower(btrim(coalesce(p->>'ing', ''))); rm text := nullif(btrim(coalesce(p->>'rm', '')), '');
  ids text[]; names jsonb; d1 date; d2 date; v_party text := lower(btrim(coalesce(p->>'party', ''))); has_ing boolean; res jsonb; prodv boolean := coalesce(p->>'view', '') = 'products';
begin
  if not public.prod_log_ok() then raise exception 'You cannot see the batch log'; end if;
  if length(q) > 100 or length(ing) > 100 or length(v_party) > 100 then raise exception 'That search is too long'; end if;
  if w not in ('all','product','batch','generic','approval') then raise exception 'Unknown search'; end if;
  if v_party <> '' and not ow then raise exception 'Only an owner can search by party'; end if;
  begin d1 := nullif(p->>'from', '')::date; d2 := nullif(p->>'to', '')::date; exception when others then raise exception 'Check the dates'; end;
  if d1 > d2 then raise exception 'The first month is after the last month'; end if;
  qk := public.prod_product_key(q); qa := public.prod_apn_key(q); has_ing := ing <> '' or rm is not null;
  if has_ing then
    if rm is null and length(regexp_replace(ing, '[^a-z0-9]', '', 'g')) < 3 then raise exception 'Type at least 3 letters of the ingredient'; end if;
    -- by name or INCI name; raw materials marked as the same count as one
    select array_agg(x.id), jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name) order by x.name) into ids, names from (
      select distinct c.id, c.name from public.bom_raw_materials r left join public.prod_rm_same s on s.rm_id = r.id join public.bom_raw_materials c on c.id = coalesce(s.canonical_id, r.id)
      where case when rm is not null then r.id = rm else strpos(lower(r.name), ing) > 0 or strpos(lower(coalesce(r.inci, '')), ing) > 0 end) x;
    ids := coalesce(ids, '{}');
  end if;
  with s as materialized (
    select l.* from public.prod_log_base() l
    where (coalesce(p->>'firm', '') = '' or l.firm_id = p->>'firm') and (d1 is null or l.mfg >= date_trunc('month', d1)) and (d2 is null or l.mfg <= d2)
      and (coalesce(p->>'stage', '') = '' or l.stage = p->>'stage') and (v_party = '' or strpos(lower(coalesce(l.party, '')), v_party) > 0)
      and (q = '' or (w in ('all','product') and (strpos(lower(l.product), q) > 0 or (length(qk) >= 3 and strpos(public.prod_product_key(l.product), qk) > 0)))
        or (w in ('all','batch') and qk <> '' and (strpos(public.prod_product_key(l.batch_no), qk) > 0 or strpos(public.prod_product_key(coalesce(l.bulk_no, '')), qk) > 0))
        or (w in ('all','generic') and strpos(lower(coalesce(l.generic, '')), q) > 0)
        or (w in ('all','approval') and (qa = any(l.apns) or (qa ~ '^\d+$' and w = 'approval' and exists (select 1 from unnest(l.apns) k where regexp_replace(k, '\D', '', 'g') = qa)))))),
  h as materialized (select * from s where not has_ing or (s.rms && ids and (coalesce(p->>'src', '') <> 'made' or s.ing_src = 'made'))),
  pg as (select * from h order by mfg desc nulls last, sort_at desc, batch_no desc limit case when prodv then 0 else p_limit end offset p_offset),
  pp as (select firm_id, pkey, mode() within group (order by product) product, count(*) filter (where src <> 'bulk') n, min(mfg) first, max(mfg) last, (array_agg(batch_no order by mfg desc nulls last, sort_at desc))[1] last_no,
      (select array_agg(distinct a) from h h2, unnest(h2.apns) a where h2.firm_id is not distinct from h.firm_id and h2.pkey = h.pkey) apns, max(generic) generic, max(party) party, bool_or(ing_src = 'made') made, bool_or(ing_src = 'bom') bom
    from h where prodv group by firm_id, pkey order by max(mfg) desc nulls last, 3 limit p_limit offset p_offset)
  select jsonb_build_object('total', (select count(*) from h), 'products_total', (select count(distinct (firm_id, pkey)) from h), 'names_only', has_ing and not ow,
    'scope', (select count(*) from s), 'unknown', case when has_ing then (select count(*) from s where ing_src is null) end, 'made_count', case when has_ing then (select count(*) from h where ing_src = 'made') end, 'ingredients', names,
    'rows', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'src', src, 'firm', firm_id, 'batch_no', batch_no, 'product', product, 'mfg', mfg, 'ing_src', case when has_ing then ing_src end)
        || case when has_ing and not ow then '{}'::jsonb else jsonb_build_object('kind', kind, 'exp', exp, 'stage', stage, 'bulk_no', bulk_no, 'generic', generic, 'approval', (select string_agg(public.prod_log_apn_text(k), ', ') from unnest(apns) k), 'flagged', flagged,
            'pieces', case when bv then pieces end, 'kg', case when bv then kg end, 'unit', case when bv then unit end, 'party', case when ow then party end) end
        order by mfg desc nulls last, sort_at desc, batch_no desc) from pg), '[]'::jsonb),
    'products', case when prodv then coalesce((select jsonb_agg(jsonb_build_object('firm', firm_id, 'product', product, 'batches', n, 'first', first, 'last', last, 'last_no', last_no, 'ing_src', case when has_ing then case when made then 'made' when bom then 'bom' end end)
        || case when has_ing and not ow then '{}'::jsonb else jsonb_build_object('generic', generic, 'approval', (select string_agg(public.prod_log_apn_text(k), ', ') from unnest(apns) k), 'party', case when ow then party end) end order by last desc nulls last, product) from pp), '[]'::jsonb) end) into res;
  return res;
end $$;

create or replace function public.prod_log_search(p jsonb, p_offset int default 0) returns jsonb language plpgsql stable security definer set search_path = public as $$
begin return public.prod_log_core(coalesce(p, '{}'::jsonb), 100, greatest(coalesce(p_offset, 0), 0)); end $$;
-- the whole result, for Excel: owners only, and noted in the audit
create or replace function public.prod_log_export(p jsonb) returns jsonb language plpgsql security definer set search_path = public as $$
declare r jsonb;
begin
  if not public.hub_is_owner() then raise exception 'Only an owner can download the log'; end if;
  r := public.prod_log_core(coalesce(p, '{}'::jsonb), 20000, 0);
  perform public.prod_log('log_export', null, null, (r->>'total') || ' batches · ' || left((select coalesce(string_agg(key || ': ' || value, ', '), 'everything') from jsonb_each_text(coalesce(p, '{}'::jsonb)) where value <> ''), 300));
  return r;
end $$;

-- one batch: what it is, its family, its QC. Ingredients with quantities: owners only.
create or replace function public.prod_log_open(p_id uuid, p_src text) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare l record; h record; pl public.prod_plans; ow boolean := public.hub_is_owner(); bv boolean := public.hub_can_batch_view(); v record; ex jsonb; mo record;
begin
  if not public.prod_log_ok() then raise exception 'You cannot see the batch log'; end if;
  select * into l from public.prod_log_base() b where b.id = p_id and (b.src = 'batch') = (p_src = 'batch'); if l.id is null then raise exception 'Batch not found'; end if;
  if l.src = 'batch' then select * into h from public.hub_batches where id = p_id; end if;
  select * into pl from public.prod_plans where id = l.plan_id; select * into v from public.prod_formula_versions where id = pl.version_id; select extras into ex from public.prod_children where hub_batch_id = p_id and l.src = 'batch';
  select * into mo from public.prod_mothers where plan_id = l.plan_id;
  return jsonb_build_object('id', l.id, 'src', l.src, 'firm', l.firm_id, 'kind', l.kind, 'batch_no', l.batch_no, 'product', l.product, 'mfg', l.mfg, 'exp', l.exp, 'stage', l.stage, 'bulk_no', l.bulk_no, 'generic', l.generic,
    'approval', (select string_agg(public.prod_log_apn_text(k), ', ') from unnest(l.apns) k), 'flagged', l.flagged, 'owner', ow, 'ing_src', l.ing_src, 'party', case when ow then l.party end,
    'pieces', case when bv then l.pieces end, 'kg', case when bv then l.kg end, 'unit', case when bv then l.unit end,
    'plan', case when pl.id is not null then jsonb_build_object('date', pl.plan_date, 'floor', pl.floor, 'status', pl.status, 'finished_at', pl.finished_at, 'version', v.version, 'is_bulk', mo.plan_id is not null) end,
    'family', case when mo.plan_id is not null then (select jsonb_agg(jsonb_build_object('batch_no', x.batch_no, 'product', x.product_name, 'status', x.status, 'me', x.id = p_id) order by x.batch_no) from public.hub_batches x where x.bulk_plan_id = mo.plan_id and x.deleted_at is null)
      when l.src = 'batch' and coalesce(h.group_no, '') <> '' then (select case when count(*) > 1 then jsonb_agg(jsonb_build_object('batch_no', x.batch_no, 'product', x.product_name, 'status', x.status, 'me', x.id = p_id) order by x.batch_no) end from public.hub_batches x where x.deleted_at is null and x.firm_id = h.firm_id and x.kind = h.kind and x.group_no = h.group_no and x.series_year = h.series_year) end,
    'qc', case when l.src = 'batch' then (select public.prod_qc_json(x) from public.hub_qc_releases x where x.batch_id = p_id and x.stage = 'fp' and x.deleted_at is null order by x.created_at desc limit 1) end,
    'bulk_qc', case when mo.qc_id is not null then (select public.prod_qc_json(x) from public.hub_qc_releases x where x.id = mo.qc_id and x.deleted_at is null) end,
    'ingredients', case when not ow then null
      when l.ing_src = 'made' then (select jsonb_agg(jsonb_build_object('name', e->>'ingredient', 'rm_id', e->>'rm_id', 'per100', (e->>'qty')::numeric, 'last', k = 2) order by k, (e->>'sr')::int) from (select 1 k, e from jsonb_array_elements(v.lines) e union all select 2, e from jsonb_array_elements(coalesce(ex, '[]'::jsonb)) e) q)
      when l.ing_src = 'bom' then (select jsonb_agg(jsonb_build_object('name', r.name, 'rm_id', r.id) order by r.name) from public.bom_raw_materials r where r.id = any(l.rms)) end,
    'bom', case when ow and l.bom_codes is not null then (select jsonb_agg(f.name order by f.name) from public.bom_formulas f where f.code = any(l.bom_codes)) end);
end $$;

-- ── linking the products of old batches ──────────────────────────────────
create or replace function public.prod_log_links_list() returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.prod_planner() then raise exception 'Only owners and planners can link products'; end if;
  return (with l as materialized (select * from public.prod_log_base() where src = 'batch')
    select jsonb_build_object(
      'products', coalesce((select jsonb_agg(x order by (x->>'n')::int desc, x->>'product') from (
        select jsonb_build_object('firm', l.firm_id, 'key', l.pkey, 'product', mode() within group (order by l.product), 'n', count(*), 'last', max(l.mfg), 'ing', bool_or(l.ing_src is not null), 'apn', bool_or(cardinality(l.apns) > 0), 'approval', max((select string_agg(public.prod_log_apn_text(a), ', ') from unnest(l.apns) a)),
          'bom', (select string_agg(f.name, ' · ' order by f.name) from public.bom_formulas f where f.code = any(max(l.bom_codes))),
          'by', max(k.decided_by_name), 'at', max(k.decided_at), 'linked', bool_or(k.product_key is not null), 'not_found', coalesce(bool_or(k.not_found), false)) x
        from l left join public.prod_log_links k on k.firm_id = l.firm_id and k.product_key = l.pkey where l.pkey <> '' group by l.firm_id, l.pkey) q), '[]'::jsonb),
      'bom', coalesce((select jsonb_agg(jsonb_build_object('code', f.code, 'name', f.name, 'vp', public.prod_log_apns(c.cats->>'apn', 'VP') <> '{}', 'vh', public.prod_log_apns(c.cats->>'apn', 'VH') <> '{}') order by f.name) from public.bom_formulas f left join public.bom_formula_costs c on c.code = f.code), '[]'::jsonb),
      'approvals', coalesce((select jsonb_agg(jsonb_build_object('no', a.approval_no, 'name', a.cosmetic_name, 'firm', public.prod_apn_firm(a.approval_no)) order by a.approval_no) from public.bom_approvals a), '[]'::jsonb)));
end $$;

create or replace function public.prod_log_link_set(p_firm text, p_key text, p_bom text, p_approval text, p_none boolean default false) returns void language plpgsql security definer set search_path = public as $$
declare nm text; who text; bm text := nullif(btrim(coalesce(p_bom, '')), ''); ap text := nullif(btrim(coalesce(p_approval, '')), ''); bn text; ba text; old record;
begin
  if not public.prod_planner() then raise exception 'Only owners and planners can link products'; end if;
  select max(product_name) into nm from public.hub_batches where deleted_at is null and firm_id = p_firm and public.prod_product_key(public.prod_base_product(product_name)) = p_key and p_key <> ''; if nm is null then raise exception 'That product is not in Batch Detail'; end if;
  if coalesce(p_none, false) then bm := null; ap := null; elsif bm is null and ap is null then raise exception 'Choose a BOM product or an approval number'; end if;
  if bm is not null then
    select f.name, concat_ws(',', c.cats->>'apn', (select string_agg(a.approval_no, ',') from public.bom_approvals a where a.formula_code = f.code)) into bn, ba from public.bom_formulas f left join public.bom_formula_costs c on c.code = f.code where f.code = bm; if bn is null then raise exception 'BOM product not found'; end if;
    if public.prod_log_apns(ba, p_firm) = '{}' and public.prod_log_apns(ba, case p_firm when 'VP' then 'VH' else 'VP' end) <> '{}' then raise exception '% belongs to the other company (%)', bn, ba; end if;
  end if;
  if ap is not null then
    if public.prod_apn_firm(ap) is distinct from p_firm then raise exception 'Approval number % is not a % number', ap, p_firm; end if;
    if cardinality(public.prod_log_apns(ap, p_firm)) <> 1 then raise exception 'Give one approval number'; end if;
    ap := public.prod_log_apn_text(public.prod_apn_key(ap));
  end if;
  select full_name into who from public.hub_profiles where id = auth.uid(); select * into old from public.prod_log_links where firm_id = p_firm and product_key = p_key;
  insert into public.prod_log_links (firm_id, product_key, product_name, bom_code, approval_no, not_found, decided_by, decided_by_name) values (p_firm, p_key, public.prod_base_product(nm), bm, ap, bm is null and ap is null, auth.uid(), who)
    on conflict (firm_id, product_key) do update set bom_code = excluded.bom_code, approval_no = excluded.approval_no, not_found = excluded.not_found, decided_by = excluded.decided_by, decided_by_name = excluded.decided_by_name, decided_at = now();
  perform public.prod_log('log_link', null, null, p_firm || ' ' || public.prod_base_product(nm) || ' -> ' || coalesce(nullif(concat_ws(' · ', bn, ap), ''), 'not in the BOM') || case when old.product_key is not null then ' (was ' || coalesce(nullif(concat_ws(' · ', old.bom_code, old.approval_no), ''), 'not in the BOM') || ')' else '' end);
end $$;
create or replace function public.prod_log_link_clear(p_firm text, p_key text) returns void language plpgsql security definer set search_path = public as $$
declare o record;
begin
  if not public.prod_planner() then raise exception 'Only owners and planners can link products'; end if;
  delete from public.prod_log_links where firm_id = p_firm and product_key = p_key returning * into o; if o.product_key is null then raise exception 'That product has no link made by a person'; end if;
  perform public.prod_log('log_unlink', null, null, p_firm || ' ' || o.product_name || ' (was ' || coalesce(nullif(concat_ws(' · ', o.bom_code, o.approval_no), ''), 'not in the BOM') || ')');
end $$;

do $$ declare r record; begin
  for r in select p.oid::regprocedure f, p.proname n from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('prod_log_ok','prod_log_apns','prod_log_apn_text','prod_log_rm_ids','prod_log_base','prod_log_core','prod_log_search','prod_log_export','prod_log_open','prod_log_links_list','prod_log_link_set','prod_log_link_clear') loop
    execute format('revoke execute on function %s from public, anon, authenticated', r.f);
    if r.n in ('prod_log_search','prod_log_export','prod_log_open','prod_log_links_list','prod_log_link_set','prod_log_link_clear') then execute format('grant execute on function %s to authenticated', r.f); end if;
  end loop; end $$;
