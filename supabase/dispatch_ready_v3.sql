-- Dispatch board (Dec 2026): the ACTUAL invoice value, typed by Head Office, replaces the order value (production never matches the order exactly).
-- Payment received is compared with this figure.
alter table public.dispatch_order_info add column if not exists invoice_value numeric(14,2);
