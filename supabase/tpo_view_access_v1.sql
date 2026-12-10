-- Read-only views of the Third-Party module for named people:
--   'needs'   -> "Raw material needed" report (open orders + BOM formulas)
--   'packing' -> "Packing Materials" list (stock, what is on orders)
-- They never get the full Third-Party module: no parties, rates, prices, approvals; no writes.
alter table hub_profiles add column if not exists tpo_views text[] not null default '{}';

create or replace function public.hub_tpo_view(k text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.hub_profiles where id = auth.uid() and status = 'approved'
    and (role = 'owner' or tpo_access or k = any(tpo_views)))
$$;
create or replace function public.hub_tpo_view_any() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.hub_profiles where id = auth.uid() and status = 'approved'
    and (role = 'owner' or tpo_access or cardinality(tpo_views) > 0))
$$;

create or replace function public.hub_admin_set_tpo_views(p_user uuid, p_views text[]) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.hub_is_owner() then raise exception 'Owners only'; end if;
  update public.hub_profiles set tpo_views = coalesce((select array_agg(distinct v) from unnest(p_views) v where v in ('needs','packing')), '{}') where id = p_user;
end $$;

-- Orders without prices, rates, addresses, contacts
create or replace view public.tpo_orders_lite as
  select id, company_name, brand_name, pack_size, order_qty, qty, batch_status, order_status, order_date, actual_order_date,
         expected_dispatch_date, packing_overall_status, retention_approval_number, equivalent_product_id, deleted_at
  from public.tpo_orders where public.hub_tpo_view_any();
create or replace view public.tpo_packing_lite as
  select id, order_id, item_type, required_qty, available_qty, availability_status, kind, by_party, expected_date
  from public.tpo_packing where public.hub_tpo_view_any();
revoke all on public.tpo_orders_lite, public.tpo_packing_lite from public, anon;
grant select on public.tpo_orders_lite, public.tpo_packing_lite to authenticated;

-- BOM tables for the Raw material needed report, packing list for the Packing Materials list: read only
do $$ declare t text; begin
  foreach t in array array['bom_formulas','bom_raw_materials','bom_packing_items','tpo_product_formula'] loop
    execute format('drop policy if exists %I on public.%I', t||'_view_needs', t);
    execute format('create policy %I on public.%I for select using (public.hub_tpo_view(''needs''))', t||'_view_needs', t);
  end loop;
end $$;
drop policy if exists tpo_packing_materials_view_packing on public.tpo_packing_materials;
create policy tpo_packing_materials_view_packing on public.tpo_packing_materials for select using (public.hub_tpo_view('packing'));
drop policy if exists packing_photos_view on storage.objects;
create policy packing_photos_view on storage.objects for select using (bucket_id = 'packing-photos' and public.hub_tpo_view('packing'));
