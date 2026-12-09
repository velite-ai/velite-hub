-- Packing materials copied from the Purchase app (purchase.velite.in). One row per distinct item name.
alter table tpo_packing_materials add column if not exists purchase_key text;
alter table tpo_packing_materials add column if not exists source text;
alter table tpo_packing_materials add column if not exists synced_at timestamptz;
create unique index if not exists tpo_packing_materials_purchase_key_uq on tpo_packing_materials (purchase_key) where purchase_key is not null;
