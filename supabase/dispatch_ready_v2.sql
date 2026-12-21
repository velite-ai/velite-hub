-- Dispatch board step 3 (Dec 2026): franchisee orders. Packing slips and PI / payment can now be typed against a console order (fr_orders.id)
-- as well as a third-party order. Exactly one of order_id / fr_order_id is set on each row.
alter table public.dispatch_packed alter column order_id drop not null;
alter table public.dispatch_packed add column if not exists fr_order_id text;
do $$ begin
  alter table public.dispatch_packed add constraint dispatch_packed_one_order check ((order_id is not null)::int + (fr_order_id is not null)::int = 1);
exception when duplicate_object then null; end $$;
create index if not exists dispatch_packed_fr_idx on public.dispatch_packed (fr_order_id);

alter table public.dispatch_order_info drop constraint if exists dispatch_order_info_pkey;
alter table public.dispatch_order_info add column if not exists id uuid not null default gen_random_uuid();
alter table public.dispatch_order_info add primary key (id);
alter table public.dispatch_order_info alter column order_id drop not null;
alter table public.dispatch_order_info add column if not exists fr_order_id text;
do $$ begin alter table public.dispatch_order_info add constraint dispatch_order_info_order_key unique (order_id); exception when duplicate_object or duplicate_table then null; end $$;
do $$ begin alter table public.dispatch_order_info add constraint dispatch_order_info_fr_key unique (fr_order_id); exception when duplicate_object or duplicate_table then null; end $$;
do $$ begin
  alter table public.dispatch_order_info add constraint dispatch_order_info_one_order check ((order_id is not null)::int + (fr_order_id is not null)::int = 1);
exception when duplicate_object then null; end $$;
