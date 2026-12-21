-- Velite Hub: Production v17 — SOP of a formula version (drafted by AI, edited and approved by an owner), shown beside the formula on the batch sheet.
-- * prod_sops: every save is a new, never-changed revision, status 'draft' or 'approved'. Only an approved revision reaches the chemist.
-- * A batch pins the newest approved SOP revision when it is STARTED (prod_plans.sop_revision), so an edit during a batch never changes it.
-- * prod_sop_ticks: the chemist may tick each SOP step (optional, never required to finish a batch).
-- * The AI draft is produced by the edge function prod-sop, which reads the formula through prod_sop_context as the signed-in owner. The draft is saved only when the owner presses Save.

alter table public.prod_plans add column if not exists sop_revision int;

create table if not exists public.prod_sops (
  id uuid primary key default gen_random_uuid(),
  formula_id uuid not null references public.prod_formulas(id),
  version_id uuid not null references public.prod_formula_versions(id),
  revision int not null,
  status text not null check (status in ('draft','approved')),
  steps jsonb not null,             -- [{n:1, phase:"A" or "", text:"…"}]
  source text not null default 'edited' check (source in ('ai','edited','manual')),
  created_by uuid, created_by_name text, created_at timestamptz not null default now(),
  approved_by uuid, approved_by_name text, approved_at timestamptz,
  unique (version_id, revision)
);
alter table public.prod_sops enable row level security;
revoke all on public.prod_sops from anon, authenticated;
drop trigger if exists prod_sops_keep on public.prod_sops;
create trigger prod_sops_keep before update or delete on public.prod_sops for each row execute function public.prod_no_change();

create table if not exists public.prod_sop_ticks (
  plan_id uuid not null references public.prod_plans(id),
  step int not null,
  done_at timestamptz, done_by uuid, done_by_name text,
  primary key (plan_id, step)
);
alter table public.prod_sop_ticks enable row level security;
revoke all on public.prod_sop_ticks from anon, authenticated;

-- what the AI is given (owners)
create or replace function public.prod_sop_context(p_formula uuid, p_version int) returns jsonb language plpgsql security definer set search_path = public as $$
declare f record; v record; ps record;
begin
  if not public.hub_is_owner() then raise exception 'Only an owner'; end if;
  select * into f from public.prod_formulas where id = p_formula; if f.id is null then raise exception 'Formula not found'; end if;
  select * into v from public.prod_formula_versions where formula_id = p_formula and version = p_version; if v.id is null then raise exception 'Formula version not found'; end if;
  select * into ps from public.prod_phase_sets where version_id = v.id order by revision desc limit 1;
  return jsonb_build_object('name', f.name, 'kind', f.kind, 'version', v.version, 'ph_min', f.ph_min, 'ph_max', f.ph_max,
    'lines', (select jsonb_agg(jsonb_build_object('sr', (e->>'sr')::int, 'ingredient', e->>'ingredient', 'bom_name', e->>'rm_name', 'kg_per_100kg', (e->>'qty')::numeric) order by (e->>'sr')::int) from jsonb_array_elements(v.lines) e),
    'phases', coalesce(ps.phases, '[]'::jsonb));
end $$;

create or replace function public.prod_sop_get(p_formula uuid, p_version int) returns jsonb language plpgsql security definer set search_path = public as $$
declare v record; l record; a record;
begin
  if not public.hub_is_owner() then raise exception 'Only an owner'; end if;
  select * into v from public.prod_formula_versions where formula_id = p_formula and version = p_version; if v.id is null then raise exception 'Formula version not found'; end if;
  select * into l from public.prod_sops where version_id = v.id order by revision desc limit 1;
  select * into a from public.prod_sops where version_id = v.id and status = 'approved' order by revision desc limit 1;
  return jsonb_build_object('version', v.version,
    'latest', case when l.id is null then null else jsonb_build_object('revision', l.revision, 'status', l.status, 'steps', l.steps, 'source', l.source, 'by', l.created_by_name, 'at', l.created_at, 'approved_by', l.approved_by_name, 'approved_at', l.approved_at) end,
    'approved_revision', a.revision);
