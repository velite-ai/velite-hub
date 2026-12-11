-- Third-party orders, phase 2b (Dec 2026): a due date, owner and done date for each stage of an order.
create table if not exists public.tpo_order_stages (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.tpo_orders(id) on delete cascade,
  stage text not null check (stage in ('formula','artwork','packing','production','qc','dispatch')),
  due_date date, done_date date, owner_name text, note text,
  created_by uuid, created_by_name text, created_at timestamptz default now(), updated_by_name text, updated_at timestamptz default now(),
  unique (order_id, stage));
create index if not exists tpo_order_stages_due on public.tpo_order_stages (due_date) where done_date is null;
alter table public.tpo_order_stages enable row level security;
create trigger tpo_order_stages_stamp before insert or update on public.tpo_order_stages for each row execute function public.tpo_stamp();
create policy tpo_order_stages_read on public.tpo_order_stages for select using (public.hub_can_tpo());
create policy tpo_order_stages_ins on public.tpo_order_stages for insert with check (public.hub_can_tpo());
create policy tpo_order_stages_upd on public.tpo_order_stages for update using (public.hub_can_tpo()) with check (public.hub_can_tpo());
create policy tpo_order_stages_del on public.tpo_order_stages for delete using (public.hub_can_tpo());

-- stage changes go into the order's change log (tpo_order_log, phase 1)
create or replace function public.tpo_order_stages_log() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare me text := coalesce(public.hub_my_name(), case when auth.uid() is null then 'Database / system' end);
        s text := 'due ' || coalesce(new.due_date::text, '—') || ', done ' || coalesce(new.done_date::text, '—') || coalesce(', ' || new.owner_name, '');
        o text;
begin
  if tg_op = 'UPDATE' then
    if (old.due_date, old.done_date, old.owner_name) is not distinct from (new.due_date, new.done_date, new.owner_name) then return new; end if;
    o := 'due ' || coalesce(old.due_date::text, '—') || ', done ' || coalesce(old.done_date::text, '—') || coalesce(', ' || old.owner_name, '');
  end if;
  insert into public.tpo_order_log (order_id, field, old_value, new_value, changed_by, changed_by_name) values (new.order_id, 'stage_' || new.stage, o, s, auth.uid(), me);
  return new;
end $$;
create trigger tpo_order_stages_log after insert or update on public.tpo_order_stages for each row execute function public.tpo_order_stages_log();
