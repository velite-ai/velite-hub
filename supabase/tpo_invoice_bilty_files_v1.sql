-- Third-Party orders: invoice PDF and bilty / LR copy, attached to the dispatch email (applied live as tpo_invoice_bilty_files_v1).
alter table public.tpo_orders add column if not exists invoice_path text, add column if not exists bilty_path text;
alter table public.tpo_dispatch_mails add column if not exists attachments jsonb;
