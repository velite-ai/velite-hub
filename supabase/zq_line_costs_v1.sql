-- Quotes: the cost and the price build-up of an approved line are approvers-only. They used to sit on zq_line_prices (readable by preparers for approved quotes).
-- zq_line_costs has no insert/update/delete policy for users: it is written only by zq_approve (security definer).
-- (Applied live as migration "zq_line_costs_v1"; zq_approve is replaced there too - see supabase/zq_foundation_v1.sql for the validity wording and expiry job.)
create table if not exists public.zq_line_costs (
  line_id uuid primary key references public.zq_request_lines(id) on delete cascade,
  request_id uuid not null references public.zq_requests(id) on delete cascade,
  cost_pc numeric,
  build jsonb,
  set_at timestamptz not null default now()
);
create index if not exists zq_line_costs_request on public.zq_line_costs(request_id);
alter table public.zq_line_costs enable row level security;
drop policy if exists zq_costs_read on public.zq_line_costs;
create policy zq_costs_read on public.zq_line_costs for select using (public.hub_can_quotes_admin());
insert into public.zq_line_costs(line_id, request_id, cost_pc, build)
  select line_id, request_id, cost_pc, build from public.zq_line_prices where cost_pc is not null or build is not null on conflict (line_id) do nothing;
alter table public.zq_line_prices drop column if exists cost_pc;
alter table public.zq_line_prices drop column if exists build;
-- zq_approve now writes price + note to zq_line_prices and cost_pc + build to zq_line_costs (full function applied live).
