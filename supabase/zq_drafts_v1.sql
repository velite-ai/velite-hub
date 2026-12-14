-- Approver's work-in-progress pricing (formula, packing, margin, misc items, typed price) so a reload or a second approver does not lose it.
-- Keyed by request and line number (line ids change when a request is edited). Approvers only. Removed when the request is approved or edited.
create table if not exists public.zq_drafts (
  request_id uuid not null references public.zq_requests(id) on delete cascade, line_no int not null,
  data jsonb not null default '{}'::jsonb, by_name text, updated_at timestamptz not null default now(),
  primary key (request_id, line_no)
);
alter table public.zq_drafts enable row level security;
drop policy if exists zq_drafts_all on public.zq_drafts;
create policy zq_drafts_all on public.zq_drafts for all using (public.hub_can_quotes_admin()) with check (public.hub_can_quotes_admin());
