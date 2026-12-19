-- Quotes: the other products of the same approval number with their BOM sell price, for comparison on the approver's card.
-- BOM formulas carry the approval in cats->>'apn'; the sell price is in bom_formula_prices. Only approved formulas are listed.
create or replace function public.zq_approval_siblings(p_approval text) returns jsonb
 language plpgsql stable security definer set search_path = public as $$
declare a text := public.zq_apn_norm(p_approval);
begin
  if not public.hub_can_quotes() then raise exception 'No access to Quotes'; end if;
  if a = '' then return '[]'::jsonb; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('code', f.code, 'name', f.name, 'brand', f.brand, 'pack', f.fill_ml, 'sell_price', p.sell_price,
      'last', (select jsonb_build_object('quote_no', r.quote_no, 'price', lp.price, 'date', coalesce(r.approved_at, r.created_at)::date, 'party', r.customer_name)
               from public.zq_request_lines l join public.zq_line_prices lp on lp.line_id = l.id join public.zq_requests r on r.id = l.request_id
               where l.formula_code = f.code and r.status in ('approved','sent','accepted') order by coalesce(r.approved_at, r.created_at) desc limit 1))
      order by f.name)
    from public.bom_formulas f
    join public.bom_formula_costs c on c.code = f.code
    left join public.bom_formula_prices p on p.code = f.code
    where (c.cats->>'approved') = 'true' and public.zq_apn_norm(c.cats->>'apn') = a), '[]'::jsonb);
end $$;
revoke execute on function public.zq_approval_siblings(text) from public, anon;
grant execute on function public.zq_approval_siblings(text) to authenticated;
