-- Repeat quote for a product that has no BOM rate yet.
-- The preparer may still apply, ticking "no BOM rate: owners decide". The owner chooses, not the preparer:
-- The line is saved without a rate (source.origin = 'bom_needed' | 'manual'); an approver then
--   * prices it by hand when approving (reason required, as for any revised rate), or
--   * creates the BOM in the BOM app and presses "Check BOM again" (zq_recheck_bom) to pull the BOM rate in.

create or replace function public.zq_apply_repeat(p_head jsonb, p_lines jsonb)
 returns uuid language plpgsql security definer set search_path to 'public' as $function$
declare me text := public.hub_my_name(); rid uuid; x jsonb; i int := 0; lk jsonb; pid uuid := nullif(p_head->>'party_id','')::uuid; pr numeric; src jsonb; d date; a record;
  md text; nopr int := 0;
begin
  if not public.hub_can_quotes() then raise exception 'No access to Quotes'; end if;
  if pid is null or not exists (select 1 from public.tpo_parties where id = pid) then raise exception 'Choose an existing party'; end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then raise exception 'Add at least one product'; end if;
  insert into public.zq_requests(kind, company_id, party_id, contact_id, customer_name, contact_person, company_line, city, state, country, email, phone, include_printed, note_id, note_text, terms, remarks)
  values ('repeat', coalesce(nullif(p_head->>'company_id','')::uuid, (select c.id from public.zq_companies c where c.is_active order by c.sort limit 1)), pid, nullif(p_head->>'contact_id',''), p_head->>'customer_name', p_head->>'contact_person', p_head->>'company_line', p_head->>'city', p_head->>'state', p_head->>'country', p_head->>'email', p_head->>'phone',
          coalesce((p_head->>'include_printed')::boolean, false), nullif(p_head->>'note_id','')::uuid, p_head->>'note_text', coalesce(p_head->'terms','[]'::jsonb), p_head->>'remarks') returning id into rid;
  if jsonb_typeof(p_head->'party_update') = 'object' then perform public.zq_party_update(pid, p_head->'party_update', rid); end if;
  for x in select * from jsonb_array_elements(p_lines) loop
    i := i + 1;
    md := nullif(x->>'mode','');
    if md is not null and md not in ('owner_decides','bom_needed','manual') then raise exception 'Line %: unknown way of pricing', i; end if;
    if nullif(x->>'qty','') is null or (x->>'qty')::numeric <= 0 then raise exception 'Line %: enter the quantity', i; end if;
    if coalesce(btrim(x->>'product_name'),'') = '' then raise exception 'Line %: enter the product name', i; end if;
    lk := public.zq_repeat_lookup(pid, x->>'product_name', x->>'approval_no', null, x->>'pack_size'); src := lk->'source';
    if src is null or jsonb_typeof(src) = 'null' then
      if md is null then raise exception 'Line %: %', i, coalesce(lk->'bom'->>'message', 'the BOM rate was not found'); end if;
      nopr := nopr + 1;
      insert into public.zq_request_lines(request_id, line_no, approval_no, formula_code, product_name, description, pack_size, qty, packaging, proposed_price, source, slip)
      values (rid, i, nullif(btrim(coalesce(x->>'approval_no','')),''), nullif(x->>'formula_code',''), x->>'product_name', nullif(x->>'description',''), nullif(x->>'pack_size',''), (x->>'qty')::numeric,
              coalesce(x->'packaging','[]'::jsonb), null,
              jsonb_build_object('origin', md, 'note', nullif(btrim(coalesce(x->>'mode_note','')),''), 'bom_message', lk->'bom'->>'message', 'asked_on', current_date, 'pack_size', nullif(x->>'pack_size','')),
              coalesce(x->'slip','{}'::jsonb));
      continue;
    end if;
    d := (src->>'date')::date;
    if d is null then raise exception 'Line %: the last rate has no date. Use New quote instead.', i; end if;
    if nullif(btrim(coalesce(x->>'approval_no','')),'') is not null and not coalesce((lk->'approval'->>'found')::boolean, false) then raise exception 'Line %: approval number % is not in the approvals list', i, x->>'approval_no'; end if;
    pr := (src->>'price')::numeric;
    insert into public.zq_request_lines(request_id, line_no, approval_no, formula_code, product_name, description, pack_size, qty, packaging, proposed_price, source, slip)
    values (rid, i, nullif(btrim(coalesce(x->>'approval_no','')),''), coalesce(nullif(x->>'formula_code',''), src->>'formula', lk->'approval'->>'formula'), x->>'product_name', nullif(x->>'description',''), nullif(x->>'pack_size',''), (x->>'qty')::numeric,
            coalesce(x->'packaging','[]'::jsonb), pr, src, coalesce(x->'slip','{}'::jsonb));
  end loop;
  insert into public.zq_events(request_id, kind, detail, by_name) values (rid, 'repeat_applied', jsonb_build_object('lines', i, 'without_rate', nopr), me);
  for a in select p.id from public.hub_profiles p where p.status = 'approved' and (p.role = 'owner' or p.quotes_admin) and p.id is distinct from auth.uid() loop
    insert into public.hub_notifications(user_id, kind, title, body, entity_type, entity_id, actor_name)
    values (a.id, 'quote', case when nopr > 0 then 'Quote to approve: ' || nopr || ' product(s) have no BOM rate' else 'Repeat quote to approve' end,
            coalesce(p_head->>'customer_name','') || ' - ' || i || ' product(s)' || case when nopr > 0 then ', ' || nopr || ' need a BOM or a hand price' else ', at the last approved rate' end, 'quote', rid, me);
  end loop;
  return rid;
