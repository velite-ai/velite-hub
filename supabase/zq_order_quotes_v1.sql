-- Quote requests made from a Third-Party order (the request line keeps the order id in slip.order.id).
create or replace function public.zq_order_quotes(p_order uuid) returns table(request_id uuid, quote_no text, status text, kind text, created_at timestamptz, created_by_name text)
language sql stable security definer set search_path = public as $$
  select distinct r.id, r.quote_no, r.status, r.kind, r.created_at, r.created_by_name
  from zq_requests r join zq_request_lines l on l.request_id = r.id
  where public.hub_can_quotes() and l.slip->'order'->>'id' = p_order::text
  order by r.created_at desc
$$;
revoke all on function public.zq_order_quotes(uuid) from public, anon; grant execute on function public.zq_order_quotes(uuid) to authenticated;
