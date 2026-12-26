-- Velite Hub: Production v20 — mother and child batches (step 2).
-- * A batch of a generic formula is a MOTHER: the bulk, with its own number (V-050). The brands filled from it are its CHILDREN: V-050A, V-050B, V-050C.
--   The mother is a normal production batch (prod_plans) plus one row in prod_mothers. Each child is a normal Batch Detail batch (hub_batches) plus one row in prod_children.
-- * VP and VH never mix: the company comes from the formula, and only the brands confirmed under that formula can be children.
-- * VP: the brands must have the same colour, fragrance and strength (the planner confirms it) and nothing can be added to one brand only.
--   VH: a brand may get its own ingredients at the last step (fragrance or any other). An owner sets them per 100 kg on the brand; planners never see the quantities.
-- * QC: finishing the mother puts the bulk in QC Release once; filling a child makes it "made", so it gets its own finished-pack release as every other batch.
-- * Yield: bulk made = filled + samples + loss + balance. A balance needs a reason when the bulk is closed.
-- * A child has the mother's manufacturing month, and its expiry never goes beyond the approved shelf life set on the formula.
-- * Machine capacity, holding time and untested bulk are shown as warnings on screen; nothing here refuses because of them.
-- * Other batches do not change: every rule below looks first whether the batch is a mother or a child.

alter table public.prod_formulas add column if not exists shelf_months int check (shelf_months between 3 and 72), add column if not exists hold_days int check (hold_days between 1 and 365);
alter table public.prod_generic_brands add column if not exists extras jsonb not null default '[]'::jsonb;   -- [{sr, ingredient, rm_id, rm_name, qty}] kg per 100 kg of finished product
alter table public.hub_batches add column if not exists bulk_plan_id uuid references public.prod_plans(id);     -- set on a child: the bulk it is filled from

create table if not exists public.prod_mothers (
  plan_id uuid primary key references public.prod_plans(id),
  firm_id text not null check (firm_id in ('VP','VH')),
  kind text not null check (kind in ('other','tube')),
  batch_no text not null, series_year int not null, mfg date not null,
  qc_id uuid references public.hub_qc_releases(id) on delete set null,
  samples_kg numeric not null default 0 check (samples_kg >= 0), loss_kg numeric not null default 0 check (loss_kg >= 0), balance_note text,
  closed_at timestamptz, closed_by_name text,
  created_at timestamptz not null default now());
create table if not exists public.prod_children (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references public.prod_mothers(plan_id),
  hub_batch_id uuid not null unique references public.hub_batches(id),
  brand_id uuid not null references public.prod_generic_brands(id),
  letter text not null,
  kg numeric not null check (kg > 0),                      -- finished product planned for this brand
  extras jsonb not null default '[]'::jsonb,               -- the brand's last-step ingredients as they were when it was planned
  status text not null default 'planned' check (status in ('planned','filled','cancelled')),
  bulk_kg numeric, pieces int, fill_note text, filled_at timestamptz, filled_by_name text, cancel_reason text,
  created_by_name text, created_at timestamptz not null default now(),
  unique (plan_id, letter));
create table if not exists public.prod_child_checks (
  child_id uuid not null references public.prod_children(id), sr int not null,
  dispensed_at timestamptz, dispensed_by_name text, dispensed_kg numeric, lot text, added_at timestamptz, added_by_name text,
  primary key (child_id, sr));
create index if not exists prod_children_plan on public.prod_children (plan_id);
create index if not exists prod_children_brand on public.prod_children (brand_id);
create index if not exists hub_batches_bulk on public.hub_batches (bulk_plan_id) where bulk_plan_id is not null;
create index if not exists prod_mothers_qc on public.prod_mothers (qc_id);
do $$ declare t text; begin foreach t in array array['prod_mothers','prod_children','prod_child_checks'] loop
  execute format('alter table public.%I enable row level security', t); execute format('revoke all on public.%I from anon, authenticated', t);
  execute format('drop trigger if exists %I on public.%I', t || '_keep', t); execute format('create trigger %I before delete on public.%I for each row execute function public.prod_no_delete()', t || '_keep', t);
end loop; end $$;

-- ── small helpers ────────────────────────────────────────────────────────
create or replace function public.prod_batch_root(b text) returns text language sql immutable as $$ select regexp_replace(btrim(coalesce(b, '')), '([0-9])[A-Za-z]$', '\1') $$;
create or replace function public.prod_batch_serial(b text) returns int language sql immutable as $$ select substring(public.prod_batch_root(b) from '([0-9]{1,8})$')::int $$;
-- "best before N months from the month of manufacture": made 10/26, 24 months -> 09/28
create or replace function public.prod_exp(m date, n int) returns date language sql immutable as $$ select (date_trunc('month', m) + make_interval(months => n - 1))::date $$;
create or replace function public.prod_extra_kg(kg numeric, extras jsonb) returns numeric language sql immutable as $$ select coalesce((select sum(round((e->>'qty')::numeric * kg / 100, 4)) from jsonb_array_elements(extras) e), 0) $$;
create or replace function public.prod_child_mode(p_on boolean) returns void language sql as $$ select set_config('hub.prod_child', case when p_on then 'on' else 'off' end, true) $$;
create or replace function public.prod_in_child_mode() returns boolean language sql stable as $$ select coalesce(current_setting('hub.prod_child', true), '') = 'on' $$;
-- the store still sees a finished bulk while a brand is waiting for its last-step ingredients
create or replace function public.prod_store_ok(p public.prod_plans) returns boolean language sql stable security definer set search_path = public as $$
  select public.prod_store() and p.status <> 'cancelled' and (public.hub_is_owner() or (p.store_visible and p.plan_date <= public.prod_today() and (p.status <> 'done'
    or exists (select 1 from public.prod_children c where c.plan_id = p.id and c.status = 'planned' and jsonb_array_length(c.extras) > 0)))) $$;

