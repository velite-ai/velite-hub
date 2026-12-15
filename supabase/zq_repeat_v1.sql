-- Repeat quotes: Ambika / Aishwarya (preparers) apply for the approval of a quote for an EXISTING party at its EXISTING rate;
-- an owner (or quotes approver) approves it in one step, seeing the approval number, formula and cost check. Everything is recorded in zq_events.
alter table public.zq_requests add column if not exists kind text not null default 'normal';
alter table public.zq_request_lines add column if not exists slip jsonb;           -- what the order slip says (composition, bottle/tube, label, special instruction, slip rate)
alter table public.zq_request_lines add column if not exists proposed_price numeric; -- the locked rate taken by the server from the last approved quote
alter table public.zq_request_lines add column if not exists source jsonb;           -- which earlier quote the rate came from (quote_no, date, origin, line id)

-- What a preparer may see: the last approved rate, whether the approval number is in the master, the usual pack, and label stock. Never costs.
create or replace function public.zq_repeat_lookup(p_party uuid, p_product text, p_approval text default null, p_label text default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare src jsonb; ap jsonb; com jsonb; lab jsonb; a text := nullif(btrim(coalesce(p_approval,'')), ''); pn text := lower(btrim(coalesce(p_product,'')));
begin
  if not public.hub_can_quotes() then raise exception 'No access to Quotes'; end if;
  select jsonb_build_object('origin','hub','quote_no',r.quote_no,'date',coalesce(r.approved_at::date, r.quote_date),'price',lp.price,'line_id',l.id,'pack_size',l.pack_size,'approval_no',l.approval_no,'formula',l.formula_code)
    into src from public.zq_requests r join public.zq_request_lines l on l.request_id = r.id join public.zq_line_prices lp on lp.line_id = l.id
    where r.party_id = p_party and r.status in ('approved','sent','accepted') and lp.price > 0
      and ((a is not null and l.approval_no = a) or lower(btrim(l.product_name)) = pn)
    order by r.approved_at desc nulls last limit 1;
  if src is null then
    select jsonb_build_object('origin','zoho','quote_no',q.quote_number,'date',z.quote_date,'price',q.price,'pack_size',q.pack_size)
      into src from public.zq_quote_lines q join public.zq_quotes z on z.quote_number = q.quote_number
      where z.party_id = p_party and q.price > 0 and lower(btrim(q.item_name)) = pn order by z.quote_date desc nulls last limit 1;
  end if;
  if a is not null then
    select jsonb_build_object('found', true, 'cosmetic', coalesce(t.cosmetic_name, b.cosmetic_name), 'products', coalesce(t.product_names, b.product_name), 'active', coalesce(t.is_active, true), 'formula', b.formula_code)
      into ap from (select 1) x left join (select * from public.tpo_approvals where approval_number = a limit 1) t on true left join (select * from public.bom_approvals where approval_no = a limit 1) b on true
      where t.approval_number is not null or b.approval_no is not null;
    select jsonb_build_object('primary_pack', c.primary_pack, 'rate', c.rate_per_unit_ex_gst, 'notes', c.rate_notes)
      into com from public.tpo_commercials c where c.party_id = p_party and c.is_active and c.approval_no = a order by c.updated_at desc nulls last limit 1;
  end if;
  if nullif(btrim(coalesce(p_label,'')),'') is not null then
    select coalesce(jsonb_agg(jsonb_build_object('name', m.material_name, 'stock', m.stock_qty)), '[]'::jsonb) into lab
      from (select material_name, stock_qty from public.tpo_packing_materials where is_active and material_name ilike '%' || btrim(p_label) || '%' order by material_name limit 5) m;
  end if;
  return jsonb_build_object('source', src, 'approval', coalesce(ap, jsonb_build_object('found', false)), 'commercial', com, 'labels', coalesce(lab, '[]'::jsonb));
end $$;
revoke all on function public.zq_repeat_lookup(uuid, text, text, text) from public, anon; grant execute on function public.zq_repeat_lookup(uuid, text, text, text) to authenticated;

-- The preparer applies. The server finds the rate again (the screen cannot set it) and refuses an old rate or an unknown party / approval.
create or replace function public.zq_apply_repeat(p_head jsonb, p_lines jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare me text := public.hub_my_name(); rid uuid; x jsonb; i int := 0; lk jsonb; pid uuid := nullif(p_head->>'party_id','')::uuid; pr numeric; src jsonb; d date; a record; ln int;
begin
  if not public.hub_can_quotes() then raise exception 'No access to Quotes'; end if;
  if pid is null or not exists (select 1 from public.tpo_parties where id = pid) then raise exception 'Choose an existing party'; end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then raise exception 'Add at least one product'; end if;
  insert into public.zq_requests(kind, company_id, party_id, contact_id, customer_name, contact_person, company_line, city, state, country, email, phone, include_printed, note_id, note_text, terms, remarks)
  values ('repeat', nullif(p_head->>'company_id','')::uuid, pid, nullif(p_head->>'contact_id',''), p_head->>'customer_name', p_head->>'contact_person', p_head->>'company_line', p_head->>'city', p_head->>'state', p_head->>'country', p_head->>'email', p_head->>'phone',
          coalesce((p_head->>'include_printed')::boolean, false), nullif(p_head->>'note_id','')::uuid, p_head->>'note_text', coalesce(p_head->'terms','[]'::jsonb), p_head->>'remarks') returning id into rid;
  for x in select * from jsonb_array_elements(p_lines) loop
    i := i + 1;
    lk := public.zq_repeat_lookup(pid, x->>'product_name', x->>'approval_no', null); src := lk->'source';
    if src is null or jsonb_typeof(src) = 'null' then raise exception 'Line %: no earlier approved rate for this party and product. Use New quote instead.', i; end if;
    d := (src->>'date')::date;
    -- a rate older than 90 days is allowed but the approver sees a warning
    if d is null then raise exception 'Line %: the last rate has no date. Use New quote instead.', i; end if;
    if nullif(btrim(coalesce(x->>'approval_no','')),'') is not null and not coalesce((lk->'approval'->>'found')::boolean, false) then raise exception 'Line %: approval number % is not in the approvals list', i, x->>'approval_no'; end if;
    if nullif(x->>'qty','') is null or (x->>'qty')::numeric <= 0 then raise exception 'Line %: enter the quantity', i; end if;
    pr := (src->>'price')::numeric;
    insert into public.zq_request_lines(request_id, line_no, approval_no, formula_code, product_name, description, pack_size, qty, packaging, proposed_price, source, slip)
    values (rid, i, nullif(btrim(coalesce(x->>'approval_no','')),''), coalesce(nullif(x->>'formula_code',''), src->>'formula', lk->'approval'->>'formula'), x->>'product_name', nullif(x->>'description',''), nullif(x->>'pack_size',''), (x->>'qty')::numeric,
            coalesce(x->'packaging','[]'::jsonb), pr, src, coalesce(x->'slip','{}'::jsonb));
  end loop;
  insert into public.zq_events(request_id, kind, detail, by_name) values (rid, 'repeat_applied', jsonb_build_object('lines', i), me);
  for a in select p.id from public.hub_profiles p where p.status = 'approved' and (p.role = 'owner' or p.quotes_admin) and p.id is distinct from auth.uid() loop
    insert into public.hub_notifications(user_id, kind, title, body, entity_type, entity_id, actor_name)
    values (a.id, 'quote', 'Repeat quote to approve', coalesce(p_head->>'customer_name','') || ' - ' || i || ' product(s), at the last approved rate', 'quote', rid, me);
  end loop;
  return rid;
end $$;
revoke all on function public.zq_apply_repeat(jsonb, jsonb) from public, anon; grant execute on function public.zq_apply_repeat(jsonb, jsonb) to authenticated;

-- The approver approves a repeat request at the locked rate. The last build-up is copied to the new quote line (so costs stay on file).
create or replace function public.zq_approve_repeat(p_request uuid, p_valid_days integer default 15, p_note text default null, p_checks jsonb default null)
returns text language plpgsql security definer set search_path = public as $$
declare r public.zq_requests; l record; me text := public.hub_my_name(); no text; vd int := greatest(1, least(coalesce(p_valid_days, 15), 365)); n int := 0; sl uuid; c record;
begin
  if not public.hub_can_quotes_admin() then raise exception 'Only a quote approver can approve'; end if;
  select * into r from public.zq_requests where id = p_request for update;
  if not found then raise exception 'Request not found'; end if;
  if r.kind <> 'repeat' then raise exception 'This is not a repeat quote'; end if;
  if r.status <> 'requested' then raise exception 'This request is already %', r.status; end if;
  if r.created_by = auth.uid() then raise exception 'You cannot approve your own request'; end if;
  for l in select * from public.zq_request_lines where request_id = p_request order by line_no loop
    if l.proposed_price is null or l.proposed_price <= 0 then raise exception 'Line % has no rate', l.line_no; end if;
    insert into public.zq_line_prices(line_id, request_id, price, note, set_by) values (l.id, p_request, l.proposed_price, 'Repeat of ' || coalesce(l.source->>'quote_no', 'earlier quote'), me)
      on conflict (line_id) do update set price = excluded.price, note = excluded.note, set_by = excluded.set_by, set_at = now();
    sl := nullif(l.source->>'line_id','')::uuid;
    select cost_pc, build into c from public.zq_line_costs where line_id = sl;
    if found then insert into public.zq_line_costs(line_id, request_id, cost_pc, build) values (l.id, p_request, c.cost_pc, c.build) on conflict (line_id) do update set cost_pc = excluded.cost_pc, build = excluded.build, set_at = now(); end if;
    n := n + 1;
  end loop;
  if n = 0 then raise exception 'This request has no products'; end if;
  no := 'QT-' || lpad(nextval('public.zq_quote_seq')::text, 6, '0');
  update public.zq_requests set status = 'approved', quote_no = no, quote_date = current_date, valid_days = vd, approved_by = me, approved_at = now(),
    terms = coalesce((select jsonb_agg(case when t.v ~* 'validity of this quotation is [0-9]+ days' then to_jsonb(regexp_replace(t.v, 'validity of this quotation is [0-9]+ days', 'validity of this quotation is ' || vd || ' days', 'i')) else to_jsonb(t.v) end order by t.o)
                      from jsonb_array_elements_text(case when jsonb_typeof(terms) = 'array' then terms else '[]'::jsonb end) with ordinality as t(v, o)), terms)
    where id = p_request;
  insert into public.zq_events(request_id, kind, detail, by_name) values (p_request, 'repeat_approved', jsonb_build_object('quote_no', no, 'note', p_note, 'checks', p_checks), me);
  insert into public.zq_events(request_id, kind, detail, by_name) values (p_request, 'approved', jsonb_build_object('quote_no', no), me);
  if r.created_by is not null then insert into public.hub_notifications(user_id, kind, title, body, entity_type, entity_id, actor_name) values (r.created_by, 'quote', 'Repeat quote approved', no || ' - ' || r.customer_name, 'quote', p_request, me); end if;
  return no;
end $$;
revoke all on function public.zq_approve_repeat(uuid, integer, text, jsonb) from public, anon; grant execute on function public.zq_approve_repeat(uuid, integer, text, jsonb) to authenticated;

create or replace function public.zq_return_repeat(p_request uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare r public.zq_requests; me text := public.hub_my_name();
begin
  if not public.hub_can_quotes_admin() then raise exception 'Only a quote approver can return a request'; end if;
  if coalesce(btrim(p_reason), '') = '' then raise exception 'Please give the reason'; end if;
  select * into r from public.zq_requests where id = p_request for update;
  if not found or r.kind <> 'repeat' or r.status <> 'requested' then raise exception 'This request cannot be returned'; end if;
  update public.zq_requests set status = 'cancelled', outcome_reason = 'Returned: ' || p_reason, closed_at = now() where id = p_request;
  insert into public.zq_events(request_id, kind, detail, by_name) values (p_request, 'repeat_returned', jsonb_build_object('reason', p_reason), me);
  if r.created_by is not null then insert into public.hub_notifications(user_id, kind, title, body, entity_type, entity_id, actor_name) values (r.created_by, 'quote', 'Repeat quote returned', r.customer_name || ': ' || p_reason, 'quote', p_request, me); end if;
end $$;
revoke all on function public.zq_return_repeat(uuid, text) from public, anon; grant execute on function public.zq_return_repeat(uuid, text) to authenticated;

-- (zq_repeat_master_v1, applied live) zq_party_products(p_party): the party's products from the Third-Party master (name, approval, pack size, bottle, shipper, rate, composition, instruction),
-- and zq_repeat_lookup now falls back to the party master rate (tpo_commercials) when no earlier quote exists, and matches the usual bottle by product name as well as approval.
-- (zq_repeat_bom_rate_v1, applied live) zq_repeat_lookup(p_party, p_product, p_approval, p_label, p_formula): the rate is now, in order: (1) the BOM sell price of the chosen formula (bom_formula_prices),
-- (2) the last approved quote for the party and product, (3) the rate in the party master. It also returns `formulas`: the formulas tagged with the approval and their sell price (no costs).
-- zq_apply_repeat passes the line's formula_code to it, so the server fixes the rate itself.
