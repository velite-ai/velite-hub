-- Velite Hub: Production v15 — the chemist's own batches (Shiwani), the store's dispensing check, "Done" with the final readings.
-- * An owner (Sangeeta / Sanjiv / Piyush) assigns each planned batch to one person for a period (from – to). The chemist sees only those batches, only in that period.
-- * Store people (right "Store") see the batch from its planned date and tick "Dispensed" (optional weight + lot). Owners can hide a batch from the store.
-- * The chemist ticks "Added to the batch" (only after dispensed), adds notes, and finishes the batch with room temperature, humidity and final pH (batch temperature, actual kg optional).
-- * Everything is logged in prod_audit; ticks are changed only with a reason. Nobody reads these tables directly.

alter table public.hub_profiles add column if not exists production_store_access boolean not null default false;

alter table public.prod_plans
  add column if not exists operator_id uuid, add column if not exists operator_name text,
  add column if not exists visible_from date, add column if not exists visible_to date,
  add column if not exists store_visible boolean not null default true,
  add column if not exists final_ph numeric, add column if not exists batch_temp numeric, add column if not exists room_temp numeric, add column if not exists humidity numeric,
  add column if not exists actual_kg numeric, add column if not exists done_exceptions text, add column if not exists done_by uuid, add column if not exists done_by_name text;
alter table public.prod_formulas add column if not exists ph_min numeric, add column if not exists ph_max numeric;

create table if not exists public.prod_checks (
  plan_id uuid not null references public.prod_plans(id),
  sr int not null,
  dispensed_at timestamptz, dispensed_by uuid, dispensed_by_name text, dispensed_kg numeric, lot text,
  added_at timestamptz, added_by uuid, added_by_name text,
  primary key (plan_id, sr)
);
alter table public.prod_checks enable row level security;
revoke all on public.prod_checks from anon, authenticated;

-- ── who may do what ──────────────────────────────────────────────────────
create or replace function public.prod_store() returns boolean language sql stable security definer set search_path = public as $$
  select public.hub_is_owner() or exists (select 1 from public.hub_profiles where id = auth.uid() and status = 'approved' and production_store_access) $$;

create or replace function public.prod_op_ok(p public.prod_plans) returns boolean language sql stable security definer set search_path = public as $$
  select public.hub_is_owner() or (p.operator_id = auth.uid() and p.visible_from <= public.prod_today() and public.prod_today() <= p.visible_to
    and exists (select 1 from public.hub_profiles where id = auth.uid() and status = 'approved' and production_access)) $$;

create or replace function public.prod_store_ok(p public.prod_plans) returns boolean language sql stable security definer set search_path = public as $$
  select public.prod_store() and p.status <> 'cancelled' and (public.hub_is_owner() or (p.store_visible and p.plan_date <= public.prod_today() and p.status <> 'done')) $$;

-- access list / switch now carry the Store right too
create or replace function public.prod_access_list() returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.hub_is_owner() then raise exception 'Only an owner'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', id, 'full_name', full_name, 'role', role, 'on', production_access, 'plan', production_plan_access, 'store', production_store_access) order by full_name) from public.hub_profiles where status = 'approved' and role <> 'owner'), '[]'::jsonb);
end $$;
create or replace function public.prod_access_set(p_user uuid, p_on boolean, p_kind text default 'batch') returns void language plpgsql security definer set search_path = public as $$
declare nm text;
begin
  if not public.hub_is_owner() then raise exception 'Only an owner can give or remove production access'; end if;
  if p_kind = 'plan' then update public.hub_profiles set production_plan_access = p_on where id = p_user returning full_name into nm;
  elsif p_kind = 'store' then update public.hub_profiles set production_store_access = p_on where id = p_user returning full_name into nm;
  else update public.hub_profiles set production_access = p_on where id = p_user returning full_name into nm; end if;
  if nm is null then raise exception 'Person not found'; end if;
  perform public.prod_log(case when p_kind in ('plan','store') then p_kind || '_' else '' end || case when p_on then 'access_on' else 'access_off' end, null, null, nm);
end $$;