end $function$;

-- approver: a line with no BOM rate is priced by hand here (the existing "revised rate" box + reason); it is then marked as a hand price
create or replace function public.zq_approve_repeat(p_request uuid, p_valid_days integer default 15, p_note text default null::text, p_checks jsonb default null::jsonb, p_rates jsonb default null::jsonb, p_rate_reason text default null::text, p_remarks text default null::text, p_quote_note text default null::text)
 returns text language plpgsql security definer set search_path to 'public' as $function$
declare r public.zq_requests; l record; me text := public.hub_my_name(); no text; vd int := greatest(1, least(coalesce(p_valid_days, 15), 365)); n int := 0; sl uuid; c record;
  chg boolean; rev jsonb := '[]'::jsonb; np numeric; rr text := nullif(btrim(coalesce(p_rate_reason, '')), ''); rm text := nullif(btrim(coalesce(p_remarks, '')), ''); qn text := nullif(btrim(coalesce(p_quote_note, '')), '');
begin
  if not public.hub_can_quotes_admin() then raise exception 'Only a quote approver can approve'; end if;
  select * into r from public.zq_requests where id = p_request for update;
  if not found then raise exception 'Request not found'; end if;
  if r.kind <> 'repeat' then raise exception 'This is not a repeat quote'; end if;
  if r.status <> 'requested' then raise exception 'This request is already %', r.status; end if;
  if r.created_by = auth.uid() then raise exception 'You cannot approve your own request'; end if;
  for l in select * from public.zq_request_lines where request_id = p_request order by line_no loop
    np := null; chg := false;
    if p_rates is not null and p_rates ? l.id::text then
      begin np := (p_rates ->> l.id::text)::numeric; exception when others then raise exception 'Line %: the revised rate is not a number', l.line_no; end;
      if np is null or np <= 0 then raise exception 'Line %: the revised rate must be above zero', l.line_no; end if;
      if np is distinct from l.proposed_price then
        if rr is null or length(rr) < 3 then raise exception 'Write the reason for the revised rate'; end if;
        rev := rev || jsonb_build_object('line', l.line_no, 'product', l.product_name, 'from', l.proposed_price, 'to', np);
        update public.zq_request_lines set proposed_price = np, source = coalesce(source, '{}'::jsonb) || jsonb_build_object('revised_from', l.proposed_price, 'revised_by', me, 'revised_reason', rr)
          || case when l.proposed_price is null then jsonb_build_object('origin', 'manual', 'priced_by_hand', true) else '{}'::jsonb end where id = l.id;
        l.proposed_price := np; chg := true;
      end if;
    end if;
    if l.proposed_price is null or l.proposed_price <= 0 then raise exception 'Line % (%) has no rate: price it by hand, or create the BOM and press Check BOM again', l.line_no, l.product_name; end if;
    insert into public.zq_line_prices(line_id, request_id, price, note, set_by) values (l.id, p_request, l.proposed_price,
      case when chg then (case when (select (source->>'priced_by_hand') from public.zq_request_lines where id = l.id) = 'true' then 'Priced by hand: ' else 'Revised at approval: ' end) || rr else 'Repeat of ' || coalesce(l.source->>'quote_no', 'earlier quote') end, me)
      on conflict (line_id) do update set price = excluded.price, note = excluded.note, set_by = excluded.set_by, set_at = now();
    sl := nullif(l.source->>'line_id','')::uuid;
    select cost_pc, build into c from public.zq_line_costs where line_id = sl;
    if found then insert into public.zq_line_costs(line_id, request_id, cost_pc, build) values (l.id, p_request, c.cost_pc, c.build) on conflict (line_id) do update set cost_pc = excluded.cost_pc, build = excluded.build, set_at = now(); end if;
    n := n + 1;
  end loop;
  if n = 0 then raise exception 'This request has no products'; end if;
  no := 'QT-' || lpad(nextval('public.zq_quote_seq')::text, 6, '0');
  update public.zq_requests set status = 'approved', quote_no = no, quote_date = current_date, valid_days = vd, approved_by = me, approved_at = now(),
    remarks = case when rm is null then remarks else concat_ws(E'\n', nullif(remarks, ''), 'Approver (' || me || '): ' || rm) end,
    note_text = case when qn is null then note_text else concat_ws(E'\n', nullif(note_text, ''), qn) end,
    terms = coalesce((select jsonb_agg(case when t.v ~* 'validity of this quotation is [0-9]+ days' then to_jsonb(regexp_replace(t.v, 'validity of this quotation is [0-9]+ days', 'validity of this quotation is ' || vd || ' days', 'i')) else to_jsonb(t.v) end order by t.o)
                      from jsonb_array_elements_text(case when jsonb_typeof(terms) = 'array' then terms else '[]'::jsonb end) with ordinality as t(v, o)), terms)
    where id = p_request;
  insert into public.zq_events(request_id, kind, detail, by_name) values (p_request, 'repeat_approved', jsonb_build_object('quote_no', no, 'note', p_note, 'checks', p_checks, 'revised', rev, 'revise_reason', rr, 'remarks', rm, 'quote_note', qn), me);
  insert into public.zq_events(request_id, kind, detail, by_name) values (p_request, 'approved', jsonb_build_object('quote_no', no), me);
  if r.created_by is not null then insert into public.hub_notifications(user_id, kind, title, body, entity_type, entity_id, actor_name) values (r.created_by, 'quote', 'Repeat quote approved', no || ' - ' || r.customer_name || case when jsonb_array_length(rev) > 0 then ' (rate revised)' else '' end, 'quote', p_request, me); end if;
  return no;
