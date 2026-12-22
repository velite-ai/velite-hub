-- Common product master, step 2 (Dec 2026): orders, quotes and batches choose the product from the BOM products.
-- The list has no prices, costs, ingredients or party names, so everyone who enters orders, quotes or batches may read it.
create or replace function public.hub_can_product_master() returns boolean language sql stable security definer set search_path to 'public' as $$
  select coalesce(public.hub_can_tpo(), false) or coalesce(public.hub_can_quotes(), false) or coalesce(public.hub_can_batch_edit(), false) $$;

create or replace function public.product_master_list() returns jsonb language plpgsql stable security definer set search_path to 'public' as $$
begin
  if not public.hub_can_product_master() then raise exception 'No access to the product list'; end if;
  return jsonb_build_object(
    'formulas', (select coalesce(jsonb_agg(jsonb_build_object('code', f.code, 'name', f.name, 'fill', f.fill_ml, 'unit', f.fill_unit, 'approval', nullif(btrim(c.cats->>'apn'), ''), 'approved', coalesce(c.cats->>'approved', '') = 'true') order by f.name), '[]'::jsonb)
       from public.bom_formulas f left join public.bom_formula_costs c on c.code = f.code),
    'names', (select coalesce(jsonb_agg(jsonb_build_object('n', l.brand_name, 'p', l.pack_size, 'c', l.formula_code)), '[]'::jsonb)
       from public.tpo_product_formula l where l.formula_code is not null and l.confirmed_formula = l.formula_code));
end $$;

-- p_items: [{ "name", "pack", "code" }]: a person chose this BOM product for this name. A link confirmed earlier is never changed here (Product Master does that). Returns how many were saved.
create or replace function public.product_master_link(p_items jsonb) returns integer language plpgsql security definer set search_path to 'public' as $$
declare x record; k text; n integer := 0; c integer;
begin
  if not public.hub_can_product_master() then raise exception 'No access to the product list'; end if;
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) > 50 then raise exception 'Send a list of up to 50 products'; end if;
  for x in select left(btrim(v->>'name'), 300) nm, left(btrim(coalesce(v->>'pack', '')), 60) pk, v->>'code' cd from jsonb_array_elements(p_items) v loop
    -- the same key as keyOf() in the app
    k := regexp_replace(upper(coalesce(x.nm, '')), '[^A-Z0-9]', '', 'g');
    if k = '' or not exists (select 1 from public.bom_formulas f where f.code = x.cd) then continue; end if;
    k := k || '|' || regexp_replace(regexp_replace(upper(x.pk), '(\d)\s*(GMS?|GRAMS?)\M', '\1G', 'g'), '[^A-Z0-9]', '', 'g');
    insert into public.tpo_product_formula as t (product_key, brand_name, pack_size, formula_code, confirmed_formula) values (k, x.nm, x.pk, x.cd, x.cd)
      on conflict (product_key) do update set formula_code = excluded.formula_code, confirmed_formula = excluded.confirmed_formula
      where t.formula_code is null or t.confirmed_formula is distinct from t.formula_code;
    get diagnostics c = row_count; n := n + c;
  end loop;
  return n;
end $$;
revoke all on function public.hub_can_product_master(), public.product_master_list(), public.product_master_link(jsonb) from public, anon;
grant execute on function public.hub_can_product_master(), public.product_master_list(), public.product_master_link(jsonb) to authenticated;
