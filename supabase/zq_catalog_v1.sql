-- Quotes: what a preparer may look up (approvals, formulas, packing names - no rates or costs), and what approvers may read (BOM costs and packing rates).
create or replace function public.zq_catalog() returns jsonb language sql stable security definer set search_path = public as $$
  select case when not public.hub_can_quotes() then '{}'::jsonb else jsonb_build_object(
    'approvals', coalesce((select jsonb_agg(jsonb_build_object('no', coalesce(a.approval_number, b.approval_no), 'cosmetic', coalesce(a.cosmetic_name, b.cosmetic_name), 'products', coalesce(a.product_names, b.product_name), 'ingredients', a.ingredients_list, 'formula', b.formula_code) order by coalesce(a.approval_number, b.approval_no))
      from (select * from public.tpo_approvals where is_active) a full join public.bom_approvals b on b.approval_no = a.approval_number), '[]'::jsonb),
    'formulas', coalesce((select jsonb_agg(jsonb_build_object('code', f.code, 'name', f.name, 'brand', f.brand, 'pcs', f.batch_pcs,
        'pack', (select coalesce(jsonb_agg(jsonb_build_object('id', p->>'pmId', 'qty', (p->>'qty')::numeric)), '[]'::jsonb) from jsonb_array_elements(f.packing) p)) order by f.name) from public.bom_formulas f), '[]'::jsonb),
    'packing', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'category', category) order by name) from public.bom_packing_items), '[]'::jsonb)) end $$;
revoke all on function public.zq_catalog() from public, anon; grant execute on function public.zq_catalog() to authenticated;

create or replace function public.zq_cost_data() returns jsonb language sql stable security definer set search_path = public as $$
  select case when not public.hub_can_quotes_admin() then '{}'::jsonb else jsonb_build_object(
    'costs', coalesce((select jsonb_agg(jsonb_build_object('code', code, 'cats', cats, 'cost', cost)) from public.bom_formula_costs), '[]'::jsonb),
    'rates', coalesce((select jsonb_object_agg(id, current_rate) from public.bom_packing_items where current_rate is not null), '{}'::jsonb)) end $$;
revoke all on function public.zq_cost_data() from public, anon; grant execute on function public.zq_cost_data() to authenticated;
