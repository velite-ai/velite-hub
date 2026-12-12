-- "Production Done": the batch is made. Needs quantity and price like the other later stages, but NOT the dispatch details
-- (those are needed only to close the order). Only the status list in the first check changes.
create or replace function public.tpo_orders_guard()
returns trigger language plpgsql security definer set search_path to 'public' as $function$
declare miss text[] := '{}';
begin
  if auth.uid() is null or new.deleted_at is not null then return new; end if;
  if new.batch_status in ('Under Printing', 'Can be processed', 'Under Production', 'Production Done', 'Order Closed') and old.batch_status is distinct from new.batch_status then
    if coalesce(new.qty, 0) <= 0 then miss := miss || 'quantity'::text; end if;
    if not (coalesce(new.order_price, '') ~ '[1-9]' or coalesce(new.order_value, 0) > 0) then miss := miss || 'price'::text; end if;
    if cardinality(miss) > 0 then
      raise exception 'This order cannot move on from Under Designing yet. Fill in: %.', array_to_string(miss, ' and ');
    end if;
  end if;
  if (new.batch_status = 'Order Closed' and old.batch_status is distinct from 'Order Closed') or (new.order_status = 'Closed' and old.order_status is distinct from 'Closed') then
    miss := '{}';
    if new.dispatch_date is null then miss := miss || 'dispatch date'::text; end if;
    if nullif(btrim(coalesce(new.invoice_no, '')), '') is null then miss := miss || 'invoice number'::text; end if;
    if coalesce(new.dispatched_qty, 0) <= 0 then miss := miss || 'dispatched quantity'::text; end if;
    if cardinality(miss) > 0 then
      raise exception 'This order cannot be closed yet. Fill in: %.', array_to_string(miss, ', ');
    end if;
  end if;
  return new;
end $function$;
