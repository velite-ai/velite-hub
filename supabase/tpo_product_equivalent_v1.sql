-- Equivalent (Eq.) product kept on the product master, so new orders for the product pick it up
alter table public.tpo_products add column if not exists equivalent_product_id uuid references public.tpo_eq_products(id) on delete set null;
create index if not exists tpo_products_eq_idx on public.tpo_products(equivalent_product_id);
