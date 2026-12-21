-- Dispatch board, step 1 (Dec 2026): boxes PACKED against third-party orders, and PI / payment per order.
-- Head Office types a packing slip (order, boxes, date, slip no.) when the store hands it over.
-- Ready = packed boxes minus boxes already dispatched. The board counts only bills made after READY_FROM (src/lib/dispatchReady.js): a fresh start.
create table if not exists public.dispatch_packed (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.tpo_orders(id) on delete cascade,
  boxes integer not null check (boxes > 0),
  packed_on date not null default ((now() at time zone 'Asia/Kolkata')::date),
  slip_no text,
  note text,
  created_by uuid default auth.uid(),
  created_by_name text,
  created_at timestamptz not null default now(),
  cancelled_at timestamptz,
  cancel_reason text
);
create index if not exists dispatch_packed_order_idx on public.dispatch_packed (order_id);

-- one row per order: the PI state and the payment received, typed by Head Office (information and warnings only, never a block)
create table if not exists public.dispatch_order_info (
  order_id uuid primary key references public.tpo_orders(id) on delete cascade,
  pi_state text not null default 'none' check (pi_state in ('none','made','shared')),
  received numeric(14,2),
  updated_by_name text,
  updated_at timestamptz not null default now()
);

alter table public.dispatch_packed enable row level security;
alter table public.dispatch_order_info enable row level security;
drop policy if exists dpk_read on public.dispatch_packed; create policy dpk_read on public.dispatch_packed for select using (public.hub_can_tpo());
drop policy if exists dpk_ins on public.dispatch_packed;  create policy dpk_ins on public.dispatch_packed for insert with check (public.hub_can_tpo());
drop policy if exists dpk_upd on public.dispatch_packed;  create policy dpk_upd on public.dispatch_packed for update using (public.hub_can_tpo()) with check (public.hub_can_tpo());
drop policy if exists doi_read on public.dispatch_order_info; create policy doi_read on public.dispatch_order_info for select using (public.hub_can_tpo());
drop policy if exists doi_ins on public.dispatch_order_info;  create policy doi_ins on public.dispatch_order_info for insert with check (public.hub_can_tpo());
drop policy if exists doi_upd on public.dispatch_order_info;  create policy doi_upd on public.dispatch_order_info for update using (public.hub_can_tpo()) with check (public.hub_can_tpo());
