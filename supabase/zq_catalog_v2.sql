-- Quotes: an approval can be tagged on many BOM formulas (formula tag "apn", e.g. RVH-15 on every NANO-50 sunscreen). zq_catalog now also lists them per approval as `tagged` (code + name only, no costs).
create or replace function public.zq_catalog() returns jsonb language sql stable security definer set search_path = public as $$
  select case when not public.hub_can_quotes() then '{}'::jsonb else jsonb_build_object(
    'approvals', coalesce((select jsonb_agg(jsonb_build_object('no', coalesce(a.approval_number, b.approval_no), 'cosmetic', coalesce(a.cosmetic_name, b.cosmetic_name), 'products', coalesce(a.product_names, b.product_name), 'ingredients', a.ingredients_list, 'formula', b.formula_code,
        'tagged', (select coalesce(jsonb_agg(jsonb_build_object('code', c.code, 'name', f.name) order by f.name), '[]'::jsonb)
                   from public.bom_formula_costs c join public.bom_formulas f on f.code = c.code
                   where (c.cats->>'approved') = 'true' and coalesce(c.cats->>'apn','') <> ''
                     and upper(regexp_replace(c.cats->>'apn', '[^A-Za-z0-9]', '', 'g')) = upper(regexp_replace(coalesce(a.approval_number, b.approval_no), '[^A-Za-z0-9]', '', 'g')))) order by coalesce(a.approval_number, b.approval_no))
      from (select * from public.tpo_approvals where is_active) a full join public.bom_approvals b on b.approval_no = a.approval_number), '[]'::jsonb),
    'formulas', coalesce((select jsonb_agg(jsonb_build_object('code', f.code, 'name', f.name, 'brand', f.brand, 'pcs', f.batch_pcs,
        'pack', (select coalesce(jsonb_agg(jsonb_build_object('id', p->>'pmId', 'qty', (p->>'qty')::numeric)), '[]'::jsonb) from jsonb_array_elements(f.packing) p)) order by f.name) from public.bom_formulas f), '[]'::jsonb),
    'packing', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'category', category) order by name) from public.bom_packing_items), '[]'::jsonb)) end $$;
revoke all on function public.zq_catalog() from public, anon; grant execute on function public.zq_catalog() to authenticated;