-- ── pH range of a formula (owners) ───────────────────────────────────────
create or replace function public.prod_formula_ph_get(p_formula uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.hub_is_owner() then raise exception 'Only an owner'; end if;
  return (select jsonb_build_object('ph_min', ph_min, 'ph_max', ph_max) from public.prod_formulas where id = p_formula);
end $$;
create or replace function public.prod_formula_ph(p_formula uuid, p_min numeric, p_max numeric) returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.hub_is_owner() then raise exception 'Only an owner'; end if;
  if (p_min is null) <> (p_max is null) then raise exception 'Give both the lowest and the highest pH, or leave both empty'; end if;
  if p_min is not null and (p_min < 0 or p_max > 14 or p_min >= p_max) then raise exception 'pH range must be between 0 and 14, lowest below highest'; end if;
  update public.prod_formulas set ph_min = p_min, ph_max = p_max where id = p_formula;
  if not found then raise exception 'Formula not found'; end if;
  perform public.prod_log('formula_ph', p_formula, null, coalesce(p_min::text || ' - ' || p_max::text, 'cleared'));
end $$;

-- ── assigning a batch (owners) ───────────────────────────────────────────
create or replace function public.prod_assign(p_plan uuid, p_operator uuid, p_from date, p_to date, p_store boolean default true) returns void language plpgsql security definer set search_path = public as $$
declare p record; f record; nm text; notify_store boolean; me text;
begin
  if not public.hub_is_owner() then raise exception 'Only an owner can assign a batch'; end if;
  select * into p from public.prod_plans where id = p_plan for update; if p.id is null then raise exception 'Batch not found'; end if;
  if p.status in ('cancelled','done') then raise exception 'This batch is already %', p.status; end if;
  select name into f from public.prod_formulas where id = p.formula_id;
  select full_name into me from public.hub_profiles where id = auth.uid();
  if p_operator is null then
    update public.prod_plans set operator_id = null, operator_name = null, visible_from = null, visible_to = null, store_visible = coalesce(p_store, true) where id = p_plan;
    perform public.prod_log('plan_assign', p.formula_id, p_plan, 'no operator; store ' || case when coalesce(p_store, true) then 'sees it' else 'hidden' end);
    return;
  end if;
  select full_name into nm from public.hub_profiles where id = p_operator and status = 'approved' and production_access;
  if nm is null then raise exception 'That person does not have Batches access yet (Access & audit)'; end if;
  if p_from is null or p_to is null or p_to < p_from then raise exception 'Choose a period: from, then to (not before from)'; end if;
  if p_to < public.prod_today() then raise exception 'The period must not end before today'; end if;
  if p_to - p_from > 60 then raise exception 'A period can be at most 60 days; extend it later'; end if;
  notify_store := coalesce(p_store, true) and (p.operator_id is null or not p.store_visible);
  update public.prod_plans set operator_id = p_operator, operator_name = nm, visible_from = p_from, visible_to = p_to, store_visible = coalesce(p_store, true) where id = p_plan;
  perform public.prod_log('plan_assign', p.formula_id, p_plan, nm || ' ' || p_from || ' to ' || p_to || '; store ' || case when coalesce(p_store, true) then 'sees it' else 'hidden' end);
  if p.operator_id is distinct from p_operator then
    insert into public.hub_notifications (user_id, kind, title, body, entity_type, entity_id, actor_name)
    values (p_operator, 'production_assigned', 'Batch assigned: ' || f.name || ' · ' || p.batch_kg || ' kg', 'Planned ' || p.plan_date || '. You can see it from ' || p_from || ' to ' || p_to || '.', 'production', p_plan, me);
  end if;
  if notify_store then
    insert into public.hub_notifications (user_id, kind, title, body, entity_type, entity_id, actor_name)
    select h.id, 'production_dispense', 'Batch to dispense: ' || f.name || ' · ' || p.batch_kg || ' kg', 'Planned ' || p.plan_date || case when p.plan_date > public.prod_today() then ' (you will see it from that date).' else '.' end, 'production', p_plan, me
    from public.hub_profiles h where h.status = 'approved' and h.production_store_access and h.role <> 'owner' and h.id <> p_operator;
  end if;
end $$;

create or replace function public.prod_assign_extend(p_plan uuid, p_days int default 1) returns date language plpgsql security definer set search_path = public as $$
declare p record; nd date;
begin
  if not public.hub_is_owner() then raise exception 'Only an owner can extend a period'; end if;
  if p_days is null or p_days < 1 or p_days > 30 then raise exception 'Extend by 1 to 30 days'; end if;
  select * into p from public.prod_plans where id = p_plan for update; if p.id is null then raise exception 'Batch not found'; end if;
  if p.operator_id is null then raise exception 'Assign the batch first'; end if;
  nd := greatest(p.visible_to, public.prod_today()) + p_days;
  update public.prod_plans set visible_to = nd where id = p_plan;
  perform public.prod_log('plan_extend', p.formula_id, p_plan, 'visible until ' || nd);
  return nd;
end $$;

-- ── lists ────────────────────────────────────────────────────────────────
create or replace function public.prod_plan_list(p_date date) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare owner boolean := public.prod_planner();
begin
  if not (public.prod_has_access() or owner) then raise exception 'No production access'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'plan_date', p.plan_date, 'floor', p.floor, 'name', f.name, 'kind', f.kind, 'party_name', f.party_name, 'batch_kg', p.batch_kg, 'batch_no', p.batch_no, 'machine', m.name,
      'status', p.status, 'version', v.version, 'latest_version', case when owner then (select max(version) from public.prod_formula_versions x where x.formula_id = p.formula_id) end, 'started_at', p.started_at, 'finished_at', p.finished_at, 'planned_by_name', p.planned_by_name, 'cancel_reason', p.cancel_reason,
      'operator_name', p.operator_name, 'visible_from', p.visible_from, 'visible_to', p.visible_to, 'store_visible', p.store_visible,
      'total', jsonb_array_length(v.lines), 'dispensed', (select count(*) from public.prod_checks c where c.plan_id = p.id and c.dispensed_at is not null), 'added', (select count(*) from public.prod_checks c where c.plan_id = p.id and c.added_at is not null),
      'final_ph', p.final_ph, 'ph_out', (p.final_ph is not null and f.ph_min is not null and (p.final_ph < f.ph_min or p.final_ph > f.ph_max))) order by p.floor, p.created_at)
    from public.prod_plans p join public.prod_formulas f on f.id = p.formula_id join public.prod_formula_versions v on v.id = p.version_id left join public.prod_machines m on m.id = p.machine_id
    where (owner and p.plan_date = p_date) or (not owner and p.status <> 'cancelled' and ((p.plan_date = public.prod_today() and p_date = p.plan_date and p.status <> 'done') or p.status = 'in_progress' and p_date = public.prod_today()))), '[]'::jsonb);
