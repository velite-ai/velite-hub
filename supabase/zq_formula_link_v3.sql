-- Follow-up to zq_formula_link_v2: a line whose formula was linked for its cost only takes the BOM sell price as soon as the BOM has one
-- (DECA UV BRIGHT NANO GEL: sell price 75 was set in the BOM after the link; the line kept saying "No rate yet").

create or replace function public.zq_recheck_bom(p_request uuid) returns integer
 language plpgsql security definer set search_path = public as $function$
declare r public.zq_requests; l record; lk jsonb; src jsonb; n int := 0; me text := public.hub_my_name(); f record; k int; nm text; linked int := 0;
begin
  if not public.hub_can_quotes_admin() then raise exception 'Only a quote approver can do this'; end if;
  select * into r from public.zq_requests where id = p_request for update;
  if not found then raise exception 'Request not found'; end if;
  if r.status <> 'requested' then raise exception 'This request is already %', r.status; end if;
  for l in select * from public.zq_request_lines where request_id = p_request and proposed_price is null order by line_no loop
    lk := public.zq_repeat_lookup(r.party_id, l.product_name, l.approval_no, null, l.pack_size); src := lk->'source';
    if src is not null and jsonb_typeof(src) <> 'null' and (src->>'price') is not null then
      update public.zq_request_lines set proposed_price = (src->>'price')::numeric, source = src,
        formula_code = case when l.formula_code is null or (l.source ? 'linked_formula') then coalesce(src->>'formula', lk->'approval'->>'formula', l.formula_code) else l.formula_code end where id = l.id;
      n := n + 1;
    else
      nm := public.zq_norm_name(l.product_name);
      select count(*) into k from public.bom_formulas f2 join public.bom_formula_costs c on c.code = f2.code join public.bom_formula_prices p on p.code = f2.code
        where (c.cats->>'approved') = 'true' and p.sell_price > 0 and public.zq_apn_norm(c.cats->>'apn') = public.zq_apn_norm(l.approval_no)
          and public.zq_pack_num(f2.fill_ml::text) = public.zq_pack_num(l.pack_size) and nm <> '' and (public.zq_norm_name(f2.name) like nm || '%' or nm like public.zq_norm_name(f2.name) || '%');
      if k = 1 then
        select f2.code, f2.name, p.sell_price into f from public.bom_formulas f2 join public.bom_formula_costs c on c.code = f2.code join public.bom_formula_prices p on p.code = f2.code
          where (c.cats->>'approved') = 'true' and p.sell_price > 0 and public.zq_apn_norm(c.cats->>'apn') = public.zq_apn_norm(l.approval_no)
            and public.zq_pack_num(f2.fill_ml::text) = public.zq_pack_num(l.pack_size) and (public.zq_norm_name(f2.name) like nm || '%' or nm like public.zq_norm_name(f2.name) || '%');
        update public.zq_request_lines set proposed_price = f.sell_price, formula_code = case when l.formula_code is null or (l.source ? 'linked_formula') then f.code else l.formula_code end,
          source = jsonb_build_object('origin','bom','quote_no','BOM sell price','date',current_date,'price',f.sell_price,'formula',f.code,'formula_name',f.name,'pack_size',l.pack_size,'matched','approval+pack+name start')
          where id = l.id;
        n := n + 1;
      elsif l.formula_code is not null and exists (select 1 from public.bom_formulas f2 join public.bom_formula_costs c on c.code = f2.code join public.bom_formula_prices p on p.code = f2.code
                where f2.code = l.formula_code and (c.cats->>'approved') = 'true' and p.sell_price > 0 and public.zq_apn_norm(c.cats->>'apn') = public.zq_apn_norm(l.approval_no) and public.zq_pack_num(f2.fill_ml::text) = public.zq_pack_num(l.pack_size)) then
        -- the formula was linked earlier (for its cost); the BOM now has its sell price
        select f2.code, f2.name, p.sell_price into f from public.bom_formulas f2 join public.bom_formula_prices p on p.code = f2.code where f2.code = l.formula_code;
        update public.zq_request_lines set proposed_price = f.sell_price,
          source = jsonb_build_object('origin','bom','quote_no','BOM sell price','date',current_date,'price',f.sell_price,'formula',f.code,'formula_name',f.name,'pack_size',l.pack_size,'matched','linked formula, sell price now in the BOM')
          where id = l.id;
        n := n + 1;
      elsif l.formula_code is null and nullif(btrim(coalesce(l.approval_no, '')), '') is not null then
        -- no rate to take: link the one approved formula under this approval and pack, for its cost only
        select count(*) into k from public.bom_formulas f2 join public.bom_formula_costs c on c.code = f2.code join public.zq_brand_links bl on bl.brand = f2.brand and bl.party_id = r.party_id
          where (c.cats->>'approved') = 'true' and public.zq_apn_norm(c.cats->>'apn') = public.zq_apn_norm(l.approval_no) and public.zq_pack_num(f2.fill_ml::text) = public.zq_pack_num(l.pack_size);
        if k = 1 then
          select f2.code, f2.name into f from public.bom_formulas f2 join public.bom_formula_costs c on c.code = f2.code join public.zq_brand_links bl on bl.brand = f2.brand and bl.party_id = r.party_id
            where (c.cats->>'approved') = 'true' and public.zq_apn_norm(c.cats->>'apn') = public.zq_apn_norm(l.approval_no) and public.zq_pack_num(f2.fill_ml::text) = public.zq_pack_num(l.pack_size);
          update public.zq_request_lines set formula_code = f.code,
            source = coalesce(l.source, '{}'::jsonb) || jsonb_build_object('linked_formula', f.code, 'linked_formula_name', f.name, 'linked_by', 'approval + pack', 'bom_message', 'Formula ' || f.code || ' is linked for its cost, but the BOM has no sell price yet: type the price by hand, or set the sell price in the BOM app and press "Check BOM again".')
            where id = l.id;
          linked := linked + 1;
        end if;
      end if;
    end if;
  end loop;
  insert into public.zq_events(request_id, kind, detail, by_name) values (p_request, 'bom_rechecked', jsonb_build_object('found', n, 'linked_for_cost', linked), me);
  return n + linked;
end $function$;
revoke execute on function public.zq_recheck_bom(uuid) from public, anon;
grant execute on function public.zq_recheck_bom(uuid) to authenticated;
