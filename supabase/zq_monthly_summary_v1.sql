-- Monthly Quotes summary email for the owners/approvers chosen in hub_cmp_settings.zq_summary_to (comma separated profile ids).
-- The monthly job runs on the 1st at 09:10 IST for the month just ended, and only when zq_summary_on = 'true' (set to 'false' on installation) and email_enabled = 'true'.
-- Anyone with Quotes approval can preview a month and send it to themselves only.
create or replace function public.zq_inr(x numeric) returns text language plpgsql immutable as $$
declare s text := round(coalesce(x, 0))::bigint::text; neg boolean := false;
begin
  if left(s, 1) = '-' then neg := true; s := substr(s, 2); end if;
  if length(s) > 3 then s := regexp_replace(left(s, length(s) - 3), '(\d)(?=(\d\d)+$)', '\1,', 'g') || ',' || right(s, 3); end if;
  return case when neg then '-' else '' end || 'Rs ' || s;
end $$;

create or replace function public.zq_summary_html(p_month date default null) returns text language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare
  today date := (now() at time zone 'Asia/Kolkata')::date;
  m0 date := coalesce(date_trunc('month', p_month)::date, (date_trunc('month', today) - interval '1 month')::date);
  m1 date := (m0 + interval '1 month')::date;
  asked int; appr int; shared int; won int; lost int; expd int; val_appr numeric; won_val numeric;
  open_n int; open_val numeric; stale int; soon int; avg_h numeric; avg_margin numeric; below_sell int; lines_n int;
  z_n int; z_val numeric; z_n_ly int; z_val_ly numeric; quiet int; top text := ''; r record; h text;
  ptitle text := to_char(m0, 'FMMonth YYYY');
