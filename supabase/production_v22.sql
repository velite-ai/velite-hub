-- Velite Hub: Production v22 — traceability and reports (step 4).
-- * One batch, backwards and forwards: raw material lots -> bulk -> brands -> QC -> packing -> orders -> dispatch / export.
-- * One raw material lot, forwards: every batch it went into, and the batches that used the same raw material without a lot being written ("cannot be ruled out").
-- * Dispatch entries carry no batch number. A batch reaches an order through its packing job, or through a link a person makes (prod_batch_orders). Anything else is shown as not recorded, never guessed.
-- * Reports: yield and loss of bulks, bulks waiting, QC time, and how complete the lot numbers and order links are.
-- * Who sees what: as in the batch log. Raw materials with quantities, parties, invoices and pieces sent go to owners only; others get batch and product names, dates and counts.

create table if not exists public.prod_batch_orders (
  batch_id uuid not null references public.hub_batches(id), order_id uuid not null references public.tpo_orders(id), pieces int check (pieces is null or pieces > 0),
  by_id uuid, by_name text, at timestamptz not null default now(), primary key (batch_id, order_id));
create index if not exists prod_batch_orders_order on public.prod_batch_orders (order_id);
create index if not exists prod_pack_jobs_batch on public.prod_pack_jobs (hub_batch_id);
alter table public.prod_batch_orders enable row level security; revoke all on public.prod_batch_orders from anon, authenticated;

-- one box may hold several lots: "A12, B13" or "A12 + B13". A slash is part of many lot numbers and does not separate.
create or replace function public.prod_lot_has(p_field text, p_key text) returns boolean language sql immutable as $$
  select p_key <> '' and (public.hub_norm_batch(p_field) = p_key or exists (select 1 from regexp_split_to_table(coalesce(p_field, ''), '[,;&+\n]') x where public.hub_norm_batch(x) = p_key)) $$;

-- water is made in-house and has no purchased lot: it does not count as "lot missing"
create or replace function public.prod_is_water(t text) returns boolean language sql immutable as $$ select regexp_replace(lower(coalesce(t, '')), '[^a-z]', '', 'g') ~ '^(dm|ro|purified|distilled|sterile|demineralised|demineralized|deionised|deionized)*(water|aqua|aquawater|wateraqua)(ip|bp|usp)?$' $$;
-- internal: every weighing the store ticked
create or replace function public.prod_lot_uses() returns table (plan_id uuid, batch_id uuid, ingredient text, rm_id text, lot text, kg numeric, at timestamptz, by_name text, last_step boolean) language sql stable security definer set search_path = public as $$
  select p.id, null::uuid, e->>'ingredient', coalesce(s.canonical_id, e->>'rm_id'), nullif(btrim(k.lot), ''), k.dispensed_kg, k.dispensed_at, k.dispensed_by_name, false
    from public.prod_checks k join public.prod_plans p on p.id = k.plan_id and p.status <> 'cancelled' join public.prod_formula_versions v on v.id = p.version_id cross join lateral jsonb_array_elements(v.lines) e left join public.prod_rm_same s on s.rm_id = e->>'rm_id' where (e->>'sr')::int = k.sr and k.dispensed_at is not null
  union all
  select c.plan_id, c.hub_batch_id, e->>'ingredient', coalesce(s.canonical_id, e->>'rm_id'), nullif(btrim(k.lot), ''), k.dispensed_kg, k.dispensed_at, k.dispensed_by_name, true
    from public.prod_child_checks k join public.prod_children c on c.id = k.child_id and c.status <> 'cancelled' cross join lateral jsonb_array_elements(c.extras) e left join public.prod_rm_same s on s.rm_id = e->>'rm_id' where (e->>'sr')::int = k.sr and k.dispensed_at is not null $$;

