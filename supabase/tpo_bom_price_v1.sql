-- Third-party orders (Dec 2026): (1) an empty quantity or price no longer stops a batch status change, the app only warns;
-- closing an order still needs its dispatch date, invoice number and dispatched quantity. (2) BOM sell prices for order products.
create or replace function public.tpo_orders_guard() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare miss text[] := '{}';
begin
  if auth.uid() is null or new.deleted_at is not null then return new; end if;
  if (new.batch_status = 'Order Closed' and old.batch_status is distinct from 'Order Closed') or (new.order_status = 'Closed' and old.order_status is distinct from 'Closed') then
    if new.dispatch_date is null then miss := miss || 'dispatch date'::text; end if;
    if nullif(btrim(coalesce(new.invoice_no, '')), '') is null then miss := miss || 'invoice number'::text; end if;
    if coalesce(new.dispatched_qty, 0) <= 0 then miss := miss || 'dispatched quantity'::text; end if;
    if cardinality(miss) > 0 then
      raise exception 'This order cannot be closed yet. Fill in: %.', array_to_string(miss, ', ');
    end if;
  end if;
  return new;
end $$;

-- p_items: [{"product": "...", "approval": "...", "pack": "..."}, ...]. Returns the zq_bom_match answer of each, in the same order:
-- status 'ok' (name, approval number and pack all match one approved BOM formula with a sell price) + formula, else why not + message.
create or replace function public.tpo_bom_prices(p_items jsonb) returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
declare r jsonb;
begin
  if not coalesce(public.hub_can_tpo(), false) then raise exception 'No access to third-party orders'; end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) > 2000 then raise exception 'Send a list of up to 2000 products'; end if;
  select coalesce(jsonb_agg(public.zq_bom_match(x.v->>'product', x.v->>'approval', x.v->>'pack') order by x.n), '[]'::jsonb) into r
    from jsonb_array_elements(p_items) with ordinality as x(v, n);
  return r;
end $$;
revoke all on function public.tpo_bom_prices(jsonb) from public, anon;
grant execute on function public.tpo_bom_prices(jsonb) to authenticated;
