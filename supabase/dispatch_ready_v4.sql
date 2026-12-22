-- Franchisee invoice value from the console: the totals on the attached MARG proforma and invoice (null until attached there).
alter table public.fr_orders add column if not exists proforma_amount numeric(14,2);
alter table public.fr_orders add column if not exists invoice_amount numeric(14,2);
