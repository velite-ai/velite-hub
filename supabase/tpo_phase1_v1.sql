-- Third-party orders, phase 1 (Dec 2026): change log, dispatch facts and two status guards.

-- 1. What was actually dispatched (needed before an order can be closed)
alter table public.tpo_orders add column if not exists dispatch_date date;
alter table public.tpo_orders add column if not exists invoice_no text;
alter table public.tpo_orders add column if not exists dispatched_qty numeric;

-- 2. Change log: one row per field changed on an order. Append only: nobody can edit or delete rows from the app.
create table if not exists public.tpo_order_log (
  id bigint generated always as identity primary key,
  order_id uuid not null,
  field text not null,
  old_value text,
  new_value text,
  changed_by uuid,
  changed_by_name text,
  changed_at timestamptz not null default now()
);
create index if not exists tpo_order_log_order on public.tpo_order_log (order_id, changed_at desc);
alter table public.tpo_order_log enable row level security;
-- read only for logins that can use the orders app in full (the log holds prices); no insert / update / delete policy
create policy tpo_order_log_read on public.tpo_order_log for select using (public.hub_can_tpo());

create or replace function public.tpo_orders_log() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare me text := coalesce(public.hub_my_name(), case when auth.uid() is null then 'Database / system' end);
        o jsonb; n jsonb; k text;
begin
  if tg_op = 'INSERT' then
    insert into public.tpo_order_log (order_id, field, old_value, new_value, changed_by, changed_by_name)
    values (new.id, 'order_created', null, concat_ws(' · ', new.company_name, new.brand_name), auth.uid(), me);
    return new;
  end if;
  o := to_jsonb(old); n := to_jsonb(new);
  for k in select jsonb_object_keys(n) loop
    if k in ('updated_at', 'updated_by_name', 'created_at', 'created_by', 'created_by_name') then continue; end if;
    if (o -> k) is distinct from (n -> k) then
      insert into public.tpo_order_log (order_id, field, old_value, new_value, changed_by, changed_by_name)
      values (new.id, k, case when jsonb_typeof(o -> k) = 'null' then null else o ->> k end, case when jsonb_typeof(n -> k) = 'null' then null else n ->> k end, auth.uid(), me);
    end if;
  end loop;
  return new;
end $$;
drop trigger if exists tpo_orders_log on public.tpo_orders;
create trigger tpo_orders_log after insert or update on public.tpo_orders for each row execute function public.tpo_orders_log();

-- 3. Status guards (only when the status CHANGES, so older orders can still be edited). Direct database / service work (no login) is not blocked.
--    price present = a price with a non-zero digit, or an order value above zero (older orders hold a value but no price)
create or replace function public.tpo_orders_guard() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare miss text[] := '{}';
begin
  if auth.uid() is null or new.deleted_at is not null then return new; end if;
  if new.batch_status in ('Under Printing', 'Can be processed', 'Under Production', 'Order Closed') and old.batch_status is distinct from new.batch_status then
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
end $$;
drop trigger if exists tpo_orders_guard on public.tpo_orders;
create trigger tpo_orders_guard before update on public.tpo_orders for each row execute function public.tpo_orders_guard();
