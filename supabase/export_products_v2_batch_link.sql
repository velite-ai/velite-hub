-- Export products: the name Batch Detail uses for the same product, when it differs ("ACNEMIST GEL 100G" for "ACNEMIST ANTI ACNE MOISTURIZING GEL 100G").
-- The shipment's batch list searches both names. Nothing existing is changed; the column starts empty.
alter table public.exp_products add column if not exists batch_product_name text;
