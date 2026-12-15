-- Repeat quotes, strict rule: the rate is the BOM sell price of the ONE formula that matches (1) the product's brand name, (2) the approval number and (3) the pack size, exactly.
-- Anything else is "Not available in BOM" and must be added to the BOM first. No fallback to earlier quotes or the party master rate.
create or replace function public.zq_norm_name(t text) returns text language sql immutable as $$
  select regexp_replace(regexp_replace(lower(coalesce(t,'')), '\s*[0-9]+(\.[0-9]+)?\s*(ml|gm|g|kg|ltr|l|mg|pcs|tabs)\.?\s*$', ''), '[^a-z0-9]', '', 'g') $$;
create or replace function public.zq_pack_num(t text) returns numeric language sql immutable as $$
  select nullif((regexp_match(coalesce(t,''), '([0-9]+(?:\.[0-9]+)?)'))[1], '')::numeric $$;
create or replace function public.zq_apn_norm(t text) returns text language sql immutable as $$ select upper(regexp_replace(coalesce(t,''), '[^A-Za-z0-9]', '', 'g')) $$;

create or replace function public.zq_bom_cands(nm text) returns table(code text, name text, apn text, fill numeric, price numeric) language sql stable security definer set search_path = public as $$
  select f.code, f.name, public.zq_apn_norm(c.cats->>'apn'), public.zq_pack_num(f.fill_ml::text), p.sell_price
  from public.bom_formulas f join public.bom_formula_costs c on c.code = f.code left join public.bom_formula_prices p on p.code = f.code
  where (c.cats->>'approved') = 'true' and public.zq_norm_name(f.name) = nm $$;
revoke all on function public.zq_bom_cands(text) from public, anon, authenticated;

create or replace function public.zq_bom_match(p_product text, p_approval text, p_pack text) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare nm text := public.zq_norm_name(p_product); ap text := public.zq_apn_norm(p_approval); pk numeric := public.zq_pack_num(p_pack); n int; n_ap int; n_fit int; n_price int; hint jsonb; f record;
begin
  if nm = '' then return jsonb_build_object('status','no_product','message','Product name is missing.'); end if;
  if ap = '' then return jsonb_build_object('status','no_approval','message','No approval number: the BOM formula cannot be found.'); end if;
  if pk is null then return jsonb_build_object('status','no_pack','message','No pack size: the BOM formula cannot be found.'); end if;
  select count(*), count(*) filter (where apn = ap), count(*) filter (where apn = ap and fill = pk), count(distinct price) filter (where apn = ap and fill = pk and price > 0) into n, n_ap, n_fit, n_price from public.zq_bom_cands(nm);
  if n = 0 then
    select coalesce(jsonb_agg(jsonb_build_object('name', t.name, 'fill', t.fill_ml) order by t.name), '[]'::jsonb) into hint from (
      select f3.name, f3.fill_ml from public.bom_formulas f3 join public.bom_formula_costs c3 on c3.code = f3.code where (c3.cats->>'approved') = 'true' and public.zq_apn_norm(c3.cats->>'apn') = ap order by f3.name limit 12) t;
    return jsonb_build_object('status','no_product','message','Not available in BOM: no formula for this product. Add it to the BOM first, with approval ' || p_approval || ' and pack ' || p_pack || '.','hints', hint);
  end if;
  if n_ap = 0 then
    select coalesce(jsonb_agg(distinct apn), '[]'::jsonb) into hint from public.zq_bom_cands(nm);
    return jsonb_build_object('status','wrong_approval','message','In BOM, but not under approval ' || p_approval || '. Check the approval number tagged on the BOM formula.','hints', hint);
  end if;
  if n_fit = 0 then
    select coalesce(jsonb_agg(distinct fill), '[]'::jsonb) into hint from public.zq_bom_cands(nm) where apn = ap;
    return jsonb_build_object('status','wrong_pack','message','In BOM under ' || p_approval || ', but not for pack ' || p_pack || '. Add that pack size to the BOM first.','hints', hint);
  end if;
  if n_price = 0 then return jsonb_build_object('status','no_price','message','In BOM, but it has no sell price yet. Set the BOM sell price first.'); end if;
  if n_price > 1 then return jsonb_build_object('status','ambiguous','message','More than one BOM formula with different prices matches this product, approval and pack. Remove the duplicate in the BOM.'); end if;
  select * into f from public.zq_bom_cands(nm) where apn = ap and fill = pk and price > 0 order by code limit 1;
  return jsonb_build_object('status','ok','formula', jsonb_build_object('code', f.code, 'name', f.name, 'fill_ml', f.fill, 'sell_price', f.price));
end $$;
revoke all on function public.zq_bom_match(text, text, text) from public, anon; grant execute on function public.zq_bom_match(text, text, text) to authenticated;

