-- Third-party orders: packing go-ahead (Dec 2026).
-- 1. SECURITY FIX: the "lite" views (and other plain views) were writable by logged-in users, which bypasses row security.
--    A view-only login could change or delete orders and packing lines through tpo_orders_lite / tpo_packing_lite. Views are for reading only.
do $$ declare v record; begin
  for v in select c.relname from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'v' loop
    execute format('revoke insert, update, delete, truncate, references, trigger on public.%I from anon, authenticated, public', v.relname);
  end loop;
end $$;

-- 2. The go-ahead: one answer per order from the packing point of view, stamped with the person and the time.
alter table public.tpo_orders add column if not exists pack_go_status text check (pack_go_status in ('go', 'hold'));
alter table public.tpo_orders add column if not exists pack_go_note text;
alter table public.tpo_orders add column if not exists pack_go_by uuid;
alter table public.tpo_orders add column if not exists pack_go_by_name text;
alter table public.tpo_orders add column if not exists pack_go_at timestamptz;

-- the read-only order list shows it (new columns go at the end of the view)
create or replace view public.tpo_orders_lite as
  select id, company_name, brand_name, pack_size, order_qty, qty, batch_status, order_status, order_date, actual_order_date, expected_dispatch_date,
         packing_overall_status, retention_approval_number, equivalent_product_id, deleted_at,
         pack_go_status, pack_go_note, pack_go_by_name, pack_go_at
  from public.tpo_orders where public.hub_tpo_view_any();
revoke insert, update, delete, truncate, references, trigger on public.tpo_orders_lite from anon, authenticated, public;

-- only a login with the Packing view (or the owners / full Third-Party access) can answer; nothing else on the order can be changed this way
create or replace function public.tpo_pack_goahead(p_order uuid, p_status text, p_note text default null) returns void
language plpgsql security definer set search_path to 'public' as $$
declare me text := coalesce(public.hub_my_name(), 'Unknown');
begin
  if auth.uid() is null or not public.hub_tpo_view('packing') then raise exception 'Not allowed'; end if;
  if p_status not in ('go', 'hold') then raise exception 'Choose Go ahead or Hold'; end if;
  if p_status = 'hold' and nullif(btrim(coalesce(p_note, '')), '') is null then raise exception 'Write the reason for the hold'; end if;
  if not exists (select 1 from public.tpo_orders where id = p_order and deleted_at is null) then raise exception 'Order not found'; end if;
  update public.tpo_orders set pack_go_status = p_status, pack_go_note = nullif(btrim(coalesce(p_note, '')), ''),
    pack_go_by = auth.uid(), pack_go_by_name = me, pack_go_at = now() where id = p_order;
end $$;
revoke all on function public.tpo_pack_goahead(uuid, text, text) from public, anon;
grant execute on function public.tpo_pack_goahead(uuid, text, text) to authenticated;