begin
  if auth.uid() is not null and not public.hub_can_quotes_admin() then raise exception 'Not allowed'; end if;
  select count(*) filter (where created_at >= m0 and created_at < m1), count(*) filter (where approved_at >= m0 and approved_at < m1), count(*) filter (where sent_at >= m0 and sent_at < m1),
         count(*) filter (where status = 'accepted' and closed_at >= m0 and closed_at < m1), count(*) filter (where status = 'lost' and closed_at >= m0 and closed_at < m1),
         count(*) filter (where status = 'expired' and closed_at >= m0 and closed_at < m1)
    into asked, appr, shared, won, lost, expd from zq_requests;
  select coalesce(sum(p.price * l.qty), 0) into val_appr from zq_requests r join zq_request_lines l on l.request_id = r.id join zq_line_prices p on p.line_id = l.id where r.approved_at >= m0 and r.approved_at < m1;
  select coalesce(sum(p.price * l.qty), 0) into won_val from zq_requests r join zq_request_lines l on l.request_id = r.id join zq_line_prices p on p.line_id = l.id where r.status = 'accepted' and r.closed_at >= m0 and r.closed_at < m1;
  select count(*), coalesce(sum(v), 0) into open_n, open_val from (select r.id, (select coalesce(sum(p.price * l.qty), 0) from zq_request_lines l join zq_line_prices p on p.line_id = l.id where l.request_id = r.id) v from zq_requests r where r.status in ('approved','sent')) o;
  select count(*) into stale from zq_requests where status = 'sent' and sent_at is not null and (sent_at at time zone 'Asia/Kolkata')::date <= today - 5;
  select count(*) into soon from zq_requests where status in ('approved','sent') and quote_date is not null and quote_date + coalesce(valid_days, 15) between today and today + 7;
  select avg(extract(epoch from (approved_at - created_at)) / 3600) into avg_h from zq_requests where approved_at >= m0 and approved_at < m1;
  select avg((c.build->>'margin_pct')::numeric), count(*), count(*) filter (where (c.build->>'bom_sell_price') is not null and (c.build->>'bom_sell_price')::numeric > 0 and p.price < (c.build->>'bom_sell_price')::numeric)
    into avg_margin, lines_n, below_sell from zq_line_costs c join zq_line_prices p on p.line_id = c.line_id join zq_requests r on r.id = c.request_id where r.approved_at >= m0 and r.approved_at < m1 and c.build is not null;
  select count(*), coalesce(sum(subtotal), 0) into z_n, z_val from zq_quotes where status = 'sent' and quote_date >= m0 and quote_date < m1;
  select count(*), coalesce(sum(subtotal), 0) into z_n_ly, z_val_ly from zq_quotes where status = 'sent' and quote_date >= (m0 - interval '1 year') and quote_date < (m1 - interval '1 year');
  select count(*) into quiet from (select zoho_customer_id from zq_quotes where status = 'sent' and zoho_customer_id is not null group by 1 having max(quote_date) between today - 365 and today - 90) q;
  for r in select replace(replace(replace(r.customer_name, '&', '&amp;'), '<', '&lt;'), '>', '&gt;') nm, sum(p.price * l.qty) v, count(distinct r.id) n
             from zq_requests r join zq_request_lines l on l.request_id = r.id join zq_line_prices p on p.line_id = l.id where r.approved_at >= m0 and r.approved_at < m1 group by r.customer_name order by 2 desc limit 5 loop
    top := top || '<tr><td style="padding:4px 8px;border-bottom:1px solid #f1f5f9">' || r.nm || '</td><td style="padding:4px 8px;border-bottom:1px solid #f1f5f9;text-align:right">' || r.n || '</td><td style="padding:4px 8px;border-bottom:1px solid #f1f5f9;text-align:right">' || public.zq_inr(r.v) || '</td></tr>';
  end loop;
  h := '<div style="font-family:Arial,sans-serif;max-width:640px;margin:auto;color:#1f2937">'
    || '<div style="background:#4338ca;color:#fff;padding:14px 18px;border-radius:10px 10px 0 0;font-size:18px;font-weight:bold">Quotes summary &mdash; ' || ptitle || '</div>'
    || '<div style="border:1px solid #e5e7eb;border-top:none;padding:16px 18px;border-radius:0 0 10px 10px;font-size:14px">'
    || '<p style="margin:0 0 6px;font-weight:bold">Quotes made in the Hub</p>'
    || '<table style="border-collapse:collapse;font-size:14px"><tr><td style="padding:3px 14px 3px 0;color:#6b7280">Asked for</td><td><b>' || asked || '</b></td></tr>'
    || '<tr><td style="padding:3px 14px 3px 0;color:#6b7280">Approved and priced</td><td><b>' || appr || '</b> worth <b>' || public.zq_inr(val_appr) || '</b> (before GST)</td></tr>'
    || '<tr><td style="padding:3px 14px 3px 0;color:#6b7280">Shared with the party</td><td><b>' || shared || '</b></td></tr>'
    || '<tr><td style="padding:3px 14px 3px 0;color:#6b7280">Accepted</td><td><b>' || won || '</b>' || case when won > 0 then ' worth <b>' || public.zq_inr(won_val) || '</b>' else '' end || '</td></tr>'
    || '<tr><td style="padding:3px 14px 3px 0;color:#6b7280">Lost / expired</td><td><b>' || lost || '</b> / <b>' || expd || '</b></td></tr>'
    || case when avg_h is not null then '<tr><td style="padding:3px 14px 3px 0;color:#6b7280">Average time to approve</td><td><b>' || case when avg_h < 48 then round(avg_h)::text || ' hours' else round(avg_h / 24, 1)::text || ' days' end || '</b></td></tr>' else '' end
    || '</table>'
    || '<p style="margin:16px 0 6px;font-weight:bold">Open now</p>'
    || '<p style="margin:0"><b>' || open_n || '</b> quotes worth <b>' || public.zq_inr(open_val) || '</b> are waiting for an answer. <b>' || stale || '</b> were shared 5+ days ago with no result; <b>' || soon || '</b> expire within 7 days.</p>'
    || case when lines_n > 0 then '<p style="margin:16px 0 6px;font-weight:bold">Pricing</p><p style="margin:0">Average margin on ' || lines_n || ' priced products: <b>' || round(coalesce(avg_margin, 0), 1) || '%</b>. ' || below_sell || ' were priced below the BOM sell price.</p>' else '' end
    || case when top <> '' then '<p style="margin:16px 0 6px;font-weight:bold">Biggest quotes this month</p><table style="border-collapse:collapse;font-size:13px;width:100%"><tr style="color:#6b7280"><td style="padding:4px 8px">Customer</td><td style="padding:4px 8px;text-align:right">Quotes</td><td style="padding:4px 8px;text-align:right">Value</td></tr>' || top || '</table>' else '' end
    || '<p style="margin:16px 0 6px;font-weight:bold">Customers</p><p style="margin:0"><b>' || quiet || '</b> customers were last quoted 3 to 12 months ago: worth a call.</p>'
    || case when z_n > 0 or z_n_ly > 0 then '<p style="margin:16px 0 6px;font-weight:bold">Old Zoho quotes, for comparison</p><p style="margin:0">' || z_n || ' quotes (' || public.zq_inr(z_val) || ') in ' || ptitle || '; the same month last year: ' || z_n_ly || ' (' || public.zq_inr(z_val_ly) || ').</p>' else '' end
    || '<p style="margin:18px 0 0"><a href="https://hub.velite.in/#quotes" style="background:#4338ca;color:#fff;padding:9px 16px;border-radius:6px;text-decoration:none">Open Quotes in Velite Hub</a></p>'
    || '<p style="font-size:11px;color:#9ca3af;margin-top:14px">Sent by Velite Hub on the 1st of each month. Values are price &times; quantity before GST.</p></div></div>';
  return h;
