-- Velite Hub: Production v18 — one ingredient split between phases (e.g. Water: 40 kg in phase A, 6 kg in phase C to dissolve an active …).
-- A phase keeps "sr" (whole ingredients) and now also "parts": [{sr, qty}] = portions of an ingredient, qty in kg per 100 kg of formula.
-- A split ingredient is in at least two phases (one portion each), is not also in any phase's "sr", and its portions add up to the formula line.
-- The formula and the BOM are not changed. The store dispenses the ingredient ONCE (one tick for the whole line); the chemist ticks each portion as it is added.
-- The line counts as "Added" when every portion is added, so "Done" works as before.

create table if not exists public.prod_part_ticks (
  plan_id uuid not null references public.prod_plans(id),
  sr int not null,
  phase text not null,
  added_at timestamptz, added_by uuid, added_by_name text,
  primary key (plan_id, sr, phase)
);
alter table public.prod_part_ticks enable row level security;
revoke all on public.prod_part_ticks from anon, authenticated;

-- the portions of one ingredient in the newest phase set of a version: [{phase, qty}] in phase order
create or replace function public.prod_split_parts(p_version uuid, p_sr int) returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('phase', x->>'id', 'qty', (q->>'qty')::numeric) order by o), '[]'::jsonb)
  from (select * from public.prod_phase_sets where version_id = p_version order by revision desc limit 1) ps,
       jsonb_array_elements(ps.phases) with ordinality t(x, o),
       jsonb_array_elements(coalesce(x->'parts', '[]'::jsonb)) q
  where (q->>'sr')::int = p_sr;
$$;
revoke execute on function public.prod_split_parts(uuid,int) from public, anon, authenticated;

create or replace function public.prod_phases_save(p_formula uuid, p_version int, p_phases jsonb, p_note text default null) returns jsonb language plpgsql security definer set search_path = public as $$
declare v record; s record; ph jsonb; x jsonb; ids text[] := '{}'; seen int[] := '{}'; sr int; rev int; who text; total int; assigned int := 0;
  splitsr int[] := '{}'; q numeric; lq numeric; sumq numeric; cnt int; inphase int[];
