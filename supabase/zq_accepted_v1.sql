-- Quotes: an accepted quote becomes a client (Third-Party party) and, if wanted, draft orders. Needs Quotes AND Third-Party Orders access.
alter table public.zq_request_lines add column if not exists order_id uuid references public.tpo_orders(id) on delete set null;

create or replace function public.zq_create_party_and_orders(p_request uuid, p_lines uuid[] default '{}') returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.zq_requests; pid uuid; made int := 0; linked boolean := false; l record; oid uuid; me text := public.hub_my_name(); pname text; nrm text; v_price numeric; qn int;
begin
  if not (public.hub_can_quotes() and public.hub_can_tpo()) then raise exception 'You need Quotes and Third-Party Orders access to do this'; end if;
  select * into r from public.zq_requests where id = p_request for update;
  if not found then raise exception 'Quote request not found'; end if;
  if r.status <> 'accepted' then raise exception 'Mark the quote as accepted first'; end if;
  pname := trim(r.customer_name); nrm := upper(regexp_replace(pname, '[^A-Za-z0-9]', '', 'g'));
  pid := r.party_id;
  if pid is null then select id into pid from public.tpo_parties where name_norm = nrm and is_active order by created_at limit 1; linked := pid is not null; end if;
  if pid is null then
    insert into public.tpo_parties(name, name_norm, location, state, email, phone, notes, extra)
    values (pname, nrm, r.city, r.state, r.email, r.phone, 'Created from quote ' || r.quote_no, jsonb_build_object('source', 'quote', 'quote_no', r.quote_no)) returning id into pid;
    insert into public.zq_events(request_id, kind, detail, by_name) values (p_request, 'party_created', jsonb_build_object('party_id', pid), me);
  elsif linked then
    insert into public.zq_events(request_id, kind, detail, by_name) values (p_request, 'party_linked', jsonb_build_object('party_id', pid), me);
  end if;
  update public.zq_requests set party_id = pid where id = p_request and party_id is distinct from pid;
  if r.contact_id is not null then update public.zq_contacts set party_id = pid, match_status = 'confirmed' where zoho_id = r.contact_id and party_id is null; end if;
  select name into pname from public.tpo_parties where id = pid;
  for l in select * from public.zq_request_lines where request_id = p_request and id = any(p_lines) and order_id is null order by line_no loop
    select zp.price into v_price from public.zq_line_prices zp where zp.line_id = l.id;
    qn := coalesce(l.qty, 0)::int;
    insert into public.tpo_orders(order_date, company_name, brand_name, pack_size, order_qty, qty, email_address, contact_no, retention_approval_number, order_price, order_value, party_id, order_status, batch_status, remarks)
    values ((now() at time zone 'Asia/Kolkata')::date, pname, l.product_name, l.pack_size, case when qn > 0 then qn::text end, nullif(qn, 0), r.email, r.phone, l.approval_no,
            case when v_price is not null then v_price::text end, coalesce(v_price * nullif(qn, 0), 0), pid, 'New', 'No Status', 'Draft from quote ' || r.quote_no || '. Please complete the order details.')
    returning id into oid;
    update public.zq_request_lines set order_id = oid where id = l.id;
    insert into public.zq_events(request_id, kind, detail, by_name) values (p_request, 'order_created', jsonb_build_object('order_id', oid, 'product', l.product_name), me);
    made := made + 1;
  end loop;
  return jsonb_build_object('party_id', pid, 'party_name', pname, 'linked_existing', linked, 'orders', made);
end $$;
revoke all on function public.zq_create_party_and_orders(uuid, uuid[]) from public, anon; grant execute on function public.zq_create_party_and_orders(uuid, uuid[]) to authenticated;
