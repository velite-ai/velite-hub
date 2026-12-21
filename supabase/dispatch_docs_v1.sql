-- Invoice and bilty / LR copy on a consignment (files live in the private tpo-proofs bucket, same rules as the order's files).
alter table public.dispatch_entries add column if not exists invoice_path text;
alter table public.dispatch_entries add column if not exists bilty_path text;