-- the next number, by the same rule as Batch Detail (src/lib/batchCalc.js suggestBatchNo); mothers count too
create or replace function public.prod_mother_next(p_firm text, p_kind text, p_name text, p_mfg date) returns text language plpgsql stable security definer set search_path = public as $$
declare n int; pre text := upper(left(regexp_replace(coalesce(p_name, ''), '[^A-Za-z0-9]', '', 'g'), 2));
begin
  with x as (
    select mfg, series_year y, public.prod_batch_serial(coalesce(nullif(group_no, ''), batch_no)) s from public.hub_batches where deleted_at is null and firm_id = p_firm and kind = p_kind
    union all select mfg, series_year, public.prod_batch_serial(batch_no) from public.prod_mothers where firm_id = p_firm and kind = p_kind)
  select max(s) into n from x where s is not null and s < 100000 and (case when p_firm = 'VP' then y = extract(year from p_mfg)
    else date_trunc('month', mfg) in (select distinct date_trunc('month', mfg) from x where mfg is not null and s is not null and s < 100000 order by 1 desc limit 2) end);
  if p_firm = 'VP' then return case when p_kind = 'other' then 'V-' else '' end || lpad((coalesce(n, 0) + 1)::text, greatest(3, length((coalesce(n, 0) + 1)::text)), '0'); end if;
  if n is null then return ''; end if;
  n := n + 1; if p_kind = 'tube' then if n > 999 then n := 1; end if; return lpad(n::text, 3, '0'); end if;
  return case when length(pre) < 2 then '' else 'H' || pre || '-' || n end;
end $$;

-- ── what an owner sets on a generic formula and its brands ───────────────
create or replace function public.prod_generic_limits(p_formula uuid, p_shelf int, p_hold int) returns void language plpgsql security definer set search_path = public as $$
declare f record;
begin
  if not public.hub_is_owner() then raise exception 'Only an owner can change a formula'; end if;
  select * into f from public.prod_formulas where id = p_formula and kind = 'generic' for update; if f.id is null then raise exception 'Generic formula not found'; end if;
  if p_shelf is not null and (p_shelf < 3 or p_shelf > 72) then raise exception 'Shelf life must be 3 to 72 months'; end if;
  if p_hold is not null and (p_hold < 1 or p_hold > 365) then raise exception 'Holding time must be 1 to 365 days'; end if;
  if f.shelf_months is not distinct from p_shelf and f.hold_days is not distinct from p_hold then return; end if;
  update public.prod_formulas set shelf_months = p_shelf, hold_days = p_hold where id = f.id;
  perform public.prod_log('generic_limits', f.id, null, f.approval_no || ': shelf life ' || coalesce(p_shelf || ' months', 'not set') || ', bulk holding time ' || coalesce(p_hold || ' days', 'not set'));
end $$;

create or replace function public.prod_generic_brand_extras(p_brand uuid, p_lines jsonb) returns void language plpgsql security definer set search_path = public as $$
declare b record; f record; el jsonb; i int := 0; ing text; rid text; rname text; q numeric; norm jsonb := '[]'::jsonb; tot numeric := 0;
begin
  if not public.hub_is_owner() then raise exception 'Only an owner can set last-step ingredients'; end if;
  select * into b from public.prod_generic_brands where id = p_brand and status = 'confirmed' for update; if b.id is null then raise exception 'That brand is not linked'; end if;
  select * into f from public.prod_formulas where id = b.formula_id;
  if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) > 15 then raise exception 'At most 15 last-step ingredients'; end if;
  if f.firm_id <> 'VH' and jsonb_array_length(p_lines) > 0 then raise exception 'Velite Pharmaceuticals brands cannot differ from the bulk: nothing can be added to one brand only'; end if;
  for el in select * from jsonb_array_elements(p_lines) loop
    i := i + 1; ing := btrim(coalesce(el->>'ingredient', '')); rid := btrim(coalesce(el->>'rm_id', ''));
    begin q := round((el->>'qty')::numeric, 4); exception when others then q := null; end;
    if ing = '' or length(ing) > 120 then raise exception 'Ingredient % has no name, or it is too long', i; end if;
    if q is null or q = 'NaN' or q <= 0 then raise exception 'Ingredient % (%) needs a quantity above zero', i, ing; end if;
    rid := coalesce((select canonical_id from public.prod_rm_same where rm_id = rid), rid);
    select name into rname from public.bom_raw_materials where id = rid; if rname is null then raise exception 'Ingredient % (%) is not linked to a raw material of the BOM app', i, ing; end if;
    norm := norm || jsonb_build_array(jsonb_build_object('sr', i, 'ingredient', ing, 'rm_id', rid, 'rm_name', rname, 'qty', q)); tot := tot + q;
  end loop;
  if tot > 50 then raise exception 'Last-step ingredients add up to % kg per 100 kg: check the quantities', tot; end if;
  update public.prod_generic_brands set extras = norm where id = b.id;
  perform public.prod_log('generic_brand_extras', f.id, null, f.approval_no || ': ' || b.brand_name || coalesce(' ' || b.pack_size, '') || ' · ' || case when i = 0 then 'no last-step ingredients' else i || ' last-step ingredient(s), ' || tot || ' kg per 100 kg' end);
end $$;

-- limits, and the last-step ingredients of each brand: the quantities go to owners only
create or replace function public.prod_generic_more(p_formula uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare f record;
begin
  if not public.prod_planner() then raise exception 'Not allowed to plan production'; end if;
  select * into f from public.prod_formulas where id = p_formula and kind = 'generic'; if f.id is null then raise exception 'Generic formula not found'; end if;
  return jsonb_build_object('shelf_months', f.shelf_months, 'hold_days', f.hold_days,
    'extras', coalesce((select jsonb_object_agg(b.id, case when public.hub_is_owner() then b.extras else (select jsonb_agg(jsonb_build_object('ingredient', e->>'ingredient')) from jsonb_array_elements(b.extras) e) end)
      from public.prod_generic_brands b where b.formula_id = f.id and b.status = 'confirmed' and jsonb_array_length(b.extras) > 0), '{}'::jsonb));
end $$;

-- ── planning a mother ────────────────────────────────────────────────────
create or replace function public.prod_mother_prep(p_formula uuid, p_date date) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare f record;
begin
  if not public.prod_planner() then raise exception 'Not allowed to plan production'; end if;
  select * into f from public.prod_formulas where id = p_formula and kind = 'generic'; if f.id is null then raise exception 'Generic formula not found'; end if;
  return jsonb_build_object('id', f.id, 'name', f.name, 'approval_no', f.approval_no, 'firm_id', f.firm_id, 'density', f.density, 'shelf_months', f.shelf_months, 'hold_days', f.hold_days,
    'next', jsonb_build_object('other', public.prod_mother_next(f.firm_id, 'other', f.name, p_date), 'tube', public.prod_mother_next(f.firm_id, 'tube', f.name, p_date)),
    'brands', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'brand', b.brand_name, 'pack', b.pack_size, 'party', b.party_name, 'extras', jsonb_array_length(b.extras)) order by b.brand_name, b.pack_size) from public.prod_generic_brands b where b.formula_id = f.id and b.status = 'confirmed'), '[]'::jsonb));