drop function if exists public.zq_repeat_lookup(uuid, text, text, text, text);
create or replace function public.zq_repeat_lookup(p_party uuid, p_product text, p_approval text default null, p_label text default null, p_pack text default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare src jsonb; ap jsonb; com jsonb; lab jsonb; bm jsonb; a text := nullif(btrim(coalesce(p_approval,'')), ''); pn text := lower(btrim(coalesce(p_product,'')));
begin
  if not public.hub_can_quotes() then raise exception 'No access to Quotes'; end if;
  select jsonb_build_object('primary_pack', c.primary_pack, 'rate', c.rate_per_unit_ex_gst, 'rate_date', c.updated_at::date, 'notes', c.rate_notes)
    into com from public.tpo_commercials c left join public.tpo_products pr on pr.id = c.product_id
    where c.party_id = p_party and c.is_active and ((a is not null and c.approval_no = a) or lower(btrim(coalesce(pr.brand_name,''))) = pn)
    order by (c.approval_no = a) desc nulls last, (c.primary_pack is not null) desc, c.updated_at desc nulls last limit 1;
  bm := public.zq_bom_match(p_product, a, p_pack);
  if bm->>'status' = 'ok' then
    src := jsonb_build_object('origin','bom','quote_no','BOM sell price','date',current_date,'price',(bm->'formula'->>'sell_price')::numeric,'formula',bm->'formula'->>'code','formula_name',bm->'formula'->>'name','pack_size',p_pack);
  end if;
  if a is not null then
    select jsonb_build_object('found', true, 'cosmetic', coalesce(t.cosmetic_name, b.cosmetic_name), 'products', coalesce(t.product_names, b.product_name), 'active', coalesce(t.is_active, true), 'formula', b.formula_code)
      into ap from (select 1) x left join (select * from public.tpo_approvals where approval_number = a limit 1) t on true left join (select * from public.bom_approvals where approval_no = a limit 1) b on true
      where t.approval_number is not null or b.approval_no is not null;
  end if;
  if nullif(btrim(coalesce(p_label,'')),'') is not null then
    select coalesce(jsonb_agg(jsonb_build_object('name', m.material_name, 'stock', m.stock_qty)), '[]'::jsonb) into lab
      from (select material_name, stock_qty from public.tpo_packing_materials where is_active and material_name ilike '%' || btrim(p_label) || '%' order by material_name limit 5) m;
  end if;
  return jsonb_build_object('source', src, 'bom', bm, 'approval', coalesce(ap, jsonb_build_object('found', false)), 'commercial', com, 'labels', coalesce(lab, '[]'::jsonb));
end $$;
revoke all on function public.zq_repeat_lookup(uuid, text, text, text, text) from public, anon; grant execute on function public.zq_repeat_lookup(uuid, text, text, text, text) to authenticated;

-- the list of party-master products that cannot be priced from the BOM yet, with the reason
create or replace function public.zq_bom_gaps() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare out jsonb;
begin
  if not public.hub_can_quotes() then return '[]'::jsonb; end if;
  select coalesce(jsonb_agg(x order by x->>'status', x->>'party', x->>'product'), '[]'::jsonb) into out from (
    select jsonb_build_object('party', p.name, 'product', k.brand_name, 'approval_no', k.approval_no, 'pack_size', k.pack_size,
      'status', coalesce(m->>'status','?'), 'message', m->>'message', 'hints', m->'hints') x
    from (select distinct on (c.party_id, lower(btrim(pr.brand_name)), lower(btrim(coalesce(pr.pack_size,''))), coalesce(c.approval_no, pr.approval_number))
            c.party_id, pr.brand_name, pr.pack_size, coalesce(c.approval_no, pr.approval_number) approval_no
          from public.tpo_commercials c join public.tpo_products pr on pr.id = c.product_id
          where c.is_active and pr.brand_name is not null
          order by c.party_id, lower(btrim(pr.brand_name)), lower(btrim(coalesce(pr.pack_size,''))), coalesce(c.approval_no, pr.approval_number), c.updated_at desc) k
    join public.tpo_parties p on p.id = k.party_id and p.is_active
    cross join lateral (select public.zq_bom_match(k.brand_name, k.approval_no, k.pack_size) m) mm
    where coalesce(m->>'status','') <> 'ok') t;
  return out;
end $$;
revoke all on function public.zq_bom_gaps() from public, anon; grant execute on function public.zq_bom_gaps() to authenticated;

-- apply: the server finds the BOM rate again, strictly
do $$ declare d text; begin
  select pg_get_functiondef('public.zq_apply_repeat(jsonb,jsonb)'::regprocedure) into d;
  d := replace(d, 'public.zq_repeat_lookup(pid, x->>''product_name'', x->>''approval_no'', null, nullif(x->>''formula_code'',''''))', 'public.zq_repeat_lookup(pid, x->>''product_name'', x->>''approval_no'', null, x->>''pack_size'')');
  d := replace(d, 'if src is null or jsonb_typeof(src) = ''null'' then raise exception ''Line %: no earlier approved rate for this party and product. Use New quote instead.'', i; end if;',
                  'if src is null or jsonb_typeof(src) = ''null'' then raise exception ''Line %: %'', i, coalesce(lk->''bom''->>''message'', ''the BOM rate was not found''); end if;');
  if position('x->>''pack_size'')' in d) = 0 or position('lk->''bom''->>''message''' in d) = 0 then raise exception 'patch failed'; end if;
  execute d;
end $$;