end $$;

-- the chemist's and the store's own list (people who are not owners): only what they may see now
create or replace function public.prod_my_list() returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  return coalesce((select jsonb_agg(x.j order by x.d, x.n) from (
    select p.plan_date d, f.name n, jsonb_build_object('id', p.id, 'plan_date', p.plan_date, 'floor', p.floor, 'name', f.name, 'kind', f.kind, 'party_name', f.party_name, 'batch_kg', p.batch_kg, 'batch_no', p.batch_no, 'machine', m.name, 'status', p.status,
        'role', case when public.prod_op_ok(p) then 'operator' else 'store' end, 'visible_from', p.visible_from, 'visible_to', p.visible_to,
        'total', jsonb_array_length(v.lines), 'dispensed', (select count(*) from public.prod_checks c where c.plan_id = p.id and c.dispensed_at is not null), 'added', (select count(*) from public.prod_checks c where c.plan_id = p.id and c.added_at is not null)) j
    from public.prod_plans p join public.prod_formulas f on f.id = p.formula_id join public.prod_formula_versions v on v.id = p.version_id left join public.prod_machines m on m.id = p.machine_id
    where p.status <> 'cancelled' and (public.prod_op_ok(p) or public.prod_store_ok(p))) x), '[]'::jsonb);
end $$;