-- internal: the orders of these batches, with what was sent
create or replace function public.prod_batch_orders_json(p_ids uuid[]) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare ow boolean := public.hub_is_owner();
begin
  return coalesce((select jsonb_agg(jsonb_build_object('batch_id', l.batch_id, 'batch_no', h.batch_no, 'order_id', o.id, 'how', l.how, 'by', l.by_name, 'brand', o.brand_name, 'pack', o.pack_size, 'order_date', o.order_date, 'closed', o.order_status = 'Closed' or o.batch_status = 'Order Closed', 'pieces', case when ow then l.pieces end,
      'party', case when ow then o.company_name end, 'qty', case when ow then o.qty end, 'invoice', case when ow then o.invoice_no end,
      'sent', coalesce(d.sent, case when o.dispatch_date is not null then jsonb_build_array(jsonb_build_object('date', o.dispatch_date, 'units', case when ow then o.dispatched_qty end, 'transporter', case when ow then o.transporter end, 'lr', case when ow then o.lr_no end)) end, '[]'::jsonb)) order by h.batch_no, o.order_date)
    from (select x.batch_id, x.order_id, string_agg(distinct x.how, '+') how, max(x.pieces) pieces, max(x.by_name) by_name from (
        select j.hub_batch_id batch_id, j.tpo_order_id order_id, 'packing' how, null::int pieces, null::text by_name from public.prod_pack_jobs j where j.hub_batch_id = any(p_ids) and j.tpo_order_id is not null and j.status <> 'cancelled'
        union all select b.batch_id, b.order_id, 'person', b.pieces, b.by_name from public.prod_batch_orders b where b.batch_id = any(p_ids)) x group by 1, 2) l
    join public.hub_batches h on h.id = l.batch_id join public.tpo_orders o on o.id = l.order_id and o.deleted_at is null
    left join lateral (select jsonb_agg(jsonb_build_object('date', e.dispatched_on, 'cases', case when ow then coalesce(eo.cases, e.cases) end, 'units', case when ow then coalesce(eo.units, e.units) end, 'transporter', case when ow then e.transporter end, 'lr', case when ow then e.lr_no end) order by e.dispatched_on) sent
      from public.dispatch_entries e left join public.dispatch_entry_orders eo on eo.entry_id = e.id and eo.order_id = o.id where e.cancelled_at is null and e.dispatched_on is not null and (e.tpo_order_id = o.id or eo.order_id = o.id)) d on true), '[]'::jsonb);
end $$;

