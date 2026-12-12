-- Production Done time stamp: when (and by whom) the batch status was set to Production Done. Cleared if the order goes back to an earlier status.
alter table public.tpo_orders add column if not exists production_done_at timestamptz, add column if not exists production_done_by text;
create or replace function public.tpo_prod_done_stamp() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  if new.batch_status = 'Production Done' and (tg_op = 'INSERT' or old.batch_status is distinct from 'Production Done') then
    new.production_done_at := now(); new.production_done_by := coalesce(public.hub_my_name(), new.production_done_by);
  elsif new.batch_status is distinct from 'Production Done' and new.production_done_at is not null and new.batch_status is distinct from 'Order Closed' and coalesce(new.order_status,'') <> 'Closed' then
    new.production_done_at := null; new.production_done_by := null;
  end if;
  return new;
end $$;
drop trigger if exists tpo_orders_prod_done on public.tpo_orders;
create trigger tpo_orders_prod_done before insert or update of batch_status on public.tpo_orders for each row execute function public.tpo_prod_done_stamp();