end $$;

-- internal: put brands under a mother. p_children = [{brand_id, kg, pieces}]
create or replace function public.prod_children_insert(p_plan uuid, p_children jsonb) returns int language plpgsql security definer set search_path = public as $$
declare m record; f record; el jsonb; b record; v_kg numeric; v_pcs int; l text; who text; nm text; old record; sh int; hid uuid; i int := 0; pk text;
begin
  select * into m from public.prod_mothers where plan_id = p_plan; select f0.* into f from public.prod_plans p join public.prod_formulas f0 on f0.id = p.formula_id where p.id = p_plan;
  if jsonb_typeof(p_children) is distinct from 'array' or jsonb_array_length(p_children) < 1 or jsonb_array_length(p_children) > 20 then raise exception 'Choose 1 to 20 brands'; end if;
  select full_name into who from public.hub_profiles where id = auth.uid();
  perform public.prod_child_mode(true);
  for el in select * from jsonb_array_elements(p_children) loop
    i := i + 1;
    select * into b from public.prod_generic_brands where id = (el->>'brand_id')::uuid and formula_id = f.id and status = 'confirmed';
    if b.id is null then raise exception 'Brand % is not confirmed under %', i, f.approval_no; end if;
    begin v_kg := round((el->>'kg')::numeric, 3); v_pcs := nullif(el->>'pieces', '')::int; exception when others then raise exception 'Check the kg and pieces of %', b.brand_name; end;
    if v_kg is null or v_kg = 'NaN' or v_kg <= 0 or v_kg > 100000 then raise exception 'Give the kg of %', b.brand_name; end if;
    if v_pcs is not null and v_pcs <= 0 then raise exception 'Check the pieces of %', b.brand_name; end if;
    -- a letter is never used twice, also not after a brand was cancelled
    select x into l from unnest(string_to_array('A,B,C,D,E,F,G,H,I,J,K,L,M,N,O,P,Q,R,S,T,U,V,W,X,Y,Z', ',')) with ordinality t(x, o) where not exists (select 1 from public.prod_children c where c.plan_id = p_plan and c.letter = x) order by o limit 1;
    if l is null then raise exception 'This bulk already has 26 brands'; end if;
    pk := b.pack_key;
    -- the name and shelf life as on the last batch of this brand and pack
    select h.product_name, coalesce(h.shelf_months, (extract(year from age(h.exp, h.mfg)) * 12 + extract(month from age(h.exp, h.mfg)))::int + 1) months into old from public.hub_batches h
      where h.deleted_at is null and h.firm_id = m.firm_id and public.prod_product_key(public.prod_base_product(h.product_name)) = b.brand_key
        and (public.prod_product_key(h.product_name) = public.prod_product_key(b.brand_name || pk) or public.prod_pack_key(h.pack_size) = pk) order by h.mfg desc nulls last limit 1;
    nm := coalesce(old.product_name, b.brand_name || coalesce(' ' || b.pack_size, ''));
    sh := least(case when old.months between 3 and 72 then old.months else coalesce(f.shelf_months, 24) end, coalesce(f.shelf_months, 72));
    insert into public.hub_batches (firm_id, kind, product_name, pack_size, mfg, exp, shelf_months, batch_no, group_no, child_letter, series_year, status, batch_size, batch_size_unit, pieces, bulk_plan_id)
      values (m.firm_id, m.kind, nm, case when pk ~ '^[0-9.]+(ML|G)$' then regexp_replace(pk, '(ML|G)$', '') || ' ' || lower(substring(pk from '(ML|G)$')) else b.pack_size end,
        m.mfg, public.prod_exp(m.mfg, sh), sh, m.batch_no || l, m.batch_no, l, m.series_year, 'planned', v_kg, 'kg', v_pcs, p_plan) returning id into hid;
    insert into public.prod_children (plan_id, hub_batch_id, brand_id, letter, kg, pieces, extras, created_by_name) values (p_plan, hid, b.id, l, v_kg, v_pcs, b.extras, who);
    perform public.prod_log('child_add', f.id, p_plan, m.batch_no || l || ' ' || nm || ' ' || v_kg || ' kg' || coalesce(', ' || v_pcs || ' pcs', ''));
  end loop;
  perform public.prod_child_mode(false);
  return i;
end $$;