create or replace function public.prod_trace_batch(p_id uuid, p_src text) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare ow boolean := public.hub_is_owner(); pl public.prod_plans; mo record; h record; v_ids uuid[]; raw jsonb; n_all int; n_disp int; n_lot int; n_need int;
begin
  if not public.prod_log_ok() then raise exception 'You cannot see the batch log'; end if;
  if p_src = 'batch' then
    select * into h from public.hub_batches where id = p_id and deleted_at is null; if h.id is null then raise exception 'Batch not found'; end if;
    v_ids := array[p_id];
    if h.bulk_plan_id is not null then select * into pl from public.prod_plans where id = h.bulk_plan_id;
    else select * into pl from public.prod_plans where hub_batch_id = p_id and status <> 'cancelled' order by created_at desc limit 1; end if;
  else
    select * into pl from public.prod_plans where id = p_id and status <> 'cancelled'; if pl.id is null then raise exception 'Batch not found'; end if;
    select coalesce(array_agg(id), '{}') into v_ids from public.hub_batches where deleted_at is null and (bulk_plan_id = p_id or id = pl.hub_batch_id);
  end if;
  select * into mo from public.prod_mothers where plan_id = pl.id;
  if pl.id is not null then
    select jsonb_array_length(lines) into n_all from public.prod_formula_versions where id = pl.version_id;
    n_all := n_all + coalesce((select sum(jsonb_array_length(extras)) from public.prod_children where plan_id = pl.id and status <> 'cancelled' and hub_batch_id = any(v_ids)), 0);
    select count(*), count(u.lot), count(*) filter (where u.lot is null and not public.prod_is_water(u.ingredient)) into n_disp, n_lot, n_need from public.prod_lot_uses() u where u.plan_id = pl.id and (u.batch_id is null or u.batch_id = any(v_ids));
    if ow then
      select jsonb_agg(jsonb_build_object('ingredient', u.ingredient, 'rm_id', u.rm_id, 'lot', u.lot, 'kg', u.kg, 'at', u.at, 'by', u.by_name, 'last', u.last_step, 'batch_no', b.batch_no,
          'qc', case when u.lot is not null then (select jsonb_agg(public.prod_qc_json(q) || jsonb_build_object('item', q.item_name, 'lot', q.batch_no, 'supplier', q.supplier, 'bill', q.bill_no) order by q.entry_date desc) from public.hub_qc_releases q where q.stage = 'raw' and q.deleted_at is null and public.prod_lot_has(u.lot, public.hub_norm_batch(q.batch_no))) end) order by u.last_step, u.at)
        into raw from public.prod_lot_uses() u left join public.hub_batches b on b.id = u.batch_id where u.plan_id = pl.id and (u.batch_id is null or u.batch_id = any(v_ids));
    end if;
  end if;
  return jsonb_build_object('owner', ow, 'can_link', public.prod_planner() or public.hub_can_batch_edit(), 'src', p_src,
    'made', case when pl.id is not null then jsonb_build_object('status', pl.status, 'plan_date', pl.plan_date, 'started_at', pl.started_at, 'finished_at', pl.finished_at, 'chemist', pl.done_by_name, 'machine', (select name from public.prod_machines where id = pl.machine_id), 'floor', pl.floor, 'final_ph', pl.final_ph, 'exceptions', case when ow then pl.done_exceptions end,
      'is_bulk', mo.plan_id is not null, 'bulk_no', mo.batch_no, 'ingredients', n_all, 'dispensed', n_disp, 'with_lot', n_lot, 'no_lot', n_need) end,
    'raw', raw, 'bulk_qc', case when mo.qc_id is not null then (select public.prod_qc_json(q) from public.hub_qc_releases q where q.id = mo.qc_id and q.deleted_at is null) end,
    'batches', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'batch_no', b.batch_no, 'product', b.product_name, 'mfg', b.mfg, 'exp', b.exp, 'status', b.status, 'pieces', case when ow then b.pieces end, 'filled_at', c.filled_at, 'filled_by', c.filled_by_name,
        'qc', (select public.prod_qc_json(q) from public.hub_qc_releases q where q.batch_id = b.id and q.stage = 'fp' and q.deleted_at is null order by q.created_at desc limit 1)) order by b.batch_no)
      from public.hub_batches b left join public.prod_children c on c.hub_batch_id = b.id where b.id = any(v_ids)), '[]'::jsonb),
    'packing', coalesce((select jsonb_agg(jsonb_build_object('batch_id', j.hub_batch_id, 'batch_no', b.batch_no, 'date', j.job_date, 'pack', j.pack_text, 'status', j.status, 'finished_at', j.finished_at, 'order', j.tpo_order_id is not null,
        'filled', case when ow then (select sum(qty) from public.prod_pack_entries e where e.job_id = j.id and e.kind = 'filled') end, 'packed', case when ow then (select sum(qty) from public.prod_pack_entries e where e.job_id = j.id and e.kind = 'packed') end, 'rejected', case when ow then (select sum(qty) from public.prod_pack_entries e where e.job_id = j.id and e.kind = 'rejected') end) order by j.job_date)
      from public.prod_pack_jobs j join public.hub_batches b on b.id = j.hub_batch_id where j.hub_batch_id = any(v_ids) and j.status <> 'cancelled'), '[]'::jsonb),
    'orders', public.prod_batch_orders_json(v_ids),
    'exports', coalesce((select jsonb_agg(jsonb_build_object('batch_no', l.batch_no, 'country', s.country, 'status', s.status, 'invoice', case when ow then s.invoice_no end, 'date', s.invoice_date, 'qty', case when ow then l.qty end) order by s.invoice_date) from public.exp_shipment_lines l join public.exp_shipments s on s.id = l.shipment_id and s.deleted_at is null where l.batch_id = any(v_ids)), '[]'::jsonb));
end $$;

-- ── linking a batch to an order by hand ──────────────────────────────────
create or replace function public.prod_batch_order_find(p_batch uuid, p_q text default null) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare ow boolean := public.hub_is_owner(); h record; k text; v_q text := lower(btrim(coalesce(p_q, '')));
begin
  if not (public.prod_planner() or public.hub_can_batch_edit()) then raise exception 'You cannot link orders'; end if;
  select * into h from public.hub_batches where id = p_batch and deleted_at is null; if h.id is null then raise exception 'Batch not found'; end if;
  k := public.prod_product_key(public.prod_base_product(h.product_name));
  return coalesce((select jsonb_agg(x.j order by x.d desc nulls last) from (select o.order_date d, jsonb_build_object('id', o.id, 'brand', o.brand_name, 'pack', o.pack_size, 'order_date', o.order_date, 'sent', o.dispatch_date, 'same', public.prod_product_key(public.prod_base_product(o.brand_name)) = k, 'party', case when ow then o.company_name end, 'qty', case when ow then o.qty end) j
    from public.tpo_orders o where o.deleted_at is null and coalesce(o.order_status, '') <> 'Cancelled' and case when length(v_q) >= 3 then strpos(lower(coalesce(o.brand_name, '')), v_q) > 0 or (ow and strpos(lower(coalesce(o.company_name, '')), v_q) > 0) else k <> '' and public.prod_product_key(public.prod_base_product(o.brand_name)) = k end
      and not exists (select 1 from public.prod_batch_orders b where b.batch_id = p_batch and b.order_id = o.id) and not exists (select 1 from public.prod_pack_jobs j where j.hub_batch_id = p_batch and j.tpo_order_id = o.id and j.status <> 'cancelled')
    order by o.order_date desc nulls last limit 30) x), '[]'::jsonb);
