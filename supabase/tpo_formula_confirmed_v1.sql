-- "Confirmed correct": the formula code a person confirmed for this product although its approval points elsewhere.
-- The mark counts only while it equals formula_code, so choosing another formula clears it by itself.
alter table public.tpo_product_formula add column if not exists confirmed_formula text;
