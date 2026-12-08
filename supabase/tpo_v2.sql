-- Third-party orders v2: the three master lists the old tracker also had (Eq. Products, Velite Products, Packing Materials) and a link from an order to its equivalent product.
create table if not exists public.tpo_eq_products (
  id uuid primary key default gen_random_uuid(), legacy_id text unique,
  product_name text not null, category text, pack_size text, description text, is_active boolean not null default true,
  created_by uuid, created_by_name text, created_at timestamptz default now(), updated_by_name text, updated_at timestamptz default now());
create unique index if not exists tpo_eq_products_name on public.tpo_eq_products (lower(product_name), coalesce(pack_size, ''));

create table if not exists public.tpo_velite_products (
  id uuid primary key default gen_random_uuid(), legacy_id text unique,
  product_name text not null, category text, pack_size text, composition text, mrp text, notes text, is_active boolean not null default true,
  created_by uuid, created_by_name text, created_at timestamptz default now(), updated_by_name text, updated_at timestamptz default now());
create unique index if not exists tpo_velite_products_name on public.tpo_velite_products (lower(product_name), coalesce(pack_size, ''));

create table if not exists public.tpo_packing_materials (
  id uuid primary key default gen_random_uuid(), legacy_id text unique,
  material_name text not null, material_type text, supplier text, specification text, unit text, stock_qty numeric, reorder_level numeric, notes text, is_active boolean not null default true,
  created_by uuid, created_by_name text, created_at timestamptz default now(), updated_by_name text, updated_at timestamptz default now());
create unique index if not exists tpo_packing_materials_name on public.tpo_packing_materials (lower(material_name), coalesce(supplier, ''));

alter table public.tpo_orders add column if not exists equivalent_product_id uuid references public.tpo_eq_products(id) on delete set null;

do $$ declare t text; begin
  foreach t in array array['tpo_eq_products','tpo_velite_products','tpo_packing_materials'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create trigger %I before insert or update on public.%I for each row execute function public.tpo_stamp()', t||'_stamp', t);
    execute format('create policy %I on public.%I for select using (public.hub_can_tpo())', t||'_read', t);
    execute format('create policy %I on public.%I for insert with check (public.hub_can_tpo())', t||'_ins', t);
    execute format('create policy %I on public.%I for update using (public.hub_can_tpo()) with check (public.hub_can_tpo())', t||'_upd', t);
  end loop;
end $$;

create policy tpo_eq_products_del on public.tpo_eq_products for delete using (public.hub_is_owner());
create policy tpo_velite_products_del on public.tpo_velite_products for delete using (public.hub_is_owner());
create policy tpo_packing_materials_del on public.tpo_packing_materials for delete using (public.hub_is_owner());
alter publication supabase_realtime add table public.tpo_eq_products, public.tpo_velite_products, public.tpo_packing_materials;
