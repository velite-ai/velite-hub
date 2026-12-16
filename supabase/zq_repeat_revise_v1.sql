-- Repeat quotes: the approver may set a revised rate per line and add remarks while approving (Dec 2026).
-- p_rates: {"<line id>": 17.5, ...} (only lines whose rate changes). A reason is required when any rate changes.
-- The earlier rate is kept in the line's source ("revised_from") and in the approval event. p_remarks is added to the internal remarks;
-- p_quote_note is added to the note printed on the quote.
drop function if exists public.zq_approve_repeat(uuid, integer, text, jsonb);
create or replace function public.zq_approve_repeat(p_request uuid, p_valid_days integer default 15, p_note text default null, p_checks jsonb default null,
  p_rates jsonb default null, p_rate_reason text default null, p_remarks text default null, p_quote_note text default null)
returns text language plpgsql security definer set search_path to 'public' as $$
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
        update public.zq_request_lines set proposed_price = np, source = coalesce(source, '{}'::jsonb) || jsonb_build_object('revised_from', l.proposed_price, 'revised_by', me, 'revised_reason', rr) where id = l.id;
        l.proposed_price := np; chg := true;
      end if;
    end if;
    if l.proposed_price is null or l.proposed_price <= 0 then raise exception 'Line % has no rate', l.line_no; end if;
    insert into public.zq_line_prices(line_id, request_id, price, note, set_by) values (l.id, p_request, l.proposed_price,
      case when chg then 'Revised at approval: ' || rr else 'Repeat of ' || coalesce(l.source->>'quote_no', 'earlier quote') end, me)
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
end $$;
revoke all on function public.zq_approve_repeat(uuid, integer, text, jsonb, jsonb, text, text, text) from public, anon;
grant execute on function public.zq_approve_repeat(uuid, integer, text, jsonb, jsonb, text, text, text) to authenticated;
