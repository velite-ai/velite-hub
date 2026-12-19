-- A request line whose product name differs from the BOM formula's name (e.g. "SUNFUSION NANOGEL" on the slip,
-- "SUNFUSION NANOGEL 50 SPF 50GM" in the BOM) found no BOM rate, because the lookup matches the name exactly.
-- 1) zq_use_bom_formula: an approver picks the formula (same approval number and pack size, approved, with a sell price).
-- 2) zq_recheck_bom ("Check BOM again") also accepts ONE formula under the same approval and pack whose name starts the same way.

create or replace function public.zq_use_bom_formula(p_line uuid, p_code text) returns numeric
 language plpgsql security definer set search_path = public as $function$
declare l public.zq_request_lines; r public.zq_requests; f record; me text := public.hub_my_name();
begin
  if not public.hub_can_quotes_admin() then raise exception 'Only a quote approver can do this'; end if;
  select * into l from public.zq_request_lines where id = p_line;
  if not found then raise exception 'Line not found'; end if;
  select * into r from public.zq_requests where id = l.request_id for update;
  if r.status <> 'requested' then raise exception 'This request is already %', r.status; end if;
  select f2.code, f2.name, f2.fill_ml, p.sell_price into f
    from public.bom_formulas f2 join public.bom_formula_costs c on c.code = f2.code join public.bom_formula_prices p on p.code = f2.code
    where f2.code = p_code and (c.cats->>'approved') = 'true' and p.sell_price > 0
      and public.zq_apn_norm(c.cats->>'apn') = public.zq_apn_norm(l.approval_no)
      and public.zq_pack_num(f2.fill_ml::text) = public.zq_pack_num(l.pack_size);
  if not found then raise exception 'That formula is not under approval % with pack %, or it has no sell price', l.approval_no, l.pack_size; end if;
  update public.zq_request_lines set proposed_price = f.sell_price, formula_code = f.code,
    source = jsonb_build_object('origin','bom','quote_no','BOM sell price','date',current_date,'price',f.sell_price,'formula',f.code,'formula_name',f.name,'pack_size',l.pack_size,'chosen_by',me)
    where id = p_line;
  insert into public.zq_events(request_id, kind, detail, by_name) values (r.id, 'bom_formula_chosen', jsonb_build_object('line', l.line_no, 'formula', f.code, 'price', f.sell_price), me);
  return f.sell_price;
end $function$;
revoke execute on function public.zq_use_bom_formula(uuid, text) from public, anon;
grant execute on function public.zq_use_bom_formula(uuid, text) to authenticated;

create or replace function public.zq_recheck_bom(p_request uuid) returns integer
 language plpgsql security definer set search_path = public as $function$
declare r public.zq_requests; l record; lk jsonb; src jsonb; n int := 0; me text := public.hub_my_name(); f record; k int; nm text;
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
      -- the name differs a little: take the one approved formula with the same approval and pack whose name starts the same way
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
      end if;
    end if;
  end loop;
  insert into public.zq_events(request_id, kind, detail, by_name) values (p_request, 'bom_rechecked', jsonb_build_object('found', n), me);
  return n;
end $function$;