-- ── the batch sheet ──────────────────────────────────────────────────────
create or replace function public.prod_sheet_open(p_plan uuid) returns jsonb language plpgsql security definer set search_path = public as $$
declare p public.prod_plans; f record; v record; k numeric; op boolean; st boolean; ow boolean := public.hub_is_owner();
begin
  select * into p from public.prod_plans where id = p_plan; if p.id is null then raise exception 'Batch not found'; end if;
  op := public.prod_op_ok(p) and p.status <> 'cancelled'; st := public.prod_store_ok(p);
  if not (op or st) then raise exception 'This batch is not open for you'; end if;
  select * into f from public.prod_formulas where id = p.formula_id; select * into v from public.prod_formula_versions where id = p.version_id;
  k := p.batch_kg / 100;
  perform public.prod_log('formula_view', p.formula_id, p.id, f.name || ' v' || v.version || ' for ' || p.batch_kg || ' kg');
  return jsonb_build_object('id', p.id, 'plan_date', p.plan_date, 'floor', p.floor, 'name', f.name, 'kind', f.kind, 'party_name', f.party_name, 'version', v.version, 'batch_kg', p.batch_kg, 'batch_no', p.batch_no, 'status', p.status,
    'owner', ow, 'can_dispense', st and p.status in ('planned','in_progress'), 'can_add', op and p.status = 'in_progress', 'can_start', op and p.status = 'planned' and (ow or p.plan_date <= public.prod_today()), 'can_note', op and p.status in ('in_progress','done') and (ow or p.status = 'in_progress'),
    'operator_name', p.operator_name, 'visible_from', p.visible_from, 'visible_to', p.visible_to, 'store_visible', p.store_visible,
    'weigh_total', round(v.total * k, 3), 'ph_min', f.ph_min, 'ph_max', f.ph_max,
    'started_at', p.started_at, 'finished_at', p.finished_at, 'done_by_name', p.done_by_name, 'done_exceptions', p.done_exceptions,
    'final_ph', p.final_ph, 'batch_temp', p.batch_temp, 'room_temp', p.room_temp, 'humidity', p.humidity, 'actual_kg', p.actual_kg,
    'lines', (select jsonb_agg(jsonb_build_object('sr', (e->>'sr')::int, 'ingredient', e->>'ingredient', 'rm_id', e->>'rm_id', 'qty', round((e->>'qty')::numeric * k, 3),
        'dispensed_at', c.dispensed_at, 'dispensed_by', c.dispensed_by_name, 'dispensed_kg', c.dispensed_kg, 'lot', c.lot, 'added_at', c.added_at, 'added_by', c.added_by_name) order by (e->>'sr')::int)
      from jsonb_array_elements(v.lines) e left join public.prod_checks c on c.plan_id = p.id and c.sr = (e->>'sr')::int),
    'entries', case when op then coalesce((select jsonb_agg(jsonb_build_object('id', id, 'entry', entry, 'by_name', by_name, 'at', at) order by id) from public.prod_entries where plan_id = p.id), '[]'::jsonb) else '[]'::jsonb end);
end $$;

-- tick / un-tick one ingredient: kind 'dispensed' (store) or 'added' (chemist). Un-ticking needs a reason.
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
      if c.added_at is not null then raise exception 'It is already added to the batch; take that tick back first'; end if;
      update public.prod_checks set dispensed_at = null, dispensed_by = null, dispensed_by_name = null, dispensed_kg = null, lot = null where plan_id = p_plan and sr = p_sr;
      perform public.prod_log('uncheck_dispensed', p.formula_id, p_plan, 'sr ' || p_sr || ' ' || ing || ' · ' || reason);
    end if;
  elsif p_kind = 'added' then
    if not (public.prod_op_ok(p) and p.status = 'in_progress') then raise exception 'Start the batch first, and only the person it is assigned to can tick this'; end if;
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

-- notes / observations (append only, by the chemist or an owner)
create or replace function public.prod_note_add(p_plan uuid, p_text text) returns bigint language plpgsql security definer set search_path = public as $$
declare p public.prod_plans; who text; eid bigint; t text := btrim(coalesce(p_text, ''));
begin
  select * into p from public.prod_plans where id = p_plan; if p.id is null then raise exception 'Batch not found'; end if;
  if not public.prod_op_ok(p) or p.status = 'cancelled' then raise exception 'This batch is not open for you'; end if;
  if p.status = 'planned' then raise exception 'Start the batch first'; end if;
  if p.status = 'done' and not public.hub_is_owner() then raise exception 'This batch is finished'; end if;
  if t = '' or length(t) > 1500 then raise exception 'Write a note of up to 1500 characters'; end if;
  select full_name into who from public.hub_profiles where id = auth.uid();
  insert into public.prod_entries (plan_id, entry, by_id, by_name) values (p_plan, jsonb_build_object('type', 'note', 'text', t), auth.uid(), who) returning id into eid;
  perform public.prod_log('note_add', p.formula_id, p_plan, left(t, 200));
  return eid;
end $$;