end $function$;

-- approver: after the BOM has been created in the BOM app, pull its rate into the lines that were waiting for it
create or replace function public.zq_recheck_bom(p_request uuid) returns integer
 language plpgsql security definer set search_path to 'public' as $function$
declare r public.zq_requests; l record; lk jsonb; src jsonb; n int := 0; me text := public.hub_my_name();
begin
  if not public.hub_can_quotes_admin() then raise exception 'Only a quote approver can do this'; end if;
  select * into r from public.zq_requests where id = p_request for update;
  if not found then raise exception 'Request not found'; end if;
  if r.status <> 'requested' then raise exception 'This request is already %', r.status; end if;
  for l in select * from public.zq_request_lines where request_id = p_request and proposed_price is null order by line_no loop
    lk := public.zq_repeat_lookup(r.party_id, l.product_name, l.approval_no, null, l.pack_size); src := lk->'source';
    if src is not null and jsonb_typeof(src) <> 'null' and (src->>'price') is not null then
      update public.zq_request_lines set proposed_price = (src->>'price')::numeric, source = src,
        formula_code = coalesce(l.formula_code, src->>'formula', lk->'approval'->>'formula') where id = l.id;
      n := n + 1;
    end if;
  end loop;
  insert into public.zq_events(request_id, kind, detail, by_name) values (p_request, 'bom_rechecked', jsonb_build_object('found', n), me);
  return n;
end $function$;
revoke execute on function public.zq_recheck_bom(uuid) from public, anon;
grant execute on function public.zq_recheck_bom(uuid) to authenticated;

-- A quote that was saved without a company (the form sent none) can get one, once, from an approver.
create or replace function public.zq_set_company(p_request uuid, p_company uuid) returns void
 language plpgsql security definer set search_path to 'public' as $function$
declare r public.zq_requests; me text := public.hub_my_name(); cn text;
begin
  if not public.hub_can_quotes_admin() then raise exception 'Only a quote approver can do this'; end if;
  select * into r from public.zq_requests where id = p_request for update;
  if not found then raise exception 'Request not found'; end if;
  if r.company_id is not null then raise exception 'This quote already has a company'; end if;
  select name into cn from public.zq_companies where id = p_company and is_active;
  if cn is null then raise exception 'Choose a company'; end if;
  update public.zq_requests set company_id = p_company where id = p_request;
  insert into public.zq_events(request_id, kind, detail, by_name) values (p_request, 'company_set', jsonb_build_object('company', cn), me);
end $function$;
revoke execute on function public.zq_set_company(uuid, uuid) from public, anon;
grant execute on function public.zq_set_company(uuid, uuid) to authenticated;
