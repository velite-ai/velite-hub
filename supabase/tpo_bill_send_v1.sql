-- Send the dispatch email / WhatsApp from a consignment (a bill = invoice + builty, covering one or several orders of the party).
-- The log rows can now belong to a bill instead of one order. Additive; older rows are unchanged.
alter table public.tpo_dispatch_mails alter column order_id drop not null;
alter table public.tpo_dispatch_mails add column if not exists entry_id uuid references public.dispatch_entries(id) on delete cascade;
alter table public.tpo_dispatch_mails add column if not exists attachments jsonb;
do $$ begin
  alter table public.tpo_dispatch_mails add constraint tpo_dispatch_mails_target_chk check (order_id is not null or entry_id is not null);
exception when duplicate_object then null; end $$;
create index if not exists tpo_dispatch_mails_entry_idx on public.tpo_dispatch_mails (entry_id, sent_at desc) where entry_id is not null;
alter table public.tpo_wa_messages add column if not exists entry_id uuid references public.dispatch_entries(id) on delete set null;
create index if not exists tpo_wa_messages_entry_idx on public.tpo_wa_messages (entry_id, created_at desc) where entry_id is not null;
