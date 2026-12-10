-- Selling price and MRP of each BOM formula, copied from the BOM app by bom-sync.
-- Kept apart from bom_formulas on purpose: view-only logins can read formulas but must not see prices.
create table if not exists public.bom_formula_prices (
  code text primary key,
  sell_price numeric,
  mrp numeric,
  sell_price_date date,
  synced_at timestamptz default now()
);
alter table public.bom_formula_prices enable row level security;
drop policy if exists bom_formula_prices_read on public.bom_formula_prices;
create policy bom_formula_prices_read on public.bom_formula_prices for select to authenticated using (public.hub_can_tpo());
