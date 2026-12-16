-- Third-Party order rates for the Repeat quote form: a party's orders with their price per piece (ex GST), and a re-check of that price later.
create or replace function public.zq_party_orders(p_party uuid) returns table(id uuid, order_date date, brand_name text, pack_size text, qty numeric, price numeric, batch_status text, closed boolean, approval_no text, composition text, instruction text)
language sql stable security definer set search_path = public as $$
  select o.id, o.order_date, o.brand_name, o.pack_size, o.qty,
         case when trim(o.order_price) ~ '^[0-9]+(\.[0-9]+)?$' then trim(o.order_price)::numeric end as price,
         o.batch_status, (o.order_status = 'Closed' or o.batch_status = 'Order Closed') as closed,
         o.retention_approval_number, o.composition, o.instruction
  from tpo_orders o
  where public.hub_can_quotes() and o.party_id = p_party and o.deleted_at is null and trim(o.order_price) ~ '^[0-9]+(\.[0-9]+)?$' and trim(o.order_price)::numeric > 0
  order by o.order_date desc nulls last, o.created_at desc limit 80
$$;
revoke all on function public.zq_party_orders(uuid) from public, anon; grant execute on function public.zq_party_orders(uuid) to authenticated;

create or replace function public.zq_orders_price(p_ids uuid[]) returns table(id uuid, price numeric, deleted boolean)
language sql stable security definer set search_path = public as $$
  select o.id, case when trim(o.order_price) ~ '^[0-9]+(\.[0-9]+)?$' then trim(o.order_price)::numeric end, o.deleted_at is not null
  from tpo_orders o where public.hub_can_quotes() and o.id = any(p_ids)
$$;
revoke all on function public.zq_orders_price(uuid[]) from public, anon; grant execute on function public.zq_orders_price(uuid[]) to authenticated;
