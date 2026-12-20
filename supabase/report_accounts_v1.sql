-- Velite Hub: a short, mostly-taps daily report for the accounts person (profile.report_template = 'accounts').
-- The compliance tracker keeps one status per item and company between days, so the report only needs what changed.
alter table public.hub_profiles add column if not exists report_template text;

create table if not exists public.hub_report_tracker (
  user_id uuid not null references auth.users(id) on delete cascade,
  item text not null,
  company text not null,
  status text not null check (status in ('not_started','in_progress','done')),
  updated_at timestamptz not null default now(),
  primary key (user_id, item, company)
);
alter table public.hub_report_tracker enable row level security;
drop policy if exists rt_own on public.hub_report_tracker;
create policy rt_own on public.hub_report_tracker for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists rt_owner_read on public.hub_report_tracker;
create policy rt_owner_read on public.hub_report_tracker for select to authenticated using (public.hub_is_owner());
revoke all on public.hub_report_tracker from anon;
grant select, insert, update, delete on public.hub_report_tracker to authenticated;

update public.hub_profiles set report_template = 'accounts' where id = 'b9525ba0-3c19-4f4a-9862-6752825c8aaf';