-- the older routes now follow the same rule: only the assigned chemist (or an owner)
create or replace function public.prod_entry_add(p_plan uuid, p_entry jsonb) returns bigint language plpgsql security definer set search_path = public as $$
declare p public.prod_plans; who text; eid bigint;
begin
  select * into p from public.prod_plans where id = p_plan; if p.id is null then raise exception 'Batch not found'; end if;
  if not public.prod_op_ok(p) then raise exception 'This batch is not open for you'; end if;
  if p.status in ('cancelled') or (p.status = 'done' and not public.hub_is_owner()) or (p.status = 'planned') then raise exception 'Start the batch first'; end if;
  if jsonb_typeof(p_entry) <> 'object' or length(p_entry::text) > 30000 then raise exception 'The record is too large'; end if;
  select full_name into who from public.hub_profiles where id = auth.uid();
  insert into public.prod_entries (plan_id, entry, by_id, by_name) values (p_plan, p_entry, auth.uid(), who) returning id into eid;
  perform public.prod_log('entry_add', p.formula_id, p_plan, null);
  return eid;
end $$;

create or replace function public.prod_plan_status(p_plan uuid, p_status text) returns void language plpgsql security definer set search_path = public as $$
declare p public.prod_plans;
begin
  select * into p from public.prod_plans where id = p_plan for update; if p.id is null then raise exception 'Batch not found'; end if;
  if p_status = 'done' then raise exception 'Use Finish batch (it asks for the final readings)'; end if;
  if not public.prod_op_ok(p) then raise exception 'This batch is not open for you'; end if;
  if p_status = 'in_progress' and p.status = 'planned' and (public.hub_is_owner() or p.plan_date <= public.prod_today()) then
    update public.prod_plans set status = 'in_progress', started_at = now() where id = p_plan;
  else raise exception 'That change is not allowed'; end if;
  perform public.prod_log('plan_' || p_status, p.formula_id, p_plan, null);
end $$;

-- finishing a batch: final readings; unticked ingredients need a reason
create or replace function public.prod_batch_done(p_plan uuid, p_room_temp numeric, p_humidity numeric, p_ph numeric, p_batch_temp numeric default null, p_actual_kg numeric default null, p_reason text default null) returns jsonb language plpgsql security definer set search_path = public as $$
declare p public.prod_plans; f record; v record; missing int; who text; reason text := nullif(btrim(coalesce(p_reason, '')), ''); ph_out boolean;
begin
  select * into p from public.prod_plans where id = p_plan for update; if p.id is null then raise exception 'Batch not found'; end if;
  if not public.prod_op_ok(p) then raise exception 'This batch is not open for you'; end if;
  if p.status <> 'in_progress' then raise exception 'Only a batch that is running can be finished'; end if;
  if p_room_temp is null or p_room_temp < -10 or p_room_temp > 60 then raise exception 'Enter the room temperature (°C)'; end if;
  if p_humidity is null or p_humidity < 0 or p_humidity > 100 then raise exception 'Enter the humidity (0 to 100 percent)'; end if;
  if p_ph is null or p_ph < 0 or p_ph > 14 then raise exception 'Enter the final pH (0 to 14)'; end if;
  if p_batch_temp is not null and (p_batch_temp < -10 or p_batch_temp > 150) then raise exception 'Check the batch temperature'; end if;
  if p_actual_kg is not null and (p_actual_kg <= 0 or p_actual_kg > 100000) then raise exception 'Check the actual kg'; end if;
  select * into f from public.prod_formulas where id = p.formula_id; select * into v from public.prod_formula_versions where id = p.version_id;
  select count(*) into missing from jsonb_array_elements(v.lines) e left join public.prod_checks c on c.plan_id = p.id and c.sr = (e->>'sr')::int where c.dispensed_at is null or c.added_at is null;
  if missing > 0 and reason is null then raise exception '% ingredient(s) are not ticked as dispensed and added. Tick them, or write the reason', missing; end if;
  select full_name into who from public.hub_profiles where id = auth.uid();
  update public.prod_plans set status = 'done', finished_at = now(), room_temp = p_room_temp, humidity = p_humidity, final_ph = p_ph, batch_temp = p_batch_temp, actual_kg = p_actual_kg,
    done_exceptions = case when missing > 0 then left(reason, 500) end, done_by = auth.uid(), done_by_name = who where id = p_plan;
  ph_out := f.ph_min is not null and (p_ph < f.ph_min or p_ph > f.ph_max);
  perform public.prod_log('plan_done', p.formula_id, p_plan, 'pH ' || p_ph || ', room ' || p_room_temp || ' C, humidity ' || p_humidity || '%' || case when ph_out then ' (pH OUT OF RANGE)' else '' end || case when missing > 0 then '; not ticked: ' || missing || ' - ' || left(reason, 200) else '' end);
  insert into public.hub_notifications (user_id, kind, title, body, entity_type, entity_id, actor_name)
  select h.id, 'production_done', 'Batch finished: ' || f.name || ' · ' || p.batch_kg || ' kg' || case when ph_out then ' · pH out of range' else '' end,
    'Final pH ' || p_ph || ', room ' || p_room_temp || ' °C, humidity ' || p_humidity || ' %.' || case when missing > 0 then ' ' || missing || ' ingredient(s) not ticked: ' || left(reason, 120) else '' end, 'production', p_plan, who
  from public.hub_profiles h where h.status = 'approved' and h.role = 'owner' and h.id <> auth.uid();
  return jsonb_build_object('ph_out', ph_out, 'missing', missing);