end $$;

create or replace function public.prod_sop_save(p_formula uuid, p_version int, p_steps jsonb, p_approve boolean default false, p_source text default 'edited') returns jsonb language plpgsql security definer set search_path = public as $$
declare v record; l record; ps record; st jsonb; clean jsonb := '[]'::jsonb; n int := 0; ph text; tx text; who text; rev int; stat text := case when p_approve then 'approved' else 'draft' end;
begin
  if not public.hub_is_owner() then raise exception 'Only an owner can write or approve an SOP'; end if;
  if p_source not in ('ai','edited','manual') then raise exception 'Bad source'; end if;
  select * into v from public.prod_formula_versions where formula_id = p_formula and version = p_version; if v.id is null then raise exception 'Formula version not found'; end if;
  if jsonb_typeof(p_steps) <> 'array' or jsonb_array_length(p_steps) > 80 then raise exception 'Use up to 80 steps'; end if;
  if p_approve and jsonb_array_length(p_steps) = 0 then raise exception 'There is nothing to approve: add at least one step'; end if;
  select * into ps from public.prod_phase_sets where version_id = v.id order by revision desc limit 1;
  for st in select * from jsonb_array_elements(p_steps) loop
    if jsonb_typeof(st) <> 'object' then raise exception 'Bad step'; end if;
    tx := btrim(coalesce(st->>'text', ''));
    if tx = '' or length(tx) > 600 then raise exception 'Every step needs text of up to 600 characters'; end if;
    ph := coalesce(st->>'phase', '');
    if ph <> '' and not exists (select 1 from jsonb_array_elements(coalesce(ps.phases, '[]'::jsonb)) x where x->>'id' = ph) then raise exception 'Step % uses an unknown phase', n + 1; end if;
    n := n + 1;
    clean := clean || jsonb_build_array(jsonb_build_object('n', n, 'phase', ph, 'text', tx));
  end loop;
  select * into l from public.prod_sops where version_id = v.id order by revision desc limit 1;
  if l.id is not null and l.steps = clean and l.status = stat then return jsonb_build_object('status', 'unchanged', 'revision', l.revision, 'approved', l.status = 'approved'); end if;
  rev := coalesce(l.revision, 0) + 1;
  select full_name into who from public.hub_profiles where id = auth.uid();
  insert into public.prod_sops (formula_id, version_id, revision, status, steps, source, created_by, created_by_name, approved_by, approved_by_name, approved_at)
  values (p_formula, v.id, rev, stat, clean, p_source, auth.uid(), who, case when p_approve then auth.uid() end, case when p_approve then who end, case when p_approve then now() end);
  perform public.prod_log(case when p_approve then 'sop_approve' else 'sop_save' end, p_formula, null, 'v' || p_version || ' revision ' || rev || ' · ' || n || ' steps · ' || p_source);
  return jsonb_build_object('status', 'saved', 'revision', rev, 'approved', p_approve);
end $$;

-- a batch pins the approved SOP when it starts
create or replace function public.prod_plan_status(p_plan uuid, p_status text) returns void language plpgsql security definer set search_path = public as $$
declare p public.prod_plans; sr int;
begin
  select * into p from public.prod_plans where id = p_plan for update; if p.id is null then raise exception 'Batch not found'; end if;
  if p_status = 'done' then raise exception 'Use Finish batch (it asks for the final readings)'; end if;
  if not public.prod_op_ok(p) then raise exception 'This batch is not open for you'; end if;
  if p_status = 'in_progress' and p.status = 'planned' and (public.hub_is_owner() or p.plan_date <= public.prod_today()) then
    select max(revision) into sr from public.prod_sops where version_id = p.version_id and status = 'approved';
    update public.prod_plans set status = 'in_progress', started_at = now(), sop_revision = sr where id = p_plan;
  else raise exception 'That change is not allowed'; end if;
  perform public.prod_log('plan_' || p_status, p.formula_id, p_plan, case when sr is not null then 'SOP revision ' || sr end);
