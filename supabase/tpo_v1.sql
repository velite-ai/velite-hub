-- Third-party orders (replaces the Emergent "Velite Order Tracker"): parties, products, agreed commercials, approvals, orders and packing materials.
alter table public.hub_profiles add column if not exists tpo_access boolean not null default false;

create or replace function public.hub_can_tpo() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.hub_profiles where id = auth.uid() and status = 'approved' and (role = 'owner' or tpo_access)) $$;

create or replace function public.hub_admin_set_tpo(p_user uuid, p_on boolean) returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.hub_is_owner() then raise exception 'Owners only'; end if;
  update public.hub_profiles set tpo_access = p_on where id = p_user;
end $$;

create or replace function public.tpo_stamp() returns trigger language plpgsql security definer set search_path = public as $$
declare me text := public.hub_my_name();
begin
  if tg_op = 'INSERT' then new.created_by := auth.uid(); new.created_by_name := coalesce(new.created_by_name, me); new.created_at := coalesce(new.created_at, now()); end if;
  new.updated_at := now(); new.updated_by_name := me;
  return new;
end $$;

create table if not exists public.tpo_parties (
  id uuid primary key default gen_random_uuid(), legacy_id text unique,
  name text not null, name_norm text, location text, state text, region text, is_active boolean not null default true,
  email text, phone text, billing_address text, delivery_address text, delivery_type text, dispatch_through text, gst_no text,
  customer_care_no text, customer_care_email text, extra jsonb not null default '{}', notes text,
  created_by uuid, created_by_name text, created_at timestamptz default now(), updated_by_name text, updated_at timestamptz default now());
create index if not exists tpo_parties_name on public.tpo_parties (name_norm);

create table if not exists public.tpo_products (
  id uuid primary key default gen_random_uuid(), legacy_id text unique,
  brand_name text not null, brand_norm text, pack_size text, classification text, is_active boolean not null default true,
  party_legacy_ids text[] not null default '{}', composition text, instruction text, approval_number text, mrp text, comparative_product_name text, extra jsonb not null default '{}',
  created_by uuid, created_by_name text, created_at timestamptz default now(), updated_by_name text, updated_at timestamptz default now());
create index if not exists tpo_products_name on public.tpo_products (brand_norm);

create table if not exists public.tpo_commercials (
  id uuid primary key default gen_random_uuid(), legacy_id text unique,
  source_list text, party_id uuid references public.tpo_parties(id) on delete cascade, product_id uuid references public.tpo_products(id) on delete cascade,
  parallel_velite_product text, shipper_with_box_name text, primary_pack text, rate_per_unit_ex_gst numeric, rate_notes text, gst_percent numeric not null default 18,
  approval_no text, is_active boolean not null default true, notes text,
  created_by uuid, created_by_name text, created_at timestamptz default now(), updated_by_name text, updated_at timestamptz default now());
create index if not exists tpo_comm_party on public.tpo_commercials (party_id);
create index if not exists tpo_comm_product on public.tpo_commercials (product_id);

create table if not exists public.tpo_approvals (
  id uuid primary key default gen_random_uuid(), legacy_id text unique,
  approval_number text not null, category text not null default 'cosmetics', cosmetic_name text, product_names text, page_no text, ingredients_list text,
  is_active boolean not null default true, notes text,
  created_by uuid, created_by_name text, created_at timestamptz default now(), updated_by_name text, updated_at timestamptz default now());
create unique index if not exists tpo_approvals_no on public.tpo_approvals (lower(approval_number));

create table if not exists public.tpo_orders (
  id uuid primary key default gen_random_uuid(), legacy_id text unique,
  order_date date, advance_received_date date, expected_dispatch_date date, actual_order_date date,
  company_name text, dealing_hand text, brand_name text, pack_size text, order_qty text, qty numeric,
  email_address text, contact_no text, billing_address text, delivery_address text, delivery_type text, dispatch_through text,
  composition text, instruction text, customer_care_info text, rate_checked text not null default 'No', retention_approval_number text, gst_no text,
  mrp text, order_price text, order_value numeric not null default 0, upload_url text,
  order_status text not null default 'New', batch_status text not null default 'No Status', remarks text, order_type text, classification text, key_ingredients text,
  party_id uuid references public.tpo_parties(id) on delete set null, product_id uuid references public.tpo_products(id) on delete set null, ppc_id uuid references public.tpo_commercials(id) on delete set null,
  default_rate_per_unit_ex_gst numeric, default_primary_pack text, default_shipper_with_box text, packing_overall_status text not null default 'Not Added',
  created_by uuid, created_by_name text, created_at timestamptz default now(), updated_by_name text, updated_at timestamptz default now(), deleted_at timestamptz, deleted_by_name text);
create index if not exists tpo_orders_party on public.tpo_orders (party_id);
create index if not exists tpo_orders_status on public.tpo_orders (order_status, batch_status);
create index if not exists tpo_orders_date on public.tpo_orders (actual_order_date desc);

create table if not exists public.tpo_packing (
  id uuid primary key default gen_random_uuid(), legacy_id text unique,
  order_id uuid not null references public.tpo_orders(id) on delete cascade,
  item_type text not null, required_qty int not null default 0, available_qty int not null default 0, availability_status text not null default 'Not Available', remarks text,
  created_by uuid, created_by_name text, created_at timestamptz default now(), updated_by_name text, updated_at timestamptz default now());
create index if not exists tpo_packing_order on public.tpo_packing (order_id);

do $$ declare t text; begin
  foreach t in array array['tpo_parties','tpo_products','tpo_commercials','tpo_approvals','tpo_orders','tpo_packing'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create trigger %I before insert or update on public.%I for each row execute function public.tpo_stamp()', t||'_stamp', t);
    execute format('create policy %I on public.%I for select using (public.hub_can_tpo())', t||'_read', t);
    execute format('create policy %I on public.%I for insert with check (public.hub_can_tpo())', t||'_ins', t);
    execute format('create policy %I on public.%I for update using (public.hub_can_tpo()) with check (public.hub_can_tpo())', t||'_upd', t);
    execute format('create policy %I on public.%I for delete using (public.hub_is_owner())', t||'_del', t);
  end loop;
end $$;
alter publication supabase_realtime add table public.tpo_parties, public.tpo_products, public.tpo_commercials, public.tpo_approvals, public.tpo_orders, public.tpo_packing;

-- the overall packing status of an order follows its packing materials (Not Added / Not Available / Partial / Available)
create or replace function public.tpo_packing_roll() returns trigger language plpgsql security definer set search_path = public as $$
declare oid uuid := coalesce(new.order_id, old.order_id); s text;
begin
  select case when count(*) = 0 then 'Not Added' when bool_or(availability_status = 'Not Available') then 'Not Available' when bool_or(availability_status = 'Partial') then 'Partial' else 'Available' end
    into s from public.tpo_packing where order_id = oid;
  update public.tpo_orders set packing_overall_status = coalesce(s, 'Not Added') where id = oid;
  return null;
end $$;
create trigger tpo_packing_roll after insert or update or delete on public.tpo_packing for each row execute function public.tpo_packing_roll();