end $$;
revoke all on function public.zq_summary_html(date) from public, anon; grant execute on function public.zq_summary_html(date) to authenticated;

-- An approver sends the summary of a month to their own address only.
create or replace function public.zq_send_summary_to_me(p_month date default null) returns int language plpgsql security definer set search_path = public as $$
declare e text; m0 date := coalesce(date_trunc('month', p_month)::date, (date_trunc('month', (now() at time zone 'Asia/Kolkata')::date) - interval '1 month')::date);
begin
  if not public.hub_can_quotes_admin() then raise exception 'Not allowed'; end if;
  select email into e from public.hub_profiles where id = auth.uid();
  if coalesce(e, '') = '' then raise exception 'Your login has no email address'; end if;
  return public.hub_cmp_mail_send(e, 'Quotes summary: ' || to_char(m0, 'FMMonth YYYY'), public.zq_summary_html(m0), 0, 'quote_summary');
end $$;
revoke all on function public.zq_send_summary_to_me(date) from public, anon; grant execute on function public.zq_send_summary_to_me(date) to authenticated;

-- The monthly job.
create or replace function public.zq_send_monthly_summary() returns int language plpgsql security definer set search_path = public as $$
declare p record; n int := 0; ids text := coalesce((select v from public.hub_cmp_settings where k = 'zq_summary_to'), ''); html text;
begin
  if coalesce((select v from public.hub_cmp_settings where k = 'zq_summary_on'), 'false') <> 'true' then return 0; end if;
  if coalesce((select v from public.hub_cmp_settings where k = 'email_enabled'), 'false') <> 'true' then return 0; end if;
  html := public.zq_summary_html(null);
  for p in select * from public.hub_profiles where status = 'approved' and coalesce(email, '') <> '' and id::text = any (string_to_array(replace(ids, ' ', ''), ',')) loop
    perform public.hub_cmp_mail_send(p.email, 'Quotes summary: ' || to_char((date_trunc('month', now() at time zone 'Asia/Kolkata') - interval '1 month'), 'FMMonth YYYY'), html, 0, 'quote_summary');
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.zq_send_monthly_summary() from public, anon, authenticated;
-- Applied once on the live project: select cron.schedule('zq-monthly-summary', '40 3 1 * *', 'select public.zq_send_monthly_summary()');
-- and: insert into hub_cmp_settings(k, v) values ('zq_summary_on', 'false'), ('zq_summary_to', '<profile id of the owner>') on conflict (k) do nothing;
