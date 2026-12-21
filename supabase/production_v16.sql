-- Velite Hub: Production v16 — phases of a formula (e.g. A water phase, B oil phase, C cooling / actives).
-- Owners (Sangeeta / Sanjiv / Piyush) group a formula version's ingredients into ordered phases. Each save is a new revision (history is kept, nothing is overwritten).
-- Phases belong to a formula VERSION, so a batch (which pins its version) always shows the phases of that version. The batch sheet groups its ingredient lines by phase.

create table if not exists public.prod_phase_sets (
  id uuid primary key default gen_random_uuid(),
  formula_id uuid not null references public.prod_formulas(id),
  version_id uuid not null references public.prod_formula_versions(id),
  revision int not null,
  phases jsonb not null,            -- [{id:"A", name:"Water phase", note:"", sr:[1,2,3]}], in the order they are made
  note text,
  created_by uuid, created_by_name text,
  created_at timestamptz not null default now(),
  unique (version_id, revision)
);
alter table public.prod_phase_sets enable row level security;
revoke all on public.prod_phase_sets from anon, authenticated;
drop trigger if exists prod_phase_sets_keep on public.prod_phase_sets;
create trigger prod_phase_sets_keep before update or delete on public.prod_phase_sets for each row execute function public.prod_no_change();

-- open the phases of a formula version (owners). If this version has none yet, the newest earlier set is offered as a starting point (the screen matches ingredients by name).
create or replace function public.prod_phases_get(p_formula uuid, p_version int default null) returns jsonb language plpgsql security definer set search_path = public as $$
declare v record; s record; e record;
begin
  if not public.hub_is_owner() then raise exception 'Only an owner'; end if;
  select * into v from public.prod_formula_versions where formula_id = p_formula and (p_version is null or version = p_version) order by version desc limit 1;
  if v.id is null then raise exception 'Formula not found'; end if;
  select * into s from public.prod_phase_sets where version_id = v.id order by revision desc limit 1;
  if s.id is not null then
    return jsonb_build_object('version', v.version, 'lines', v.lines, 'source', 'this', 'revision', s.revision, 'phases', s.phases, 'by', s.created_by_name, 'at', s.created_at);
  end if;
  select ps.*, fv.version as ver, fv.lines as ls into e from public.prod_phase_sets ps join public.prod_formula_versions fv on fv.id = ps.version_id where ps.formula_id = p_formula order by ps.created_at desc limit 1;
  if e.id is not null then
    return jsonb_build_object('version', v.version, 'lines', v.lines, 'source', 'earlier', 'from_version', e.ver, 'earlier_lines', e.ls, 'phases', e.phases);
  end if;
  return jsonb_build_object('version', v.version, 'lines', v.lines, 'source', 'none', 'phases', '[]'::jsonb);
end $$;

create or replace function public.prod_phases_save(p_formula uuid, p_version int, p_phases jsonb, p_note text default null) returns jsonb language plpgsql security definer set search_path = public as $$
declare v record; s record; ph jsonb; x jsonb; ids text[] := '{}'; seen int[] := '{}'; sr int; rev int; who text; total int; assigned int := 0;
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
    for x in select * from jsonb_array_elements(coalesce(ph->'sr', '[]'::jsonb)) loop
      sr := (x #>> '{}')::int;
      if not exists (select 1 from jsonb_array_elements(v.lines) l where (l->>'sr')::int = sr) then raise exception 'Ingredient % is not in this formula version', sr; end if;
      if sr = any(seen) then raise exception 'Ingredient % is in two phases', sr; end if;
      seen := seen || sr; assigned := assigned + 1;
    end loop;
  end loop;
  select * into s from public.prod_phase_sets where version_id = v.id order by revision desc limit 1;
  if s.id is not null and s.phases = p_phases then return jsonb_build_object('status', 'unchanged', 'revision', s.revision, 'unassigned', total - assigned); end if;
  rev := coalesce(s.revision, 0) + 1;
  select full_name into who from public.hub_profiles where id = auth.uid();
  insert into public.prod_phase_sets (formula_id, version_id, revision, phases, note, created_by, created_by_name) values (p_formula, v.id, rev, p_phases, nullif(btrim(coalesce(p_note, '')), ''), auth.uid(), who);
  perform public.prod_log('phases_save', p_formula, null, 'v' || p_version || ' revision ' || rev || ': ' || jsonb_array_length(p_phases) || ' phases, ' || assigned || ' of ' || total || ' ingredients placed');
  return jsonb_build_object('status', 'saved', 'revision', rev, 'unassigned', total - assigned);
end $$;

-- the batch sheet now carries the phases of the batch's formula version, and each line says which phase it belongs to
create or replace function public.prod_sheet_open(p_plan uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare p public.prod_plans; f record; v record; ps record; k numeric; op boolean; st boolean; ow boolean := public.hub_is_owner();
begin
  select * into p from public.prod_plans where id = p_plan; if p.id is null then raise exception 'Batch not found'; end if;
  op := public.prod_op_ok(p) and p.status <> 'cancelled'; st := public.prod_store_ok(p);
  if not (op or st) then raise exception 'This batch is not open for you'; end if;
  select * into f from public.prod_formulas where id = p.formula_id; select * into v from public.prod_formula_versions where id = p.version_id;
  select * into ps from public.prod_phase_sets where version_id = p.version_id order by revision desc limit 1;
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
        'dispensed_at', c.dispensed_at, 'dispensed_by', c.dispensed_by_name, 'dispensed_kg', c.dispensed_kg, 'lot', c.lot, 'added_at', c.added_at, 'added_by', c.added_by_name) order by (e->>'sr')::int)
      from jsonb_array_elements(v.lines) e left join public.prod_checks c on c.plan_id = p.id and c.sr = (e->>'sr')::int),
    'entries', case when op then coalesce((select jsonb_agg(jsonb_build_object('id', id, 'entry', entry, 'by_name', by_name, 'at', at) order by id) from public.prod_entries where plan_id = p.id), '[]'::jsonb) else '[]'::jsonb end);
end $$;

revoke execute on function public.prod_phases_get(uuid,int), public.prod_phases_save(uuid,int,jsonb,text), public.prod_sheet_open(uuid) from public, anon;
grant execute on function public.prod_phases_get(uuid,int), public.prod_phases_save(uuid,int,jsonb,text), public.prod_sheet_open(uuid) to authenticated;