begin
  if not public.hub_is_owner() then raise exception 'Only an owner can set phases'; end if;
  select * into v from public.prod_formula_versions where formula_id = p_formula and version = p_version;
  if v.id is null then raise exception 'Formula version not found'; end if;
  if jsonb_typeof(p_phases) <> 'array' or jsonb_array_length(p_phases) > 12 then raise exception 'Use up to 12 phases'; end if;
  total := jsonb_array_length(v.lines);
  for ph in select * from jsonb_array_elements(p_phases) loop
    if jsonb_typeof(ph) <> 'object' then raise exception 'Bad phase'; end if;
    if coalesce(btrim(ph->>'id'), '') = '' or length(ph->>'id') > 3 then raise exception 'Every phase needs a short letter (A, B, C…)'; end if;
    if (ph->>'id') = any(ids) then raise exception 'Phase % is used twice', ph->>'id'; end if;
    ids := ids || (ph->>'id');
    if coalesce(btrim(ph->>'name'), '') = '' or length(ph->>'name') > 40 then raise exception 'Give phase % a name (up to 40 characters)', ph->>'id'; end if;
    if length(coalesce(ph->>'note', '')) > 300 then raise exception 'The note of phase % is too long', ph->>'id'; end if;
    if jsonb_typeof(coalesce(ph->'sr', '[]'::jsonb)) <> 'array' then raise exception 'Bad ingredient list'; end if;
    if jsonb_typeof(coalesce(ph->'parts', '[]'::jsonb)) <> 'array' then raise exception 'Bad portion list'; end if;
    for x in select * from jsonb_array_elements(coalesce(ph->'sr', '[]'::jsonb)) loop
      sr := (x #>> '{}')::int;
      if not exists (select 1 from jsonb_array_elements(v.lines) l where (l->>'sr')::int = sr) then raise exception 'Ingredient % is not in this formula version', sr; end if;
      if sr = any(seen) then raise exception 'Ingredient % is in two phases', sr; end if;
      seen := seen || sr; assigned := assigned + 1;
    end loop;
    inphase := '{}';
    for x in select * from jsonb_array_elements(coalesce(ph->'parts', '[]'::jsonb)) loop
      if jsonb_typeof(x) <> 'object' then raise exception 'Bad portion'; end if;
      sr := (x->>'sr')::int; q := (x->>'qty')::numeric;
      if not exists (select 1 from jsonb_array_elements(v.lines) l where (l->>'sr')::int = sr) then raise exception 'Ingredient % is not in this formula version', sr; end if;
      if sr = any(seen) then raise exception 'Ingredient % is both whole in a phase and split', sr; end if;
      if sr = any(inphase) then raise exception 'Ingredient % has two portions in phase %', sr, ph->>'id'; end if;
      if q is null or q <= 0 or q > 100000 then raise exception 'A portion of ingredient % must be more than 0', sr; end if;
      inphase := inphase || sr;
      if not (sr = any(splitsr)) then splitsr := splitsr || sr; end if;
    end loop;
  end loop;
  -- every split ingredient: at least two portions that add up to the formula line
  foreach sr in array splitsr loop
    select (l->>'qty')::numeric into lq from jsonb_array_elements(v.lines) l where (l->>'sr')::int = sr;
    select coalesce(sum((y->>'qty')::numeric), 0), count(*) into sumq, cnt from jsonb_array_elements(p_phases) a, jsonb_array_elements(coalesce(a->'parts', '[]'::jsonb)) y where (y->>'sr')::int = sr;
    if cnt < 2 then raise exception 'Ingredient % is split but has only one portion; put it whole in one phase instead', sr; end if;
    if abs(sumq - lq) > 0.0005 then raise exception 'The portions of ingredient % add up to % but the formula has % per 100 kg', sr, sumq, lq; end if;
    assigned := assigned + 1;
  end loop;
  select * into s from public.prod_phase_sets where version_id = v.id order by revision desc limit 1;
  if s.id is not null and s.phases = p_phases then return jsonb_build_object('status', 'unchanged', 'revision', s.revision, 'unassigned', total - assigned); end if;
  rev := coalesce(s.revision, 0) + 1;
  select full_name into who from public.hub_profiles where id = auth.uid();
  insert into public.prod_phase_sets (formula_id, version_id, revision, phases, note, created_by, created_by_name) values (p_formula, v.id, rev, p_phases, nullif(btrim(coalesce(p_note, '')), ''), auth.uid(), who);
  perform public.prod_log('phases_save', p_formula, null, 'v' || p_version || ' revision ' || rev || ': ' || jsonb_array_length(p_phases) || ' phases, ' || assigned || ' of ' || total || ' ingredients placed, ' || coalesce(array_length(splitsr, 1), 0) || ' split');
  return jsonb_build_object('status', 'saved', 'revision', rev, 'unassigned', total - assigned);
end $$;

-- the chemist ticks one portion of a split ingredient as added
create or replace function public.prod_part_tick(p_plan uuid, p_sr int, p_phase text, p_done boolean, p_reason text default null) returns void language plpgsql security definer set search_path = public as $$
declare p public.prod_plans; v record; ing text; c record; who text; parts jsonb; n int; d int; reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  select * into p from public.prod_plans where id = p_plan for update; if p.id is null then raise exception 'Batch not found'; end if;
  if not (public.prod_op_ok(p) and p.status = 'in_progress') then raise exception 'Start the batch first, and only the person it is assigned to can tick this'; end if;
  select * into v from public.prod_formula_versions where id = p.version_id;
  select e->>'ingredient' into ing from jsonb_array_elements(v.lines) e where (e->>'sr')::int = p_sr;
  if ing is null then raise exception 'Ingredient not found'; end if;
  parts := public.prod_split_parts(p.version_id, p_sr);
  if not exists (select 1 from jsonb_array_elements(parts) x where x->>'phase' = p_phase) then raise exception 'This ingredient has no portion in phase %', p_phase; end if;
  if not p_done and reason is null then raise exception 'Give a reason to take a tick back'; end if;
  select full_name into who from public.hub_profiles where id = auth.uid();
  insert into public.prod_checks (plan_id, sr) values (p_plan, p_sr) on conflict do nothing;
  select * into c from public.prod_checks where plan_id = p_plan and sr = p_sr for update;
  if p_done then
    if c.dispensed_at is null then raise exception 'The store has not dispensed this ingredient yet'; end if;
    insert into public.prod_part_ticks (plan_id, sr, phase, added_at, added_by, added_by_name) values (p_plan, p_sr, p_phase, now(), auth.uid(), who)
      on conflict (plan_id, sr, phase) do update set added_at = coalesce(public.prod_part_ticks.added_at, now()), added_by = auth.uid(), added_by_name = who;
    perform public.prod_log('check_added', p.formula_id, p_plan, 'sr ' || p_sr || ' ' || ing || ' portion in phase ' || p_phase);
  else
    update public.prod_part_ticks set added_at = null, added_by = null, added_by_name = null where plan_id = p_plan and sr = p_sr and phase = p_phase;
    perform public.prod_log('uncheck_added', p.formula_id, p_plan, 'sr ' || p_sr || ' ' || ing || ' portion in phase ' || p_phase || ' · ' || reason);
  end if;
  n := jsonb_array_length(parts);
  select count(*) into d from public.prod_part_ticks t where t.plan_id = p_plan and t.sr = p_sr and t.added_at is not null and t.phase in (select x->>'phase' from jsonb_array_elements(parts) x);
  if d >= n then
    update public.prod_checks set added_at = coalesce(added_at, now()), added_by = auth.uid(), added_by_name = who where plan_id = p_plan and sr = p_sr;
  else
    update public.prod_checks set added_at = null, added_by = null, added_by_name = null where plan_id = p_plan and sr = p_sr;
  end if;
end $$;

-- a split ingredient can only be ticked portion by portion
create or replace function public.prod_check_set(p_plan uuid, p_sr int, p_kind text, p_done boolean, p_kg numeric default null, p_lot text default null, p_reason text default null) returns void language plpgsql security definer set search_path = public as $$
declare p public.prod_plans; v record; ing text; c record; who text; reason text := nullif(btrim(coalesce(p_reason, '')), ''); v_lot text := nullif(btrim(coalesce(p_lot, '')), '');
begin
  select * into p from public.prod_plans where id = p_plan for update; if p.id is null then raise exception 'Batch not found'; end if;
  if p.status = 'cancelled' or (p.status = 'done' and not public.hub_is_owner()) then raise exception 'This batch is closed'; end if;
  select * into v from public.prod_formula_versions where id = p.version_id;
  select e->>'ingredient' into ing from jsonb_array_elements(v.lines) e where (e->>'sr')::int = p_sr;
  if ing is null then raise exception 'Ingredient not found'; end if;
  select full_name into who from public.hub_profiles where id = auth.uid();
  if p_kg is not null and (p_kg < 0 or p_kg > 100000) then raise exception 'Check the weight'; end if;
  if v_lot is not null and length(v_lot) > 60 then raise exception 'The lot / batch note is too long'; end if;
  if not p_done and reason is null then raise exception 'Give a reason to take a tick back'; end if;
  insert into public.prod_checks (plan_id, sr) values (p_plan, p_sr) on conflict do nothing;
  select * into c from public.prod_checks where plan_id = p_plan and sr = p_sr for update;
  if p_kind = 'dispensed' then
    if not public.prod_store_ok(p) then raise exception 'You cannot tick dispensing for this batch'; end if;
    if p_done then
      update public.prod_checks set dispensed_at = coalesce(dispensed_at, now()), dispensed_by = auth.uid(), dispensed_by_name = who, dispensed_kg = p_kg, lot = v_lot where plan_id = p_plan and sr = p_sr;
      perform public.prod_log('check_dispensed', p.formula_id, p_plan, 'sr ' || p_sr || ' ' || ing || coalesce(' · ' || p_kg || ' kg', '') || coalesce(' · lot ' || v_lot, ''));
    else
      if c.added_at is not null or exists (select 1 from public.prod_part_ticks t where t.plan_id = p_plan and t.sr = p_sr and t.added_at is not null) then raise exception 'It is already added to the batch; take that tick back first'; end if;
      update public.prod_checks set dispensed_at = null, dispensed_by = null, dispensed_by_name = null, dispensed_kg = null, lot = null where plan_id = p_plan and sr = p_sr;
      perform public.prod_log('uncheck_dispensed', p.formula_id, p_plan, 'sr ' || p_sr || ' ' || ing || ' · ' || reason);
    end if;
  elsif p_kind = 'added' then
    if not (public.prod_op_ok(p) and p.status = 'in_progress') then raise exception 'Start the batch first, and only the person it is assigned to can tick this'; end if;
    if jsonb_array_length(public.prod_split_parts(p.version_id, p_sr)) > 0 then raise exception '% is split between phases: tick each portion', ing; end if;
    if p_done then
      if c.dispensed_at is null then raise exception 'The store has not dispensed this ingredient yet'; end if;
      update public.prod_checks set added_at = coalesce(added_at, now()), added_by = auth.uid(), added_by_name = who where plan_id = p_plan and sr = p_sr;
      perform public.prod_log('check_added', p.formula_id, p_plan, 'sr ' || p_sr || ' ' || ing);
    else
      update public.prod_checks set added_at = null, added_by = null, added_by_name = null where plan_id = p_plan and sr = p_sr;
      perform public.prod_log('uncheck_added', p.formula_id, p_plan, 'sr ' || p_sr || ' ' || ing || ' · ' || reason);
    end if;
  else raise exception 'Unknown tick'; end if;
end $$;

-- the batch sheet: each line may now carry "parts" (the portions per phase, scaled to the batch, with their own Added ticks)
create or replace function public.prod_sheet_open(p_plan uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare p public.prod_plans; f record; v record; ps record; sp record; k numeric; op boolean; st boolean; ow boolean := public.hub_is_owner();
begin
  select * into p from public.prod_plans where id = p_plan; if p.id is null then raise exception 'Batch not found'; end if;
  op := public.prod_op_ok(p) and p.status <> 'cancelled'; st := public.prod_store_ok(p);
  if not (op or st) then raise exception 'This batch is not open for you'; end if;
  select * into f from public.prod_formulas where id = p.formula_id; select * into v from public.prod_formula_versions where id = p.version_id;
  select * into ps from public.prod_phase_sets where version_id = p.version_id order by revision desc limit 1;
  select * into sp from public.prod_sops where version_id = p.version_id and status = 'approved' and (p.sop_revision is null or revision = p.sop_revision) order by revision desc limit 1;
  k := p.batch_kg / 100;
  perform public.prod_log('formula_view', p.formula_id, p.id, f.name || ' v' || v.version || ' for ' || p.batch_kg || ' kg');
  return jsonb_build_object('id', p.id, 'plan_date', p.plan_date, 'floor', p.floor, 'name', f.name, 'kind', f.kind, 'party_name', f.party_name, 'version', v.version, 'batch_kg', p.batch_kg, 'batch_no', p.batch_no, 'status', p.status,
    'owner', ow, 'can_dispense', st and p.status in ('planned','in_progress'), 'can_add', op and p.status = 'in_progress', 'can_start', op and p.status = 'planned' and (ow or p.plan_date <= public.prod_today()), 'can_note', op and p.status in ('in_progress','done') and (ow or p.status = 'in_progress'),
    'operator_name', p.operator_name, 'visible_from', p.visible_from, 'visible_to', p.visible_to, 'store_visible', p.store_visible,
    'weigh_total', round(v.total * k, 3), 'ph_min', f.ph_min, 'ph_max', f.ph_max,
    'started_at', p.started_at, 'finished_at', p.finished_at, 'done_by_name', p.done_by_name, 'done_exceptions', p.done_exceptions,
    'final_ph', p.final_ph, 'batch_temp', p.batch_temp, 'room_temp', p.room_temp, 'humidity', p.humidity, 'actual_kg', p.actual_kg,
    'phases', coalesce((select jsonb_agg(jsonb_build_object('id', x->>'id', 'name', x->>'name', 'note', x->>'note') order by o) from jsonb_array_elements(ps.phases) with ordinality t(x, o)), '[]'::jsonb),
    'lines', (select jsonb_agg(jsonb_build_object('sr', (e->>'sr')::int, 'ingredient', e->>'ingredient', 'rm_id', e->>'rm_id', 'qty', round((e->>'qty')::numeric * k, 3),
        'phase', (select x->>'id' from jsonb_array_elements(ps.phases) x where x->'sr' @> to_jsonb((e->>'sr')::int) limit 1),
        'parts', (select jsonb_agg(jsonb_build_object('phase', y->>'phase', 'qty', round((y->>'qty')::numeric * k, 3), 'added_at', t.added_at, 'added_by', t.added_by_name) order by o)
                  from jsonb_array_elements(public.prod_split_parts(p.version_id, (e->>'sr')::int)) with ordinality z(y, o)
                  left join public.prod_part_ticks t on t.plan_id = p.id and t.sr = (e->>'sr')::int and t.phase = y->>'phase'),
        'dispensed_at', c.dispensed_at, 'dispensed_by', c.dispensed_by_name, 'dispensed_kg', c.dispensed_kg, 'lot', c.lot, 'added_at', c.added_at, 'added_by', c.added_by_name) order by (e->>'sr')::int)
      from jsonb_array_elements(v.lines) e left join public.prod_checks c on c.plan_id = p.id and c.sr = (e->>'sr')::int),
    'sop', case when op and sp.id is not null then jsonb_build_object('revision', sp.revision, 'approved_by', sp.approved_by_name, 'approved_at', sp.approved_at,
        'steps', (select coalesce(jsonb_agg(jsonb_build_object('n', (x->>'n')::int, 'phase', x->>'phase', 'text', x->>'text', 'done_at', t.done_at, 'done_by', t.done_by_name) order by (x->>'n')::int), '[]'::jsonb)
                  from jsonb_array_elements(sp.steps) x left join public.prod_sop_ticks t on t.plan_id = p.id and t.step = (x->>'n')::int)) end,
    'entries', case when op then coalesce((select jsonb_agg(jsonb_build_object('id', id, 'entry', entry, 'by_name', by_name, 'at', at) order by id) from public.prod_entries where plan_id = p.id), '[]'::jsonb) else '[]'::jsonb end);
end $$;

revoke execute on function public.prod_phases_save(uuid,int,jsonb,text), public.prod_part_tick(uuid,int,text,boolean,text), public.prod_check_set(uuid,int,text,boolean,numeric,text,text), public.prod_sheet_open(uuid) from public, anon;
grant execute on function public.prod_phases_save(uuid,int,jsonb,text), public.prod_part_tick(uuid,int,text,boolean,text), public.prod_check_set(uuid,int,text,boolean,numeric,text,text), public.prod_sheet_open(uuid) to authenticated;
