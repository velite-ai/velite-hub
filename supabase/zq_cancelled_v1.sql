-- Cancel needs a reason; approvers can reopen a cancelled request.
create or replace function public.zq_set_status(p_request uuid, p_status text, p_reason text default null) returns void language plpgsql security definer set search_path = public as $$
declare r public.zq_requests; me text := public.hub_my_name();
begin
  if not public.hub_can_quotes() then raise exception 'No access to Quotes'; end if;
  select * into r from public.zq_requests where id = p_request for update;
  if not found then raise exception 'Quote request not found'; end if;
  if p_status not in ('sent','accepted','lost','expired','cancelled') then raise exception 'Unknown status'; end if;
  if p_status = 'sent' and r.status <> 'approved' then raise exception 'Only an approved quote can be sent'; end if;
  if p_status in ('accepted','lost','expired') and r.status not in ('sent','approved') then raise exception 'The quote has not been approved yet'; end if;
  if p_status = 'cancelled' and r.status not in ('requested') and not public.hub_can_quotes_admin() then raise exception 'Only an approver can cancel an approved quote'; end if;
  if p_status = 'cancelled' and coalesce(trim(p_reason), '') = '' then raise exception 'Please give the reason it was cancelled'; end if;
  if p_status = 'lost' and coalesce(trim(p_reason), '') = '' then raise exception 'Please give the reason it was lost'; end if;
  update public.zq_requests set status = p_status, outcome_reason = case when p_status in ('lost','expired','cancelled') then p_reason else outcome_reason end,
    sent_by = case when p_status = 'sent' then me else sent_by end, sent_at = case when p_status = 'sent' then now() else sent_at end,
    closed_at = case when p_status in ('accepted','lost','expired','cancelled') then now() else closed_at end where id = p_request;
  insert into public.zq_events(request_id, kind, detail, by_name) values (p_request, p_status, case when p_reason is null then null else jsonb_build_object('reason', p_reason) end, me);
end $$;
revoke all on function public.zq_set_status(uuid, text, text) from public, anon; grant execute on function public.zq_set_status(uuid, text, text) to authenticated;

-- Approvers can bring a cancelled request back: a numbered quote returns to 'approved', an unnumbered one to 'requested'.
create or replace function public.zq_reopen_cancelled(p_request uuid, p_reason text) returns void language plpgsql security definer set search_path = public as $$
declare r public.zq_requests; me text := public.hub_my_name();
begin
  if not public.hub_can_quotes_admin() then raise exception 'Approvers only'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Please give the reason for reopening'; end if;
  select * into r from public.zq_requests where id = p_request for update;
  if not found then raise exception 'Quote request not found'; end if;
  if r.status <> 'cancelled' then raise exception 'Only a cancelled request can be reopened'; end if;
  update public.zq_requests set status = case when quote_no is not null then 'approved' else 'requested' end, outcome_reason = null, closed_at = null where id = p_request;
  insert into public.zq_events(request_id, kind, detail, by_name) values (p_request, 'reopened', jsonb_build_object('reason', p_reason), me);
end $$;
revoke all on function public.zq_reopen_cancelled(uuid, text) from public, anon; grant execute on function public.zq_reopen_cancelled(uuid, text) to authenticated;
