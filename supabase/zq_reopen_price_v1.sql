-- Reopen an approved / shared quote so its price can be changed, keeping the quote number.
-- Approvers only; a reason is required; not for accepted quotes, repeat quotes or quotes with a live proforma invoice.
-- zq_approve keeps an existing quote number instead of taking a new one from the sequence.
create or replace function public.zq_reopen_for_price(p_request uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare r public.zq_requests; me text := public.hub_my_name(); old jsonb; was_sent boolean;
begin
  if not public.hub_can_quotes_admin() then raise exception 'Approvers only'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Please give the reason for changing the price'; end if;
  select * into r from public.zq_requests where id = p_request for update;
  if not found then raise exception 'Quote request not found'; end if;
  if r.kind = 'repeat' then raise exception 'A repeat quote is revised from its own screen, not here'; end if;
  if r.status not in ('approved','sent') then raise exception 'Only an approved or shared quote can be reopened (this one is %)', r.status; end if;
  if exists (select 1 from public.zq_proformas where request_id = p_request and status <> 'cancelled') then raise exception 'A proforma invoice exists for this quote: cancel it first'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('line', l.line_no, 'product', l.product_name, 'price', p.price) order by l.line_no), '[]'::jsonb) into old
    from public.zq_request_lines l left join public.zq_line_prices p on p.line_id = l.id where l.request_id = p_request;
  was_sent := r.status = 'sent' or exists (select 1 from public.zq_mails m where m.request_id = p_request and m.status = 'sent');
  update public.zq_requests set status = 'requested', outcome_reason = null, closed_at = null where id = p_request;
  insert into public.zq_events(request_id, kind, detail, by_name) values (p_request, 'reopened_for_price', jsonb_build_object('reason', p_reason, 'quote_no', r.quote_no, 'old_prices', old, 'was_shared', was_sent), me);
  return jsonb_build_object('quote_no', r.quote_no, 'was_shared', was_sent);
end $$;
grant execute on function public.zq_reopen_for_price(uuid, text) to authenticated;

-- zq_approve: keep the number a reopened quote already has (only a new quote takes the next number)
do $m$ declare src text; begin
  select pg_get_functiondef(oid) into src from pg_proc where proname = 'zq_approve' and pronamespace = 'public'::regnamespace;
  if src not like '%if r.quote_no is not null then no := r.quote_no%' then
    src := replace(src, E'no := ''QT-'' || lpad(nextval(''public.zq_quote_seq'')::text, 6, ''0'');',
      E'if r.quote_no is not null then no := r.quote_no; else no := ''QT-'' || lpad(nextval(''public.zq_quote_seq'')::text, 6, ''0''); end if;');
    execute src;
  end if;
end $m$;
