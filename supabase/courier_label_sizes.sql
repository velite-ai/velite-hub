-- Courier: label and envelope sizes added by the team, shared by everyone with Courier access. Removing a size only hides it.
create table if not exists public.courier_label_sizes (
  id uuid primary key default gen_random_uuid(), name text not null check (length(btrim(name)) between 2 and 40), kind text not null check (kind in ('label','envelope')),
  w_mm numeric(6,1) not null check (w_mm between 40 and 450), h_mm numeric(6,1) not null check (h_mm between 40 and 450),
  active boolean not null default true, created_by_name text default public.hub_my_name(), created_at timestamptz not null default now());
alter table public.courier_label_sizes enable row level security;
drop policy if exists cls_read on public.courier_label_sizes; create policy cls_read on public.courier_label_sizes for select using (public.hub_can_courier());
drop policy if exists cls_ins on public.courier_label_sizes;  create policy cls_ins on public.courier_label_sizes for insert with check (public.hub_can_courier());
drop policy if exists cls_upd on public.courier_label_sizes;  create policy cls_upd on public.courier_label_sizes for update using (public.hub_can_courier()) with check (public.hub_can_courier());
revoke all on public.courier_label_sizes from anon;
