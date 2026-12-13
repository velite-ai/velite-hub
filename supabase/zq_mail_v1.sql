-- Quotes: log of quotes emailed to parties from the Hub. Written only by the zq-send-mail edge function (service role).
create table if not exists public.zq_mails (
  id bigserial primary key,
  request_id uuid not null references public.zq_requests(id) on delete cascade,
  to_addrs text[] not null, cc_addrs text[] not null default '{}',
  subject text not null, body text not null, attachments jsonb not null default '[]',
  status text not null check (status in ('sent','failed')), error text, provider_id text,
  sent_by uuid, sent_by_name text, sent_at timestamptz not null default now()
);
create index if not exists zq_mails_req_idx on public.zq_mails(request_id, sent_at desc);
alter table public.zq_mails enable row level security;
drop policy if exists zq_mails_read on public.zq_mails;
create policy zq_mails_read on public.zq_mails for select using (public.hub_can_quotes());
