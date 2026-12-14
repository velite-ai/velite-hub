-- Edit a quote request that is still waiting for its price (status 'requested').
-- The person who asked, or an approver, may change it. All changes are made together and logged.
create or replace function public.zq_edit_request(p_request uuid, p_head jsonb, p_lines jsonb) returns void language plpgsql security definer set search_path = public as $$
declare r public.zq_requests; me text := public.hub_my_name(); n int; a record;
begin
  if not public.hub_can_quotes() then raise exception 'No access to Quotes'; end if;
  select * into r from public.zq_requests where id = p_request for update;
  if not found then raise exception 'Quote request not found'; end if;
  if r.status <> 'requested' then raise exception 'This request is already %. Only a request waiting for its price can be edited.', r.status; end if;
  if r.created_by is distinct from auth.uid() and not public.hub_can_quotes_admin() then raise exception 'Only the person who asked, or an approver, can edit this request'; end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then raise exception 'At least one product is needed'; end if;
  update public.zq_requests set
    company_id = nullif(p_head->>'company_id','')::uuid, party_id = nullif(p_head->>'party_id','')::uuid, contact_id = nullif(p_head->>'contact_id',''),
    customer_name = p_head->>'customer_name', contact_person = p_head->>'contact_person', company_line = p_head->>'company_line',
    city = p_head->>'city', state = p_head->>'state', country = p_head->>'country', email = p_head->>'email', phone = p_head->>'phone',
    include_printed = coalesce((p_head->>'include_printed')::boolean, false), note_id = nullif(p_head->>'note_id','')::uuid, note_text = p_head->>'note_text',
    terms = coalesce(p_head->'terms', '[]'::jsonb), remarks = p_head->>'remarks'
  where id = p_request;
  delete from public.zq_request_lines where request_id = p_request;
  delete from public.zq_drafts where request_id = p_request;
  insert into public.zq_request_lines(request_id, line_no, approval_no, formula_code, product_name, description, pack_size, qty, packaging)
  select p_request, (x.ord)::int, nullif(x.v->>'approval_no',''), nullif(x.v->>'formula_code',''), x.v->>'product_name', nullif(x.v->>'description',''), nullif(x.v->>'pack_size',''),
         (x.v->>'qty')::numeric, coalesce(x.v->'packaging', '[]'::jsonb)
  from jsonb_array_elements(p_lines) with ordinality as x(v, ord);
  get diagnostics n = row_count;
  insert into public.zq_events(request_id, kind, detail, by_name) values (p_request, 'edited', jsonb_build_object('lines', n), me);
  -- tell the approvers when someone else changed it
  for a in select p.id from public.hub_profiles p where p.status = 'approved' and (p.role = 'owner' or p.quotes_admin) and p.id is distinct from auth.uid() loop
    insert into public.hub_notifications(user_id, kind, title, body, entity_type, entity_id, actor_name)
    values (a.id, 'quote_followup', '✏️ Quote request for ' || r.customer_name || ' was edited', coalesce(me, 'Someone') || ' changed it before pricing. Please look at it again.', 'quote', r.id, me);
  end loop;
end $$;
revoke all on function public.zq_edit_request(uuid, jsonb, jsonb) from public, anon;
grant execute on function public.zq_edit_request(uuid, jsonb, jsonb) to authenticated;