create or replace function public.prod_mother_save(p_date date, p_floor text, p_formula uuid, p_kg numeric, p_kind text, p_batch_no text, p_machine uuid, p_children jsonb, p_same boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare f record; no text := regexp_replace(coalesce(p_batch_no, ''), '\s+', '', 'g'); mf date; yr int; pid uuid;
begin
  if not public.prod_planner() then raise exception 'Not allowed to plan a batch'; end if;
  select * into f from public.prod_formulas where id = p_formula and kind = 'generic'; if f.id is null then raise exception 'Choose a generic formula'; end if;
  if p_kind is null or p_kind not in ('other','tube') then raise exception 'Choose tubes or other than tubes'; end if;
  if p_date is null then raise exception 'Choose the date'; end if;
  if p_kg is null or p_kg = 'NaN' or p_kg <= 0 or p_kg > 100000 then raise exception 'Give the kg of the bulk'; end if;
  if f.firm_id = 'VP' and jsonb_typeof(p_children) = 'array' and jsonb_array_length(p_children) > 1 and not coalesce(p_same, false) then raise exception 'Confirm that these brands have the same colour, fragrance and strength. Velite Pharmaceuticals brands that differ cannot share a bulk'; end if;
  mf := date_trunc('month', p_date)::date; yr := extract(year from p_date);
  perform pg_advisory_xact_lock(hashtext('prod_mother:' || f.firm_id || p_kind));
  if no = '' then no := public.prod_mother_next(f.firm_id, p_kind, f.name, p_date); end if;
  if no !~ '^[A-Za-z0-9/-]{1,20}$' or no !~ '[0-9]$' then raise exception 'The bulk number must end with a figure, for example V-050. The letters A, B, C are for the brands'; end if;
  if exists (select 1 from public.prod_mothers m where m.firm_id = f.firm_id and m.kind = p_kind and public.hub_norm_batch(m.batch_no) = public.hub_norm_batch(no) and (m.series_year = yr or (f.firm_id = 'VH' and abs(m.mfg - mf) < 300)))
    or exists (select 1 from public.hub_batches h where h.deleted_at is null and h.firm_id = f.firm_id and h.kind = p_kind and public.hub_norm_batch(public.prod_batch_root(h.batch_no)) = public.hub_norm_batch(no) and (h.series_year = yr or (f.firm_id = 'VH' and abs(h.mfg - mf) < 300)))
    then raise exception 'Batch number % is already used', no; end if;
  perform public.prod_child_mode(true);
  pid := public.prod_plan_add(p_date, p_floor, p_formula, p_kg, no, p_machine, null);
  insert into public.prod_mothers (plan_id, firm_id, kind, batch_no, series_year, mfg) values (pid, f.firm_id, p_kind, no, yr, mf);
  perform public.prod_children_insert(pid, p_children);
  return jsonb_build_object('plan_id', pid, 'batch_no', no);
end $$;

-- internal: the mother, when it is open for changes
create or replace function public.prod_mother_lock(p_plan uuid, p_who text) returns public.prod_plans language plpgsql security definer set search_path = public as $$
declare p public.prod_plans; m record;
begin
  select * into p from public.prod_plans where id = p_plan for update; select * into m from public.prod_mothers where plan_id = p_plan for update;
  if m.plan_id is null then raise exception 'This is not a bulk batch'; end if;
  if not (public.prod_planner() or (p_who = 'any' and public.prod_op_ok(p))) then raise exception 'This batch is not open for you'; end if;
  if p.status = 'cancelled' then raise exception 'This bulk is cancelled'; end if;
  if m.closed_at is not null then raise exception 'This bulk is closed. An owner can open it again'; end if;
  return p;
end $$;

create or replace function public.prod_child_add(p_plan uuid, p_children jsonb, p_same boolean default false) returns int language plpgsql security definer set search_path = public as $$
declare m record;
begin
  perform public.prod_mother_lock(p_plan, 'planner'); select * into m from public.prod_mothers where plan_id = p_plan;
  if m.firm_id = 'VP' and not coalesce(p_same, false) then raise exception 'Confirm that this brand has the same colour, fragrance and strength as the bulk. Velite Pharmaceuticals brands that differ cannot share a bulk'; end if;
  return public.prod_children_insert(p_plan, p_children);
end $$;

create or replace function public.prod_child_change(p_child uuid, p_kg numeric, p_pieces int) returns void language plpgsql security definer set search_path = public as $$
declare c record;
begin
  select * into c from public.prod_children where id = p_child; if c.id is null then raise exception 'Brand not found'; end if;
  perform public.prod_mother_lock(c.plan_id, 'planner'); select * into c from public.prod_children where id = p_child for update;
  if c.status <> 'planned' then raise exception 'Only a brand that is not filled yet can be changed'; end if;
  if p_kg is null or p_kg = 'NaN' or p_kg <= 0 or p_kg > 100000 or (p_pieces is not null and p_pieces <= 0) then raise exception 'Check the kg and pieces'; end if;
  if exists (select 1 from public.prod_child_checks k where k.child_id = c.id and k.dispensed_at is not null) and p_kg <> c.kg then raise exception 'Its last-step ingredients are already dispensed for % kg. Take those ticks back first', c.kg; end if;
  update public.prod_children set kg = round(p_kg, 3), pieces = p_pieces where id = c.id;
  update public.hub_batches set batch_size = round(p_kg, 3), pieces = p_pieces where id = c.hub_batch_id;
  perform public.prod_log('child_change', null, c.plan_id, c.letter || ': ' || c.kg || ' -> ' || round(p_kg, 3) || ' kg, ' || coalesce(c.pieces::text, '-') || ' -> ' || coalesce(p_pieces::text, '-') || ' pcs');
end $$;

create or replace function public.prod_child_drop(p_child uuid, p_reason text) returns void language plpgsql security definer set search_path = public as $$  -- internal
begin
  perform public.prod_child_mode(true);
  update public.prod_children set status = 'cancelled', cancel_reason = left(p_reason, 300) where id = p_child and status = 'planned';
  if found then update public.hub_batches set deleted_at = now() where id = (select hub_batch_id from public.prod_children where id = p_child); end if;
  perform public.prod_child_mode(false);
end $$;
create or replace function public.prod_child_cancel(p_child uuid, p_reason text) returns void language plpgsql security definer set search_path = public as $$
declare c record;
begin
  if length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'Give a reason'; end if;
  select * into c from public.prod_children where id = p_child; if c.id is null then raise exception 'Brand not found'; end if;
  perform public.prod_mother_lock(c.plan_id, 'planner'); select * into c from public.prod_children where id = p_child for update;
  if c.status <> 'planned' then raise exception 'Only a brand that is not filled yet can be cancelled'; end if;
  if exists (select 1 from public.prod_child_checks k where k.child_id = c.id and k.added_at is not null) then raise exception 'Its last-step ingredients are already added to the bulk taken for it'; end if;
  perform public.prod_child_drop(c.id, btrim(p_reason));
  perform public.prod_log('child_cancel', null, c.plan_id, c.letter || ': ' || btrim(p_reason));
end $$;

-- ── last-step ingredients and filling ────────────────────────────────────
create or replace function public.prod_child_check(p_child uuid, p_sr int, p_kind text, p_done boolean, p_kg numeric default null, p_lot text default null, p_reason text default null) returns void
language plpgsql security definer set search_path = public as $$
declare c record; p public.prod_plans; m record; ing text; who text; k record; reason text := nullif(btrim(coalesce(p_reason, '')), ''); v_lot text := nullif(btrim(coalesce(p_lot, '')), '');
begin
  select * into c from public.prod_children where id = p_child for update; if c.id is null then raise exception 'Brand not found'; end if;
  select * into p from public.prod_plans where id = c.plan_id; select * into m from public.prod_mothers where plan_id = c.plan_id;
  if c.status <> 'planned' or p.status = 'cancelled' or m.closed_at is not null then raise exception 'This brand is already filled or cancelled'; end if;
  select e->>'ingredient' into ing from jsonb_array_elements(c.extras) e where (e->>'sr')::int = p_sr; if ing is null then raise exception 'Ingredient not found'; end if;
  if p_done is null then raise exception 'Unknown tick'; end if;
  if not p_done and reason is null then raise exception 'Give a reason to take a tick back'; end if;
  if p_kg is not null and (p_kg = 'NaN' or p_kg <= 0 or p_kg > 100000) then raise exception 'Check the weight'; end if;
  if length(v_lot) > 60 then raise exception 'The lot / batch note is too long'; end if;
  select full_name into who from public.hub_profiles where id = auth.uid();
  insert into public.prod_child_checks (child_id, sr) values (c.id, p_sr) on conflict do nothing; select * into k from public.prod_child_checks where child_id = c.id and sr = p_sr for update;
  if p_kind = 'dispensed' then
    if not public.prod_store_ok(p) then raise exception 'You cannot tick dispensing for this batch'; end if;
    if not p_done and k.added_at is not null then raise exception 'It is already added; take that tick back first'; end if;
    update public.prod_child_checks set dispensed_at = case when p_done then coalesce(dispensed_at, now()) end, dispensed_by_name = case when p_done then who end, dispensed_kg = case when p_done then p_kg end, lot = case when p_done then v_lot end where child_id = c.id and sr = p_sr;
  elsif p_kind = 'added' then
    if not public.prod_op_ok(p) then raise exception 'Only the person this batch is assigned to can tick this'; end if;
    if p_done and p.status <> 'done' then raise exception 'Finish the bulk first'; end if;
    if p_done and k.dispensed_at is null then raise exception 'The store has not dispensed this ingredient yet'; end if;
    update public.prod_child_checks set added_at = case when p_done then coalesce(added_at, now()) end, added_by_name = case when p_done then who end where child_id = c.id and sr = p_sr;
  else raise exception 'Unknown tick'; end if;
  perform public.prod_log('child_' || case when p_done then '' else 'un' end || p_kind, p.formula_id, p.id, m.batch_no || c.letter || ' ' || ing || coalesce(' · ' || p_kg || ' kg', '') || coalesce(' · lot ' || v_lot, '') || coalesce(' · ' || reason, ''));
end $$;

-- how much bulk was taken for a brand and how many pieces were filled. This makes the child "made", so it goes to QC Release. An owner can correct it until the bulk is closed.
create or replace function public.prod_child_fill(p_child uuid, p_bulk_kg numeric, p_pieces int, p_note text default null) returns void language plpgsql security definer set search_path = public as $$
declare c record; p public.prod_plans; m record; who text; missing int; fin numeric; note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  select * into c from public.prod_children where id = p_child; if c.id is null then raise exception 'Brand not found'; end if;
  p := public.prod_mother_lock(c.plan_id, 'any'); select * into c from public.prod_children where id = p_child for update; select * into m from public.prod_mothers where plan_id = c.plan_id;
  if p.status <> 'done' then raise exception 'Finish the bulk first'; end if;
  if c.status = 'cancelled' then raise exception 'This brand is cancelled'; end if;
  if c.status = 'filled' and (not public.hub_is_owner() or note is null) then raise exception 'This brand is already filled. An owner can correct it, with a reason'; end if;
  if p_bulk_kg is null or p_bulk_kg = 'NaN' or p_bulk_kg <= 0 or p_bulk_kg > 100000 then raise exception 'Give the kg of bulk taken'; end if;
  if p_pieces is null or p_pieces <= 0 then raise exception 'Give the pieces filled'; end if;
  select count(*) into missing from jsonb_array_elements(c.extras) e left join public.prod_child_checks k on k.child_id = c.id and k.sr = (e->>'sr')::int where k.added_at is null;
  if missing > 0 and note is null then raise exception '% last-step ingredient(s) of % are not ticked as added. Tick them, or write the reason', missing, m.batch_no || c.letter; end if;
  select full_name into who from public.hub_profiles where id = auth.uid();
  select round(p_bulk_kg + coalesce(sum(coalesce(k.dispensed_kg, round((e->>'qty')::numeric * c.kg / 100, 4))) filter (where k.added_at is not null), 0), 3) into fin from jsonb_array_elements(c.extras) e left join public.prod_child_checks k on k.child_id = c.id and k.sr = (e->>'sr')::int;
  perform public.prod_child_mode(true);
  update public.prod_children set status = 'filled', bulk_kg = round(p_bulk_kg, 3), pieces = p_pieces, fill_note = left(coalesce(note, fill_note), 300), filled_at = coalesce(filled_at, now()), filled_by_name = who where id = c.id;
  update public.hub_batches set status = 'made', batch_size = coalesce(fin, round(p_bulk_kg, 3)), batch_size_unit = 'kg', pieces = p_pieces, entered_on = case when c.status = 'planned' then public.prod_today() else entered_on end where id = c.hub_batch_id;
  perform public.prod_child_mode(false);
  perform public.prod_log('child_fill', p.formula_id, p.id, m.batch_no || c.letter || ': ' || round(p_bulk_kg, 3) || ' kg bulk, ' || p_pieces || ' pcs' || case when c.status = 'filled' then ' (corrected from ' || c.bulk_kg || ' kg, ' || c.pieces || ' pcs)' else '' end || coalesce(' · ' || note, ''));
end $$;

-- samples and loss, and closing the bulk. p_close null = only save the figures.
create or replace function public.prod_mother_close(p_plan uuid, p_samples numeric, p_loss numeric, p_note text, p_close boolean) returns jsonb language plpgsql security definer set search_path = public as $$
declare p public.prod_plans; m record; used numeric; bal numeric; note text := nullif(btrim(coalesce(p_note, '')), ''); who text; waiting text;
begin
  p := public.prod_mother_lock(p_plan, 'any'); select * into m from public.prod_mothers where plan_id = p_plan;
  if p.status <> 'done' then raise exception 'Finish the bulk first'; end if;
  if p_samples is null or p_loss is null or p_samples < 0 or p_loss < 0 or p_samples > 100000 or p_loss > 100000 then raise exception 'Give samples and loss in kg (0 if none)'; end if;
  select coalesce(sum(bulk_kg) filter (where status = 'filled'), 0), string_agg(m.batch_no || letter, ', ' order by letter) filter (where status = 'planned') into used, waiting from public.prod_children where plan_id = p_plan;
  bal := round(p.actual_kg - used - p_samples - p_loss, 3);
  if coalesce(p_close, false) then
    if waiting is not null then raise exception 'Not filled yet: %. Record the filling, or cancel the brand', waiting; end if;
    if bal <> 0 and note is null then raise exception 'The figures leave % kg. Write where it is, or why', bal; end if;
  end if;
  select full_name into who from public.hub_profiles where id = auth.uid();
  update public.prod_mothers set samples_kg = p_samples, loss_kg = p_loss, balance_note = left(note, 500), closed_at = case when coalesce(p_close, false) then now() end, closed_by_name = case when coalesce(p_close, false) then who end where plan_id = p_plan;
  perform public.prod_log(case when coalesce(p_close, false) then 'mother_close' else 'mother_yield' end, p.formula_id, p_plan, m.batch_no || ': made ' || p.actual_kg || ', filled ' || used || ', samples ' || p_samples || ', loss ' || p_loss || ', balance ' || bal || ' kg' || coalesce(' · ' || note, ''));
  return jsonb_build_object('balance', bal);
end $$;
create or replace function public.prod_mother_reopen(p_plan uuid, p_reason text) returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.hub_is_owner() then raise exception 'Only an owner can open a closed bulk again'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'Give a reason'; end if;
  update public.prod_mothers set closed_at = null, closed_by_name = null where plan_id = p_plan and closed_at is not null; if not found then raise exception 'This bulk is not closed'; end if;
  perform public.prod_log('mother_reopen', null, p_plan, btrim(p_reason));
end $$;

-- ── reading ──────────────────────────────────────────────────────────────
create or replace function public.prod_qc_json(q public.hub_qc_releases) returns jsonb language sql stable as $$
  select case when q.id is not null then jsonb_build_object('stage', q.stage, 'entry_date', q.entry_date, 'sampling_date', q.sampling_date, 'qc_release_date', q.qc_release_date, 'qc_remarks', q.qc_remarks, 'micro_release_date', q.micro_release_date, 'micro_remarks', q.micro_remarks, 'final_release_date', q.final_release_date, 'qc_report_no', q.qc_report_no) end $$;

create or replace function public.prod_mother_open(p_plan uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare p public.prod_plans; m record; f record; op boolean; st boolean; pl boolean := public.prod_planner(); ow boolean := public.hub_is_owner(); q public.hub_qc_releases;
begin
  select * into p from public.prod_plans where id = p_plan; select * into m from public.prod_mothers where plan_id = p_plan; if m.plan_id is null then raise exception 'This is not a bulk batch'; end if;
  op := public.prod_op_ok(p); st := public.prod_store_ok(p); if not (op or st or pl) then raise exception 'This batch is not open for you'; end if;
  select * into f from public.prod_formulas where id = p.formula_id; select * into q from public.hub_qc_releases where id = m.qc_id and deleted_at is null;
  return jsonb_build_object('plan_id', p.id, 'formula_id', f.id, 'batch_no', m.batch_no, 'name', f.name, 'approval_no', f.approval_no, 'firm_id', m.firm_id, 'kind', m.kind, 'density', f.density, 'shelf_months', f.shelf_months, 'hold_days', f.hold_days, 'mfg', m.mfg, 'series_year', m.series_year,
    'plan_date', p.plan_date, 'floor', p.floor, 'status', p.status, 'batch_kg', p.batch_kg, 'actual_kg', p.actual_kg, 'finished_at', p.finished_at, 'samples_kg', m.samples_kg, 'loss_kg', m.loss_kg, 'balance_note', m.balance_note, 'closed_at', m.closed_at, 'closed_by', m.closed_by_name,
    'machine', (select jsonb_build_object('name', name, 'capacity_kg', capacity_kg) from public.prod_machines where id = p.machine_id), 'qc', public.prod_qc_json(q),
    'owner', ow, 'can_plan', pl and p.status <> 'cancelled' and m.closed_at is null, 'can_fill', (op or pl) and p.status = 'done' and m.closed_at is null, 'can_add', op and p.status = 'done' and m.closed_at is null, 'can_dispense', st and m.closed_at is null,
    'children', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'hub_batch_id', c.hub_batch_id, 'brand_id', c.brand_id, 'batch_no', m.batch_no || c.letter, 'letter', c.letter, 'product', h.product_name, 'pack', b.pack_size, 'party', b.party_name, 'mfg', h.mfg, 'exp', h.exp, 'mrp', h.mrp,
        'kg', c.kg, 'pieces', c.pieces, 'status', c.status, 'bulk_kg', c.bulk_kg, 'note', c.fill_note, 'filled_at', c.filled_at, 'filled_by', c.filled_by_name, 'cancel_reason', c.cancel_reason,
        'bulk_need', case when op or st then round(c.kg - public.prod_extra_kg(c.kg, c.extras), 3) end,
        -- quantities: the store and the chemist of this batch, and owners. Planners see the names only.
        'extras', coalesce((select jsonb_agg(jsonb_build_object('sr', (e->>'sr')::int, 'ingredient', e->>'ingredient', 'rm_id', e->>'rm_id', 'kg', case when op or st then round((e->>'qty')::numeric * c.kg / 100, 4) end,
            'dispensed_at', k.dispensed_at, 'dispensed_by', k.dispensed_by_name, 'dispensed_kg', case when op or st then k.dispensed_kg end, 'lot', k.lot, 'added_at', k.added_at, 'added_by', k.added_by_name) order by (e->>'sr')::int)
          from jsonb_array_elements(c.extras) e left join public.prod_child_checks k on k.child_id = c.id and k.sr = (e->>'sr')::int), '[]'::jsonb),
        'qc', (select public.prod_qc_json(x) from public.hub_qc_releases x where x.batch_id = h.id and x.stage = 'fp' and x.deleted_at is null order by x.created_at desc limit 1)) order by c.letter)
      from public.prod_children c join public.hub_batches h on h.id = c.hub_batch_id join public.prod_generic_brands b on b.id = c.brand_id where c.plan_id = p.id), '[]'::jsonb));
