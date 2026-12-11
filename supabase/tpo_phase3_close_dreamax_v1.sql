-- Third-party orders (Dec 2026): PO number, closing reasons with partial supply, Dreamax MRP / export country.
alter table public.tpo_orders
  add column if not exists po_number text,
  add column if not exists ordered_qty numeric,          -- the quantity first ordered; set when the first partial supply is recorded
  add column if not exists close_reason text check (close_reason in ('cancelled', 'supplied')),
  add column if not exists closed_note text,
  add column if not exists mrp_option text check (mrp_option in ('with', 'without')),
  add column if not exists export_country text check (export_country in ('Philippines', 'UAE'));

-- every supply (partial or final) of an order: how much, when, on which invoice
create table if not exists public.tpo_order_supplies (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.tpo_orders(id) on delete cascade,
  supplied_qty numeric not null check (supplied_qty > 0),
  dispatch_date date not null,
  invoice_no text not null,
  balance_after numeric not null default 0,
  final boolean not null default false,
  note text,
  created_by uuid, created_by_name text, created_at timestamptz default now(), updated_by_name text, updated_at timestamptz default now());
alter table public.tpo_order_supplies enable row level security;
create trigger tpo_order_supplies_stamp before insert or update on public.tpo_order_supplies for each row execute function public.tpo_stamp();
create policy tpo_order_supplies_read on public.tpo_order_supplies for select using (public.hub_can_tpo());
create policy tpo_order_supplies_ins on public.tpo_order_supplies for insert with check (public.hub_can_tpo());
create index if not exists tpo_order_supplies_order on public.tpo_order_supplies(order_id);