end $$;
create or replace function public.prod_batch_order_set(p_batch uuid, p_order uuid, p_pieces int default null) returns void language plpgsql security definer set search_path = public as $$
declare h record; o record; who text;
begin
  if not (public.prod_planner() or public.hub_can_batch_edit()) then raise exception 'You cannot link orders'; end if;
  select * into h from public.hub_batches where id = p_batch and deleted_at is null; if h.id is null then raise exception 'Batch not found'; end if;
  select * into o from public.tpo_orders where id = p_order and deleted_at is null; if o.id is null then raise exception 'Order not found'; end if;
  if p_pieces is not null and p_pieces <= 0 then raise exception 'Check the pieces'; end if;
  select full_name into who from public.hub_profiles where id = auth.uid();
  insert into public.prod_batch_orders (batch_id, order_id, pieces, by_id, by_name) values (p_batch, p_order, p_pieces, auth.uid(), who) on conflict (batch_id, order_id) do update set pieces = excluded.pieces, by_id = excluded.by_id, by_name = excluded.by_name, at = now();
  perform public.prod_log('batch_order_link', null, null, h.batch_no || ' ' || h.product_name || ' -> order ' || coalesce(o.brand_name, '') || ' of ' || coalesce(to_char(o.order_date, 'DD/MM/YYYY'), 'no date') || coalesce(', ' || p_pieces || ' pcs', ''));
end $$;
create or replace function public.prod_batch_order_clear(p_batch uuid, p_order uuid, p_reason text) returns void language plpgsql security definer set search_path = public as $$
begin
  if not (public.prod_planner() or public.hub_can_batch_edit()) then raise exception 'You cannot link orders'; end if;
  if length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'Give a reason'; end if;
  delete from public.prod_batch_orders where batch_id = p_batch and order_id = p_order; if not found then raise exception 'That link was not made by a person'; end if;
  perform public.prod_log('batch_order_unlink', null, null, (select h.batch_no || ' ' || h.product_name from public.hub_batches h where h.id = p_batch) || ' -/- order ' || (select coalesce(o.brand_name, '') || ' of ' || coalesce(to_char(o.order_date, 'DD/MM/YYYY'), 'no date') from public.tpo_orders o where o.id = p_order) || ' · ' || btrim(p_reason));
end $$;