end $$;

create or replace function public.prod_mother_list(p_all boolean default false) returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.prod_planner() then raise exception 'Not allowed to plan production'; end if;
  return coalesce((select jsonb_agg(x.j order by x.d desc, x.n desc) from (select p.plan_date d, m.batch_no n, jsonb_build_object('plan_id', p.id, 'batch_no', m.batch_no, 'firm_id', m.firm_id, 'kind', m.kind, 'mfg', m.mfg, 'series_year', m.series_year, 'name', f.name, 'approval_no', f.approval_no, 'plan_date', p.plan_date, 'status', p.status, 'batch_kg', p.batch_kg, 'actual_kg', p.actual_kg,
      'finished_at', p.finished_at, 'hold_days', f.hold_days, 'samples_kg', m.samples_kg, 'loss_kg', m.loss_kg, 'closed_at', m.closed_at, 'machine', (select jsonb_build_object('name', name, 'capacity_kg', capacity_kg) from public.prod_machines where id = p.machine_id),
      'qc', (select public.prod_qc_json(q) from public.hub_qc_releases q where q.id = m.qc_id and q.deleted_at is null),
      'children', coalesce((select jsonb_agg(jsonb_build_object('letter', c.letter, 'product', h.product_name, 'kg', c.kg, 'bulk_kg', c.bulk_kg, 'status', c.status) order by c.letter) from public.prod_children c join public.hub_batches h on h.id = c.hub_batch_id where c.plan_id = p.id and c.status <> 'cancelled'), '[]'::jsonb)) j
    from public.prod_mothers m join public.prod_plans p on p.id = m.plan_id join public.prod_formulas f on f.id = p.formula_id
    where coalesce(p_all, false) or (m.closed_at is null and p.status <> 'cancelled') order by p.plan_date desc limit 300) x), '[]'::jsonb);
