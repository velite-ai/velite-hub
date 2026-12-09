-- Raw material needed for pending third-party orders: a read-only copy of the BOM app's formulas and rates (loaded from its export file),
-- and the one-time link from an order's product (brand + pack size) to a BOM formula.
create table if not exists public.bom_formulas (
  code text primary key, name text not null, brand text, fill_ml numeric, fill_unit text, batch_kg numeric not null default 100, batch_pcs numeric,
  ingredients jsonb not null default '[]', packing jsonb not null default '[]', wastage_pct numeric, version int,
  validated_at timestamptz, validated_by text, validated_version int, bom_updated_at timestamptz, synced_at timestamptz not null default now());
create table if not exists public.bom_raw_materials (
  id text primary key, name text not null, inci text, fn text, phase text, current_rate numeric, moq numeric, synced_at timestamptz not null default now());
create table if not exists public.bom_packing_items (
  id text primary key, name text not null, category text, unit text, current_rate numeric, moq numeric, synced_at timestamptz not null default now());
create table if not exists public.bom_sync_log (
  id uuid primary key default gen_random_uuid(), synced_at timestamptz not null default now(), by_name text, exported_at timestamptz,
  formulas int, raw_materials int, packing_items int);
create table if not exists public.tpo_product_formula (
  id uuid primary key default gen_random_uuid(), product_key text not null unique, brand_name text, pack_size text, formula_code text,
  created_by uuid, created_by_name text, created_at timestamptz default now(), updated_by_name text, updated_at timestamptz default now());

do $$ declare t text; begin
  foreach t in array array['bom_formulas','bom_raw_materials','bom_packing_items','bom_sync_log','tpo_product_formula'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy %I on public.%I for select using (public.hub_can_tpo())', t||'_read', t);
    execute format('create policy %I on public.%I for insert with check (public.hub_can_tpo())', t||'_ins', t);
    execute format('create policy %I on public.%I for update using (public.hub_can_tpo()) with check (public.hub_can_tpo())', t||'_upd', t);
    execute format('create policy %I on public.%I for delete using (public.hub_can_tpo())', t||'_del', t);
  end loop;
end $$;
create trigger tpo_product_formula_stamp before insert or update on public.tpo_product_formula for each row execute function public.tpo_stamp();

-- v1b: the BOM's approval numbers and the formula each is linked to
create table if not exists public.bom_approvals (
  approval_no text primary key, entity text, cosmetic_name text, product_name text, category text, formula_code text, synced_at timestamptz not null default now());
alter table public.bom_approvals enable row level security;
create policy bom_approvals_read on public.bom_approvals for select using (public.hub_can_tpo());
create policy bom_approvals_ins on public.bom_approvals for insert with check (public.hub_can_tpo());
create policy bom_approvals_upd on public.bom_approvals for update using (public.hub_can_tpo()) with check (public.hub_can_tpo());
create policy bom_approvals_del on public.bom_approvals for delete using (public.hub_can_tpo());
alter table public.bom_sync_log add column if not exists approvals int;