-- ── one raw material lot ─────────────────────────────────────────────────
create or replace function public.prod_trace_lot(p_lot text) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare ow boolean := public.hub_is_owner(); qv boolean := public.hub_can_qc(); k text := public.hub_norm_batch(p_lot); v_rms text[]; res jsonb;
begin
  if not public.prod_log_ok() then raise exception 'You cannot see the batch log'; end if;
  if length(k) < 2 or length(p_lot) > 60 then raise exception 'Type the whole lot number'; end if;
  with u as materialized (select * from public.prod_lot_uses()),
  hit as materialized (select * from u where public.prod_lot_has(u.lot, k)),
  r as (select array_agg(distinct rm_id) ids from hit),
  cand as (select hit.*, true certain from hit union all select u.*, false from u, r where u.lot is null and u.rm_id = any(r.ids)),
  -- a lot in the bulk is in every brand of the bulk; a lot added at the last step is in that brand only
  b as (select coalesce(h.id, c.plan_id) id, case when h.id is not null then 'batch' when m.plan_id is not null then 'bulk' else 'production' end src, coalesce(h.firm_id, m.firm_id, f.firm_id) firm, coalesce(h.batch_no, m.batch_no, p.batch_no) batch_no, coalesce(h.product_name, f.name) product, coalesce(h.mfg, m.mfg, date_trunc('month', p.plan_date)::date) mfg, coalesce(h.status, case p.status when 'done' then 'made' else 'planned' end) status, h.pieces,
      c.certain, c.ingredient, c.kg, c.at, m.batch_no bulk_no
    from cand c join public.prod_plans p on p.id = c.plan_id join public.prod_formulas f on f.id = p.formula_id left join public.prod_mothers m on m.plan_id = p.id
    left join public.hub_batches h on h.deleted_at is null and case when c.batch_id is not null then h.id = c.batch_id when m.plan_id is not null then h.bulk_plan_id = p.id else h.id = p.hub_batch_id end),
  g as (select id, src, firm, batch_no, product, mfg, status, pieces, bulk_no, bool_or(certain) certain, string_agg(distinct ingredient, ', ') filter (where certain) ing, string_agg(distinct ingredient, ', ') ing_all, sum(kg) filter (where certain) kg, min(at) at from b group by 1, 2, 3, 4, 5, 6, 7, 8, 9)
  select jsonb_build_object('owner', ow, 'lot', btrim(p_lot), 'used', (select count(*) from hit),
    'qc', coalesce((select jsonb_agg(public.prod_qc_json(q) || jsonb_build_object('item', q.item_name, 'firm', q.firm_id, 'lot', q.batch_no, 'supplier', case when ow or qv then q.supplier end, 'bill', case when ow or qv then q.bill_no end, 'qty', case when ow or qv then q.qty end) order by q.entry_date desc) from public.hub_qc_releases q where q.stage = 'raw' and q.deleted_at is null and public.hub_norm_batch(q.batch_no) = k), '[]'::jsonb),
    'similar', coalesce((select jsonb_agg(distinct x.lot) from (select u.lot from u where length(k) >= 3 and not public.prod_lot_has(u.lot, k) and strpos(public.hub_norm_batch(u.lot), k) > 0 union select q.batch_no from public.hub_qc_releases q where length(k) >= 3 and q.stage = 'raw' and q.deleted_at is null and public.hub_norm_batch(q.batch_no) <> k and strpos(public.hub_norm_batch(q.batch_no), k) > 0 limit 10) x), '[]'::jsonb),
    'batches', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'src', src, 'firm', firm, 'batch_no', batch_no, 'bulk_no', bulk_no, 'product', product, 'mfg', mfg, 'status', status, 'certain', certain, 'ingredient', coalesce(ing, ing_all), 'at', at)
        || case when ow then jsonb_build_object('pieces', pieces, 'kg', kg, 'orders', case when src = 'batch' then public.prod_batch_orders_json(array[id]) else '[]'::jsonb end) else '{}'::jsonb end order by certain desc, mfg desc, batch_no) from (select * from g order by certain desc, mfg desc, batch_no limit 2000) z), '[]'::jsonb),
    'certain', (select count(*) from g where certain), 'maybe', (select count(*) from g where not certain)) into res;
  return res;
end $$;

-- the recall list as a file: owners only, and recorded
create or replace function public.prod_trace_lot_export(p_lot text) returns jsonb language plpgsql security definer set search_path = public as $$
declare r jsonb;
begin
  if not public.hub_is_owner() then raise exception 'Only an owner can download a recall list'; end if;
  r := public.prod_trace_lot(p_lot);
  perform public.prod_log('recall_export', null, null, 'lot ' || (r->>'lot') || ' · ' || (r->>'certain') || ' batches with the lot, ' || (r->>'maybe') || ' possible');
  return r;
end $$;

-- lots of raw materials entered in QC Release, offered while dispensing
create or replace function public.prod_lot_list() returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not (public.prod_store() or public.prod_planner()) then raise exception 'Not allowed'; end if;
  return coalesce((select jsonb_agg(public.prod_qc_json(q) || jsonb_build_object('item', q.item_name, 'lot', btrim(q.batch_no), 'firm', q.firm_id) order by q.entry_date desc) from (select * from public.hub_qc_releases where stage = 'raw' and deleted_at is null and btrim(coalesce(batch_no, '')) <> '' and entry_date > public.prod_today() - 1100 order by entry_date desc limit 1500) q), '[]'::jsonb);
end $$;