end $$;

-- ── keeping the other screens in step ────────────────────────────────────
-- production batches: a generic formula is planned with its brands; a child is not planned as a batch of its own
create or replace function public.prod_mother_plan_guard() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if not public.prod_in_child_mode() and exists (select 1 from public.prod_formulas where id = new.formula_id and kind = 'generic') then raise exception 'Plan a generic formula as a bulk batch with its brands'; end if;
    if new.hub_batch_id is not null and exists (select 1 from public.hub_batches where id = new.hub_batch_id and bulk_plan_id is not null) then raise exception 'This brand is filled from a bulk batch: it is not planned on its own'; end if;
  elsif new.status = 'done' and old.status <> 'done' and new.actual_kg is null and exists (select 1 from public.prod_mothers where plan_id = new.id) then raise exception 'Enter the actual quantity made (kg): the brands are filled from it'; end if;
  return new;
end $$;
drop trigger if exists prod_mother_plan_guard on public.prod_plans;
create trigger prod_mother_plan_guard before insert or update on public.prod_plans for each row execute function public.prod_mother_plan_guard();

create or replace function public.prod_mother_plan_sync() returns trigger language plpgsql security definer set search_path = public as $$
declare m record; c record; mf date; f record; qid uuid; fresh boolean := false;
begin
  select * into m from public.prod_mothers where plan_id = new.id; if m.plan_id is null then return null; end if;
  if new.status = 'cancelled' and old.status <> 'cancelled' then
    for c in select id from public.prod_children where plan_id = new.id and status = 'planned' loop perform public.prod_child_drop(c.id, 'Bulk cancelled: ' || coalesce(new.cancel_reason, '')); end loop;
    return null;
  end if;
  -- the manufacturing month follows the planned date, and is fixed by the day the batch is started
  mf := date_trunc('month', case when new.started_at is not null then (new.started_at at time zone 'Asia/Kolkata')::date else new.plan_date end)::date;
  if mf <> m.mfg then
    update public.prod_mothers set mfg = mf where plan_id = new.id;
    perform public.prod_child_mode(true);
    update public.hub_batches h set mfg = mf, exp = public.prod_exp(mf, coalesce(h.shelf_months, 24)) where h.bulk_plan_id = new.id and h.deleted_at is null;
    perform public.prod_child_mode(false);
  end if;
  if new.status = 'done' and old.status <> 'done' and m.qc_id is null then
    select * into f from public.prod_formulas where id = new.formula_id;
    -- QC may have entered this bulk by hand already
    select q.id into qid from public.hub_qc_releases q where q.stage = 'bulk' and q.deleted_at is null and coalesce(q.firm_id, m.firm_id) = m.firm_id and public.hub_norm_batch(q.batch_no) = public.hub_norm_batch(m.batch_no) and date_trunc('month', q.mfg) = mf order by q.created_at desc limit 1;
    if qid is null then
      insert into public.hub_qc_releases (stage, firm_id, entry_date, item_name, qty, batch_no, mfg, created_by_name) values ('bulk', m.firm_id, public.prod_today(), f.name, trim_scale(new.actual_kg) || ' kg', m.batch_no, mf, 'Auto from Production') returning id into qid;
      fresh := true;
    end if;
    update public.prod_mothers set qc_id = qid where plan_id = new.id;
    if fresh then perform public.hub_qc_notify_row(qid); end if;
  end if;
  return null;
