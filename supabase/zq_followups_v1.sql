-- Quotes: follow-up reminders. A shared quote reminds the person who asked for it on day 2, 5 and 10 after sharing (bell only);
-- on day 10 the approvers are told too, to decide. Runs daily at 10:05 IST, Mon-Sat. Each reminder is recorded in zq_events so it is sent once.
create or replace function public.zq_followup_nudges() returns int language plpgsql security definer set search_path = public as $$
declare t date := (now() at time zone 'Asia/Kolkata')::date; n int := 0; r record; step int; d int; a record;
begin
  if extract(dow from t) = 0 then return 0; end if;
  for r in select id, quote_no, customer_name, created_by, sent_at from zq_requests where status = 'sent' and sent_at is not null loop
    d := t - (r.sent_at at time zone 'Asia/Kolkata')::date;
    step := case when d >= 10 then 10 when d >= 5 then 5 when d >= 2 then 2 else 0 end;
    continue when step = 0 or d > step + 2;
    continue when exists (select 1 from zq_events e where e.request_id = r.id and e.kind = 'reminder' and (e.detail->>'day')::int = step);
    insert into zq_events(request_id, kind, detail, by_name) values (r.id, 'reminder', jsonb_build_object('day', step), 'Velite Hub');
    if r.created_by is not null then
      insert into hub_notifications(user_id, kind, title, body, entity_type, entity_id, actor_name)
      values (r.created_by, 'quote_followup', '📑 Follow up ' || r.quote_no || ' · ' || r.customer_name,
        'Shared ' || d || ' days ago and no result yet. Call or message the party, then note it on the quote.', 'quote', r.id, 'Velite Hub'); n := n + 1;
    end if;
    if step = 10 then
      for a in select p.id from hub_profiles p where p.status = 'approved' and (p.role = 'owner' or p.quotes_admin) and p.id is distinct from r.created_by loop
        insert into hub_notifications(user_id, kind, title, body, entity_type, entity_id, actor_name)
        values (a.id, 'quote_followup', '📑 ' || r.quote_no || ' · ' || r.customer_name || ' still open after ' || d || ' days',
          'Decide: keep following up, or mark it lost or expired.', 'quote', r.id, 'Velite Hub'); n := n + 1;
      end loop;
    end if;
  end loop;
  return n;
end $$;
revoke all on function public.zq_followup_nudges() from public, anon, authenticated;

-- A person notes that they followed up (called, messaged on WhatsApp ...).
create or replace function public.zq_followup_done(p_request uuid, p_note text) returns void language plpgsql security definer set search_path = public as $$
declare r public.zq_requests;
begin
  if not public.hub_can_quotes() then raise exception 'No access to Quotes'; end if;
  select * into r from public.zq_requests where id = p_request;
  if not found then raise exception 'Quote request not found'; end if;
  if r.status not in ('approved','sent') then raise exception 'Only a quote that is open can be followed up'; end if;
  insert into public.zq_events(request_id, kind, detail, by_name) values (p_request, 'followup', jsonb_build_object('note', left(coalesce(p_note, ''), 500)), public.hub_my_name());
end $$;
revoke all on function public.zq_followup_done(uuid, text) from public, anon; grant execute on function public.zq_followup_done(uuid, text) to authenticated;

-- Schedule (applied once on the live project): select cron.schedule('zq-followups', '35 4 * * 1-6', 'select public.zq_followup_nudges()');