-- ── reports ──────────────────────────────────────────────────────────────
create or replace function public.prod_reports(p_from date, p_to date) returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.prod_planner() then raise exception 'Not allowed'; end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 800 then raise exception 'Choose the dates (at most two years)'; end if;
  return (with m as materialized (
      select mo.*, p.batch_kg, p.actual_kg, p.finished_at, (p.finished_at at time zone 'Asia/Kolkata')::date done_on, f.name, f.approval_no, f.hold_days,
        coalesce((select sum(c.bulk_kg) from public.prod_children c where c.plan_id = p.id and c.status = 'filled'), 0) filled, (select count(*) from public.prod_children c where c.plan_id = p.id and c.status = 'planned') to_fill
      from public.prod_mothers mo join public.prod_plans p on p.id = mo.plan_id join public.prod_formulas f on f.id = p.formula_id where p.status = 'done'),
    q as materialized (select stage, firm_id, sampling_date, qc_release_date - sampling_date qd, case when stage = 'fp' then coalesce(final_release_date, greatest(qc_release_date, micro_release_date)) else coalesce(final_release_date, qc_release_date) end - sampling_date td
      from public.hub_qc_releases where deleted_at is null and stage in ('raw','bulk','fp') and sampling_date between p_from and p_to),
    u as materialized (select * from public.prod_lot_uses() x where not public.prod_is_water(x.ingredient) and (x.at at time zone 'Asia/Kolkata')::date between p_from and p_to),
    b as materialized (select h.id from public.hub_batches h where h.deleted_at is null and h.status = 'made' and h.mfg between date_trunc('month', p_from)::date and p_to)
    select jsonb_build_object(
      'bulks', coalesce((select jsonb_agg(jsonb_build_object('plan_id', plan_id, 'firm', firm_id, 'batch_no', batch_no, 'name', name, 'approval_no', approval_no, 'done_on', done_on, 'planned', batch_kg, 'made', actual_kg, 'filled', filled, 'samples', samples_kg, 'loss', loss_kg, 'closed', closed_at is not null, 'note', balance_note) order by done_on desc, batch_no) from m where done_on between p_from and p_to), '[]'::jsonb),
      'waiting', coalesce((select jsonb_agg(jsonb_build_object('plan_id', plan_id, 'firm', firm_id, 'batch_no', batch_no, 'name', name, 'done_on', done_on, 'days', public.prod_today() - done_on, 'hold_days', hold_days, 'to_fill', to_fill, 'balance', round(actual_kg - filled - samples_kg - loss_kg, 3)) order by done_on) from m where closed_at is null), '[]'::jsonb),
      'qc', coalesce((select jsonb_agg(x order by x->>'stage', x->>'firm') from (select jsonb_build_object('stage', stage, 'firm', coalesce(firm_id, ''), 'sampled', count(*), 'done', count(*) filter (where td between 0 and 90), 'qc_days', percentile_cont(0.5) within group (order by qd) filter (where qd between 0 and 90), 'days', percentile_cont(0.5) within group (order by td) filter (where td between 0 and 90), 'slow', percentile_disc(0.9) within group (order by td) filter (where td between 0 and 90)) x from q group by stage, firm_id) z), '[]'::jsonb),
      'lots', jsonb_build_object('dispensed', (select count(*) from u), 'with_lot', (select count(lot) from u), 'missing', coalesce((select jsonb_agg(jsonb_build_object('name', name, 'n', n) order by n desc, name) from (select max(ingredient) name, count(*) n from u where lot is null group by rm_id order by 2 desc limit 10) z), '[]'::jsonb)),
      'links', jsonb_build_object('batches', (select count(*) from b), 'linked', (select count(*) from b where exists (select 1 from public.prod_batch_orders o where o.batch_id = b.id) or exists (select 1 from public.prod_pack_jobs j where j.hub_batch_id = b.id and j.tpo_order_id is not null and j.status <> 'cancelled') or exists (select 1 from public.exp_shipment_lines l join public.exp_shipments s on s.id = l.shipment_id and s.deleted_at is null where l.batch_id = b.id)))));
end $$;

do $$ declare r record; begin
  for r in select p.oid::regprocedure f, p.proname n from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('prod_is_water','prod_lot_has','prod_lot_uses','prod_batch_orders_json','prod_trace_batch','prod_batch_order_find','prod_batch_order_set','prod_batch_order_clear','prod_trace_lot','prod_trace_lot_export','prod_lot_list','prod_reports') loop
    execute format('revoke execute on function %s from public, anon, authenticated', r.f);
    if r.n not in ('prod_is_water','prod_lot_has','prod_lot_uses','prod_batch_orders_json') then execute format('grant execute on function %s to authenticated', r.f); end if;
  end loop; end $$;
