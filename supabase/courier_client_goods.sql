-- Courier: client (third-party) goods that were missed.
-- 1. "How to send" on the dispatch plan is enough: goods show under To send before they leave, so labels can be printed. The transporter, once typed, wins.
-- 2. An order dispatched on its own form (no consignment in Dispatch) with a courier company and a docket no. also comes to Courier.
create or replace function public.courier_carrier(p_transporter text, p_instruction text) returns text language sql immutable set search_path to 'public' as $$
  select coalesce(nullif(btrim(p_transporter), ''), case when public.courier_vendor(p_instruction) is not null then p_instruction end) $$;

create or replace function public.courier_dispatch_entry() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare c text := public.courier_carrier(new.transporter, new.instruction);
begin
  if public.courier_vendor(c) is not null or (tg_op = 'UPDATE' and public.courier_vendor(public.courier_carrier(old.transporter, old.instruction)) is not null) then
    perform public.courier_from_goods(case when new.source = 'fr' and new.fr_order_id is not null then 'fr:' || new.fr_order_id else 'de:' || new.id end, new.cancelled_at is null and (new.plan_date is not null or new.dispatched_on is not null), 'dispatch',
      case when new.source = 'fr' then 'fr_goods' else 'tp_goods' end, coalesce(nullif(btrim(new.party_name), ''), 'Party'), new.fr_partner_code, new.tpo_party_id, c, new.lr_no, new.dispatched_on, new.cases, new.ref_no, new.ship_to);
  end if; return null;
exception when others then raise warning 'courier_dispatch_entry %: %', new.id, sqlerrm; return null;
end $$;

create or replace function public.courier_order_goods(o public.tpo_orders) returns void language plpgsql security definer set search_path to 'public' as $$
begin
  perform public.courier_from_goods('to:' || o.id, o.deleted_at is null and o.dispatch_date is not null and length(coalesce(public.courier_key(o.lr_no), '')) >= 6
      and not exists (select 1 from dispatch_entries e where e.cancelled_at is null and (e.tpo_order_id = o.id or exists (select 1 from dispatch_entry_orders l where l.entry_id = e.id and l.order_id = o.id))),
    'dispatch', 'tp_goods', coalesce(nullif(btrim(o.company_name), ''), 'Party'), null, o.party_id, o.transporter, o.lr_no, o.dispatch_date, o.total_boxes, o.invoice_no, null);
end $$;
revoke all on function public.courier_order_goods(public.tpo_orders) from public, anon, authenticated;
create or replace function public.courier_tpo_order() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if public.courier_vendor(new.transporter) is not null or public.courier_vendor(old.transporter) is not null then perform public.courier_order_goods(new); end if; return null;
exception when others then raise warning 'courier_tpo_order %: %', new.id, sqlerrm; return null;
end $$;
drop trigger if exists tpo_orders_courier on public.tpo_orders; create trigger tpo_orders_courier after update on public.tpo_orders for each row
  when ((old.transporter, old.lr_no, old.dispatch_date, old.deleted_at, old.invoice_no) is distinct from (new.transporter, new.lr_no, new.dispatch_date, new.deleted_at, new.invoice_no)) execute function public.courier_tpo_order();

-- the ones missed so far in December 2026
do $$ declare e public.dispatch_entries; o public.tpo_orders; begin
  for e in select * from public.dispatch_entries where cancelled_at is null and plan_date is not null and dispatched_on is null and nullif(btrim(transporter), '') is null and public.courier_vendor(instruction) is not null loop
    perform public.courier_from_goods(case when e.source = 'fr' and e.fr_order_id is not null then 'fr:' || e.fr_order_id else 'de:' || e.id end, true, 'dispatch', case when e.source = 'fr' then 'fr_goods' else 'tp_goods' end, coalesce(nullif(btrim(e.party_name), ''), 'Party'), e.fr_partner_code, e.tpo_party_id, e.instruction, e.lr_no, null, e.cases, e.ref_no, e.ship_to);
  end loop;
  for o in select * from public.tpo_orders where deleted_at is null and dispatch_date >= '2026-12-01' and public.courier_vendor(transporter) is not null loop perform public.courier_order_goods(o); end loop;
end $$;