end $$;

-- plan vs actual: the actual kg typed when finishing, else the old "output" entry
create or replace function public.prod_actual_report(p_from date, p_to date) returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.prod_planner() then raise exception 'Not allowed'; end if;
  if p_to - p_from > 92 then raise exception 'Choose at most 3 months'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'plan_date', p.plan_date, 'floor', p.floor, 'product', f.name, 'kind', f.kind, 'batch_no', p.batch_no, 'machine', m.name, 'planned_kg', p.batch_kg, 'status', p.status,
      'started_at', p.started_at, 'finished_at', p.finished_at,
      'output_kg', coalesce(p.actual_kg, (select (e.entry->>'kg')::numeric from public.prod_entries e where e.plan_id = p.id and e.entry->>'type' = 'output' order by e.id desc limit 1)),
      'downtime_min', coalesce((select sum(minutes) from public.prod_downtime d where d.plan_id = p.id), 0)) order by p.plan_date, p.floor, p.created_at)
    from public.prod_plans p join public.prod_formulas f on f.id = p.formula_id left join public.prod_machines m on m.id = p.machine_id
    where p.plan_date between p_from and p_to), '[]'::jsonb);
end $$;

revoke execute on function public.prod_store(), public.prod_op_ok(public.prod_plans), public.prod_store_ok(public.prod_plans) from public, anon, authenticated;
revoke execute on function public.prod_access_list(), public.prod_access_set(uuid,boolean,text), public.prod_formula_ph_get(uuid), public.prod_formula_ph(uuid,numeric,numeric), public.prod_assign(uuid,uuid,date,date,boolean), public.prod_assign_extend(uuid,int),
  public.prod_plan_list(date), public.prod_my_list(), public.prod_sheet_open(uuid), public.prod_check_set(uuid,int,text,boolean,numeric,text,text), public.prod_note_add(uuid,text), public.prod_entry_add(uuid,jsonb), public.prod_plan_status(uuid,text),
  public.prod_batch_done(uuid,numeric,numeric,numeric,numeric,numeric,text), public.prod_actual_report(date,date) from public, anon;
grant execute on function public.prod_access_list(), public.prod_access_set(uuid,boolean,text), public.prod_formula_ph_get(uuid), public.prod_formula_ph(uuid,numeric,numeric), public.prod_assign(uuid,uuid,date,date,boolean), public.prod_assign_extend(uuid,int),
  public.prod_plan_list(date), public.prod_my_list(), public.prod_sheet_open(uuid), public.prod_check_set(uuid,int,text,boolean,numeric,text,text), public.prod_note_add(uuid,text), public.prod_entry_add(uuid,jsonb), public.prod_plan_status(uuid,text),
  public.prod_batch_done(uuid,numeric,numeric,numeric,numeric,numeric,text), public.prod_actual_report(date,date) to authenticated;

-- the people named by Sanjiv (21 Dec): Store = Gurmeet Kaur, Shiv Sharma
update public.hub_profiles set production_store_access = true where status = 'approved' and (full_name ilike 'Gurmeet Kaur%' or full_name ilike 'Shiv Sharma%');