end $$;

-- optional tick of an SOP step by the chemist
create or replace function public.prod_sop_tick(p_plan uuid, p_step int, p_done boolean) returns void language plpgsql security definer set search_path = public as $$
declare p public.prod_plans; sp record; who text;
begin
  select * into p from public.prod_plans where id = p_plan for update; if p.id is null then raise exception 'Batch not found'; end if;
  if not (public.prod_op_ok(p) and p.status = 'in_progress') then raise exception 'Start the batch first; only its chemist can tick SOP steps'; end if;
  select * into sp from public.prod_sops where version_id = p.version_id and status = 'approved' and (p.sop_revision is null or revision = p.sop_revision) order by revision desc limit 1;
  if sp.id is null or not exists (select 1 from jsonb_array_elements(sp.steps) x where (x->>'n')::int = p_step) then raise exception 'Step not found'; end if;
  select full_name into who from public.hub_profiles where id = auth.uid();
  if p_done then
    insert into public.prod_sop_ticks (plan_id, step, done_at, done_by, done_by_name) values (p_plan, p_step, now(), auth.uid(), who)
      on conflict (plan_id, step) do update set done_at = coalesce(public.prod_sop_ticks.done_at, now()), done_by = auth.uid(), done_by_name = who;
  else
    update public.prod_sop_ticks set done_at = null, done_by = null, done_by_name = null where plan_id = p_plan and step = p_step;
  end if;
  perform public.prod_log(case when p_done then 'sop_step_done' else 'sop_step_undo' end, p.formula_id, p_plan, 'step ' || p_step);
end $$;

-- the batch sheet now also carries the pinned approved SOP (chemist and owners only)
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
        'dispensed_at', c.dispensed_at, 'dispensed_by', c.dispensed_by_name, 'dispensed_kg', c.dispensed_kg, 'lot', c.lot, 'added_at', c.added_at, 'added_by', c.added_by_name) order by (e->>'sr')::int)
      from jsonb_array_elements(v.lines) e left join public.prod_checks c on c.plan_id = p.id and c.sr = (e->>'sr')::int),
    'sop', case when op and sp.id is not null then jsonb_build_object('revision', sp.revision, 'approved_by', sp.approved_by_name, 'approved_at', sp.approved_at,
        'steps', (select coalesce(jsonb_agg(jsonb_build_object('n', (x->>'n')::int, 'phase', x->>'phase', 'text', x->>'text', 'done_at', t.done_at, 'done_by', t.done_by_name) order by (x->>'n')::int), '[]'::jsonb)
                  from jsonb_array_elements(sp.steps) x left join public.prod_sop_ticks t on t.plan_id = p.id and t.step = (x->>'n')::int)) end,
    'entries', case when op then coalesce((select jsonb_agg(jsonb_build_object('id', id, 'entry', entry, 'by_name', by_name, 'at', at) order by id) from public.prod_entries where plan_id = p.id), '[]'::jsonb) else '[]'::jsonb end);
end $$;

revoke execute on function public.prod_sop_context(uuid,int), public.prod_sop_get(uuid,int), public.prod_sop_save(uuid,int,jsonb,boolean,text), public.prod_plan_status(uuid,text), public.prod_sop_tick(uuid,int,boolean), public.prod_sheet_open(uuid) from public, anon;
grant execute on function public.prod_sop_context(uuid,int), public.prod_sop_get(uuid,int), public.prod_sop_save(uuid,int,jsonb,boolean,text), public.prod_plan_status(uuid,text), public.prod_sop_tick(uuid,int,boolean), public.prod_sheet_open(uuid) to authenticated;
