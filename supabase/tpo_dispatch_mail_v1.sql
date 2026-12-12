-- Third-Party Orders: the log of dispatch emails sent to parties from the Hub (written only by the tpo-dispatch-mail function).
create table if not exists public.tpo_dispatch_mails (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.tpo_orders(id) on delete cascade,
  channel text not null default 'email',
  to_addrs text[] not null default '{}', cc_addrs text[] not null default '{}',
  subject text, body text,
  status text not null check (status in ('sent','failed')), error text, provider_id text,
  sent_by uuid, sent_by_name text, sent_at timestamptz not null default now()
);
create index if not exists tpo_dispatch_mails_order_idx on public.tpo_dispatch_mails(order_id, sent_at desc);
alter table public.tpo_dispatch_mails enable row level security;
drop policy if exists tpo_dispatch_mails_read on public.tpo_dispatch_mails;
create policy tpo_dispatch_mails_read on public.tpo_dispatch_mails for select using (public.hub_can_tpo());
