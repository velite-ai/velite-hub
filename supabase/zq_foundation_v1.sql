-- Quotes foundation: (1) the price build-up is saved with the approved price, (2) the "validity" term follows the quote's own days,
-- (3) quotes expire by themselves when their validity ends, (4) a trigger helper is no longer callable by anonymous visitors.

alter table public.zq_line_prices add column if not exists build jsonb;

create or replace function public.zq_approve(p_request uuid, p_prices jsonb, p_valid_days integer default 15)
returns text language plpgsql security definer set search_path = public as $$
declare r public.zq_requests; l record; pr numeric; me text := public.hub_my_name(); n int := 0; no text; vd int := greatest(1, least(coalesce(p_valid_days, 15), 365));
begin
  if not public.hub_can_quotes_admin() then raise exception 'Only a quote approver can approve prices'; end if;
  select * into r from public.zq_requests where id = p_request for update;
  if not found then raise exception 'Quote request not found'; end if;
  if r.status <> 'requested' then raise exception 'This request is already %', r.status; end if;
  for l in select * from public.zq_request_lines where request_id = p_request order by line_no loop
    pr := nullif(p_prices -> l.id::text ->> 'price', '')::numeric;
    if pr is null or pr <= 0 then raise exception 'Line % (%) has no price', l.line_no, l.product_name; end if;
    insert into public.zq_line_prices(line_id, request_id, price, cost_pc, note, set_by, build)
      values (l.id, p_request, pr, nullif(p_prices -> l.id::text ->> 'cost_pc','')::numeric, nullif(p_prices -> l.id::text ->> 'note',''), me,
              case when jsonb_typeof(p_prices -> l.id::text -> 'build') = 'object' then p_prices -> l.id::text -> 'build' end)
      on conflict (line_id) do update set price = excluded.price, cost_pc = excluded.cost_pc, note = excluded.note, set_by = excluded.set_by, build = excluded.build, set_at = now();
    n := n + 1;
  end loop;
  if n = 0 then raise exception 'This request has no products'; end if;
  no := 'QT-' || lpad(nextval('public.zq_quote_seq')::text, 6, '0');
  update public.zq_requests set status = 'approved', quote_no = no, quote_date = current_date, valid_days = vd, approved_by = me, approved_at = now(),
    terms = coalesce((select jsonb_agg(case when t.v ~* 'validity of this quotation is [0-9]+ days' then to_jsonb(regexp_replace(t.v, 'validity of this quotation is [0-9]+ days', 'validity of this quotation is ' || vd || ' days', 'i')) else to_jsonb(t.v) end order by t.o)
                      from jsonb_array_elements_text(case when jsonb_typeof(terms) = 'array' then terms else '[]'::jsonb end) with ordinality as t(v, o)), terms)
    where id = p_request;
  insert into public.zq_events(request_id, kind, detail, by_name) values (p_request, 'approved', jsonb_build_object('quote_no', no), me);
  return no;
end $$;
revoke all on function public.zq_approve(uuid, jsonb, integer) from public, anon; grant execute on function public.zq_approve(uuid, jsonb, integer) to authenticated;

-- Quotes whose validity has ended (quote date + valid days, India date) and that are still open become Expired. Runs daily at 10:20 IST.
create or replace function public.zq_expire_due() returns int language plpgsql security definer set search_path = public as $$
declare t date := (now() at time zone 'Asia/Kolkata')::date; n int := 0; r record; a record;
begin
  for r in select id, quote_no, customer_name, created_by, quote_date, valid_days from zq_requests
           where status in ('approved','sent') and quote_date is not null and quote_date + coalesce(valid_days, 15) < t loop
    update zq_requests set status = 'expired', closed_at = now(), outcome_reason = 'Validity ended' where id = r.id;
    insert into zq_events(request_id, kind, detail, by_name) values (r.id, 'expired', jsonb_build_object('reason', 'Validity ended'), 'Velite Hub');
    for a in select p.id from hub_profiles p where p.status = 'approved' and (p.id = r.created_by or p.role = 'owner' or p.quotes_admin) loop
      insert into hub_notifications(user_id, kind, title, body, entity_type, entity_id, actor_name)
      values (a.id, 'quote_followup', '📑 ' || r.quote_no || ' · ' || r.customer_name || ' has expired',
        'Its ' || coalesce(r.valid_days, 15) || ' days ended on ' || to_char(r.quote_date + coalesce(r.valid_days, 15), 'DD/MM/YYYY') || '. Make a new quote if the party is still interested.', 'quote', r.id, 'Velite Hub');
    end loop;
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.zq_expire_due() from public, anon, authenticated;
-- Schedule (applied once on the live project): select cron.schedule('zq-expire', '50 4 * * *', 'select public.zq_expire_due()');

revoke all on function public.zq_stamp() from public, anon;
