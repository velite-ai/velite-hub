-- A quote line can be linked to its BOM formula even when the BOM has no sell price yet (cost shows, the owner types the price).
-- Found on DECA HEALTHCARE "UV BRIGHT NANO GEL WITH TINT" 50G, approval RVH-167: the BOM formula UVBRIGHTNANO (approved, same approval, pack 50 g, cost synced)
-- was never linked, because the lookups needed a BOM sell price above 0 and a matching name. The line then showed "No formula linked" and no BOM cost.
-- 1) zq_use_bom_formula: no sell price needed. With a price the line takes it (as before); without one only the formula is linked and the price stays to be typed.
-- 2) zq_recheck_bom: when no rate is found and the line has no formula yet, the ONE approved formula under the same approval number and pack size is linked (cost only). Returns lines with a rate + lines newly linked.

create or replace function public.zq_use_bom_formula(p_line uuid, p_code text) returns numeric
 language plpgsql security definer set search_path = public as $function$
declare l public.zq_request_lines; r public.zq_requests; f record; me text := public.hub_my_name();
begin
  if not public.hub_can_quotes_admin() then raise exception 'Only a quote approver can do this'; end if;
  select * into l from public.zq_request_lines where id = p_line;
  if not found then raise exception 'Line not found'; end if;
  select * into r from public.zq_requests where id = l.request_id for update;
  if r.status <> 'requested' then raise exception 'This request is already %', r.status; end if;
  select f2.code, f2.name, f2.fill_ml, coalesce(p.sell_price, 0) as sell_price into f
    from public.bom_formulas f2 join public.bom_formula_costs c on c.code = f2.code left join public.bom_formula_prices p on p.code = f2.code
    where f2.code = p_code and (c.cats->>'approved') = 'true'
      and public.zq_apn_norm(c.cats->>'apn') = public.zq_apn_norm(l.approval_no)
      and public.zq_pack_num(f2.fill_ml::text) = public.zq_pack_num(l.pack_size);
  if not found then raise exception 'That formula is not approved under approval % with pack %', l.approval_no, l.pack_size; end if;
  if f.sell_price > 0 then
    update public.zq_request_lines set proposed_price = f.sell_price, formula_code = f.code,
      source = jsonb_build_object('origin','bom','quote_no','BOM sell price','date',current_date,'price',f.sell_price,'formula',f.code,'formula_name',f.name,'pack_size',l.pack_size,'chosen_by',me)
      where id = p_line;
  else
    update public.zq_request_lines set formula_code = f.code,
      source = coalesce(l.source, '{}'::jsonb) || jsonb_build_object('linked_formula', f.code, 'linked_formula_name', f.name, 'linked_by', me, 'bom_message', 'Formula ' || f.code || ' is linked for its cost, but the BOM has no sell price yet: type the price by hand, or set the sell price in the BOM app and press "Check BOM again".')
      where id = p_line;
  end if;
  insert into public.zq_events(request_id, kind, detail, by_name) values (r.id, 'bom_formula_chosen', jsonb_build_object('line', l.line_no, 'formula', f.code, 'price', f.sell_price), me);
  return f.sell_price;
end $function$;
revoke execute on function public.zq_use_bom_formula(uuid, text) from public, anon;
grant execute on function public.zq_use_bom_formula(uuid, text) to authenticated;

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
        formula_code = coalesce(l.formula_code, src->>'formula', lk->'approval'->>'formula') where id = l.id;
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
        update public.zq_request_lines set proposed_price = f.sell_price, formula_code = coalesce(l.formula_code, f.code),
          source = jsonb_build_object('origin','bom','quote_no','BOM sell price','date',current_date,'price',f.sell_price,'formula',f.code,'formula_name',f.name,'pack_size',l.pack_size,'matched','approval+pack+name start')
          where id = l.id;
        n := n + 1;
      elsif l.formula_code is null and nullif(btrim(coalesce(l.approval_no, '')), '') is not null then
        -- no rate to take: link the one approved formula under this approval and pack, for its cost only
        select count(*) into k from public.bom_formulas f2 join public.bom_formula_costs c on c.code = f2.code
          where (c.cats->>'approved') = 'true' and public.zq_apn_norm(c.cats->>'apn') = public.zq_apn_norm(l.approval_no) and public.zq_pack_num(f2.fill_ml::text) = public.zq_pack_num(l.pack_size);
        if k = 1 then
          select f2.code, f2.name into f from public.bom_formulas f2 join public.bom_formula_costs c on c.code = f2.code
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
