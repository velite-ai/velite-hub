-- Regulatory watch: the department(s) a reviewer chose for a notice (empty = worked out from the keywords in the app).
alter table public.hub_reg_updates add column if not exists departments text[] not null default '{}';
