-- Regulatory watch, phase B: AI draft summaries (stored on the notice) and the email digest settings. Already applied.
alter table public.hub_reg_updates add column if not exists ai_summary jsonb, add column if not exists ai_summary_at timestamptz, add column if not exists ai_summary_by text;
create table if not exists public.hub_reg_settings (
  id int primary key default 1 check (id = 1),
  digest_mode text not null default 'off' check (digest_mode in ('off','daily','weekly')),
  digest_emails text[] not null default '{}',
  min_relevance text not null default 'medium' check (min_relevance in ('high','medium')),
  last_digest_at timestamptz, updated_by_name text, updated_at timestamptz default now());
insert into public.hub_reg_settings (id) values (1) on conflict (id) do nothing;
alter table public.hub_reg_settings enable row level security;
create policy hub_reg_settings_read on public.hub_reg_settings for select using (public.hub_can_edit_ipr());
create policy hub_reg_settings_upd on public.hub_reg_settings for update using (public.hub_is_owner()) with check (public.hub_is_owner());
-- daily 9:00 AM India time (03:30 UTC): pg_cron job 'reg-digest-daily' calls the reg-watch function with {"action":"digest"} and the private key in hub_reg_config.