end $$;
drop trigger if exists prod_mother_plan_sync on public.prod_plans;
create trigger prod_mother_plan_sync after update on public.prod_plans for each row execute function public.prod_mother_plan_sync();

-- Batch Detail: name, MRP, pack, market, note and a shorter expiry of a child can be edited there; what ties it to its bulk cannot
create or replace function public.hub_batch_child_guard() returns trigger language plpgsql security definer set search_path = public as $$
declare no text; ap int;
begin
  if public.prod_in_child_mode() then return new; end if;
  if tg_op = 'INSERT' then
    new.bulk_plan_id := null;
    if new.legacy_ref is null then select m.batch_no into no from public.prod_mothers m join public.prod_plans p on p.id = m.plan_id where p.status <> 'cancelled' and m.firm_id = new.firm_id and m.kind = new.kind
        and public.hub_norm_batch(m.batch_no) = public.hub_norm_batch(public.prod_batch_root(new.batch_no)) and (m.series_year = new.series_year or date_trunc('month', m.mfg) = date_trunc('month', new.mfg)) limit 1;
      if no is not null then raise exception 'Batch % is a bulk batch in Production. Add the brand there, under Bulk batches', no; end if;
    end if;
    return new;
  end if;
  new.bulk_plan_id := old.bulk_plan_id; if old.bulk_plan_id is null then return new; end if;
  no := old.group_no;
  if new.deleted_at is not null and old.deleted_at is null then raise exception 'This brand is filled from bulk %. Cancel it in Production, under Bulk batches', no; end if;
  if new.status is distinct from old.status then raise exception 'This brand is filled from bulk %. Record the filling in Production, under Bulk batches', no; end if;
  if (new.firm_id, new.kind, new.batch_no, new.mfg, new.group_no, new.child_letter, new.deleted_at) is distinct from (old.firm_id, old.kind, old.batch_no, old.mfg, old.group_no, old.child_letter, old.deleted_at) then raise exception 'The company, type, number and manufacturing month come from bulk % and cannot be changed here', no; end if;
  select f.shelf_months into ap from public.prod_plans p join public.prod_formulas f on f.id = p.formula_id where p.id = old.bulk_plan_id;
  if ap is not null and new.exp is distinct from old.exp and (new.exp is null or new.exp > public.prod_exp(new.mfg, ap)) then raise exception 'The approved shelf life is % months: the expiry cannot be later than %', ap, to_char(public.prod_exp(new.mfg, ap), 'MM/YYYY'); end if;
  return new;
