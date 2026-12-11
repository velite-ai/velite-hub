-- Third-party orders, phase 2f (Dec 2026): packing material on an order is chosen only from the Purchase app's list.
-- When an item is not there, the sales person asks Purchase to add it; the request waits here until someone marks it added or dropped.
create table if not exists public.tpo_pm_requests (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) > 0),
  print_kind text check (print_kind in ('printed','unprinted')),
  order_id uuid references public.tpo_orders(id) on delete set null,
  party_name text, brand_name text, note text,
  status text not null default 'open' check (status in ('open','added','dropped')),
  resolved_at timestamptz, resolved_by_name text,
  created_by uuid, created_by_name text, created_at timestamptz default now(), updated_by_name text, updated_at timestamptz default now());
alter table public.tpo_pm_requests enable row level security;
create trigger tpo_pm_requests_stamp before insert or update on public.tpo_pm_requests for each row execute function public.tpo_stamp();
create policy tpo_pm_requests_read on public.tpo_pm_requests for select using (public.hub_can_tpo());
create policy tpo_pm_requests_ins on public.tpo_pm_requests for insert with check (public.hub_can_tpo());
create policy tpo_pm_requests_upd on public.tpo_pm_requests for update using (public.hub_can_tpo()) with check (public.hub_can_tpo());
