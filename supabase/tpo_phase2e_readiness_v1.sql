-- Third-party orders, phase 2e (Dec 2026): material readiness. Manual reservations of packing material and the reason given when production starts short.
alter table public.tpo_orders add column if not exists material_override_reason text;

-- manual reservation of a packing material (Purchase app item) for one order; it ends by itself when the order is closed or its packing stage is done
create table if not exists public.tpo_pm_reserve (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.tpo_orders(id) on delete cascade,
  purchase_key text not null references public.tpo_packing_materials(purchase_key) on delete cascade,
  qty numeric not null check (qty > 0),
  note text,
  created_by uuid, created_by_name text, created_at timestamptz default now(), updated_by_name text, updated_at timestamptz default now(),
  unique (order_id, purchase_key));
alter table public.tpo_pm_reserve enable row level security;
create trigger tpo_pm_reserve_stamp before insert or update on public.tpo_pm_reserve for each row execute function public.tpo_stamp();
create policy tpo_pm_reserve_read on public.tpo_pm_reserve for select using (public.hub_can_tpo());
create policy tpo_pm_reserve_ins on public.tpo_pm_reserve for insert with check (public.hub_can_tpo());
create policy tpo_pm_reserve_upd on public.tpo_pm_reserve for update using (public.hub_can_tpo()) with check (public.hub_can_tpo());
create policy tpo_pm_reserve_del on public.tpo_pm_reserve for delete using (public.hub_can_tpo());

-- reservations are written to the order's change log
create or replace function public.tpo_pm_reserve_log() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare me text := coalesce(public.hub_my_name(), case when auth.uid() is null then 'Database / system' end);
begin
  if tg_op = 'DELETE' then
    insert into public.tpo_order_log (order_id, field, old_value, new_value, changed_by, changed_by_name) values (old.order_id, 'reserve_' || old.purchase_key, old.qty::text, null, auth.uid(), me);
    return old;
  end if;
  if tg_op = 'UPDATE' and old.qty is not distinct from new.qty then return new; end if;
  insert into public.tpo_order_log (order_id, field, old_value, new_value, changed_by, changed_by_name) values (new.order_id, 'reserve_' || new.purchase_key, case when tg_op = 'UPDATE' then old.qty::text end, new.qty::text, auth.uid(), me);
  return new;
end $$;
create trigger tpo_pm_reserve_log after insert or update or delete on public.tpo_pm_reserve for each row execute function public.tpo_pm_reserve_log();