end $$;
drop trigger if exists hub_batch_child_guard on public.hub_batches;
create trigger hub_batch_child_guard before insert or update on public.hub_batches for each row execute function public.hub_batch_child_guard();
-- (kg and pieces typed for a planned child are written by Production; see prod_child_change and prod_child_fill)

-- packing: bulk from a mother is always packed under one of its brands
create or replace function public.prod_pack_child_link() returns trigger language plpgsql security definer set search_path = public as $$
declare c record;
begin
  if new.hub_batch_id is not null then
    select x.*, h.batch_size into c from public.prod_children x join public.hub_batches h on h.id = x.hub_batch_id where x.hub_batch_id = new.hub_batch_id;
    if c.id is not null then new.plan_id := c.plan_id; new.bulk_kg := coalesce(c.batch_size, c.kg); return new; end if;
  end if;
  if new.plan_id is not null and exists (select 1 from public.prod_mothers where plan_id = new.plan_id) then raise exception 'This bulk is filled into several brands: choose the brand’s own batch number (with its letter) from Batch Detail'; end if;
  return new;
end $$;
drop trigger if exists prod_pack_child_link on public.prod_pack_jobs;
create trigger prod_pack_child_link before insert on public.prod_pack_jobs for each row execute function public.prod_pack_child_link();

-- material needed: the last-step ingredients of the brands count too
create or replace function public.prod_rm_need(p_from date, p_to date, p_open_only boolean default true) returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.prod_planner() then raise exception 'Not allowed'; end if;
  if p_to < p_from or p_to - p_from > 31 then raise exception 'Choose at most 31 days'; end if;
  return (
    with b as (
      select p.id, p.id as pid, p.plan_date, f.name as product, p.batch_kg, p.status, v.lines
      from public.prod_plans p join public.prod_formulas f on f.id = p.formula_id join public.prod_formula_versions v on v.id = p.version_id
      where p.plan_date between p_from and p_to and p.status <> 'cancelled' and (not p_open_only or p.status in ('planned','in_progress'))
      union all
      select c.id, p.id, p.plan_date, h.product_name || ' (' || h.batch_no || ', last step)', c.kg, case c.status when 'filled' then 'done' else p.status end, c.extras
      from public.prod_children c join public.prod_plans p on p.id = c.plan_id join public.hub_batches h on h.id = c.hub_batch_id
      where p.plan_date between p_from and p_to and p.status <> 'cancelled' and c.status <> 'cancelled' and jsonb_array_length(c.extras) > 0 and (not p_open_only or c.status = 'planned')),
    l as (
      select b.pid, b.plan_date, b.product, b.batch_kg, b.status, e->>'ingredient' as ing,
             coalesce(s.canonical_id, nullif(e->>'rm_id','')) as rm_id, (e->>'qty')::numeric * b.batch_kg / 100 as kg
      from b cross join lateral jsonb_array_elements(b.lines) e left join public.prod_rm_same s on s.rm_id = e->>'rm_id'),
    g as (
      select coalesce(l.rm_id, 'name:' || lower(l.ing)) as k, l.rm_id, coalesce(max(r.name), max(l.ing)) as name, sum(l.kg) as kg, count(distinct l.pid) as batches,
             jsonb_agg(jsonb_build_object('plan_id', l.pid, 'date', l.plan_date, 'product', l.product, 'batch_kg', l.batch_kg, 'status', l.status, 'kg', round(l.kg, 3)) order by l.plan_date, l.product) as uses
      from l left join public.bom_raw_materials r on r.id = l.rm_id group by 1, 2)
    select jsonb_build_object('items', coalesce((select jsonb_agg(jsonb_build_object('rm_id', rm_id, 'name', name, 'kg', round(kg, 3), 'batches', batches, 'uses', uses) order by name) from g), '[]'::jsonb),
      'batches', (select count(distinct pid) from b), 'total_kg', coalesce((select round(sum(kg), 3) from l), 0)));
end $$;

-- ── who may call what ────────────────────────────────────────────────────
do $$ declare r record; begin
  for r in select p.oid::regprocedure f, p.proname n from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('prod_batch_root','prod_batch_serial','prod_exp','prod_extra_kg','prod_child_mode','prod_in_child_mode','prod_mother_next','prod_children_insert','prod_mother_lock','prod_child_drop','prod_qc_json','prod_mother_plan_guard','prod_mother_plan_sync','hub_batch_child_guard','prod_pack_child_link',
    'prod_generic_limits','prod_generic_brand_extras','prod_generic_more','prod_mother_prep','prod_mother_save','prod_child_add','prod_child_change','prod_child_cancel','prod_child_check','prod_child_fill','prod_mother_close','prod_mother_reopen','prod_mother_open','prod_mother_list','prod_rm_need') loop
    execute format('revoke execute on function %s from public, anon, authenticated', r.f);
    if r.n in ('prod_generic_limits','prod_generic_brand_extras','prod_generic_more','prod_mother_prep','prod_mother_save','prod_child_add','prod_child_change','prod_child_cancel','prod_child_check','prod_child_fill','prod_mother_close','prod_mother_reopen','prod_mother_open','prod_mother_list','prod_rm_need') then execute format('grant execute on function %s to authenticated', r.f); end if;
  end loop; end $$;
