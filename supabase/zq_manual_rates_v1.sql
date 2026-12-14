-- A rate typed by an approver for a Purchase / Velite Sciences packing item that has no purchase-order rate.
-- It is used only while no PO rate exists (a PO rate, when one arrives, takes over). Approvers only.
create table if not exists public.zq_manual_rates (
  purchase_key text primary key, rate numeric not null check (rate > 0), note text, set_by text, set_at timestamptz not null default now()
);
alter table public.zq_manual_rates enable row level security;
drop policy if exists zq_manual_rates_read on public.zq_manual_rates;
create policy zq_manual_rates_read on public.zq_manual_rates for select using (public.hub_can_quotes_admin());

create or replace function public.zq_set_manual_rate(p_key text, p_rate numeric, p_note text default null) returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.hub_can_quotes_admin() then raise exception 'Not allowed'; end if;
  if not exists (select 1 from public.tpo_packing_materials where purchase_key = p_key) and not exists (select 1 from public.zq_sciences_packing where purchase_key = p_key) then raise exception 'Unknown Purchase item'; end if;
  if p_rate is null or p_rate <= 0 then delete from public.zq_manual_rates where purchase_key = p_key; return; end if;
  insert into public.zq_manual_rates(purchase_key, rate, note, set_by) values (p_key, p_rate, nullif(trim(p_note), ''), public.hub_my_name())
  on conflict (purchase_key) do update set rate = excluded.rate, note = excluded.note, set_by = excluded.set_by, set_at = now();
end $$;
revoke all on function public.zq_set_manual_rate(text, numeric, text) from public, anon; grant execute on function public.zq_set_manual_rate(text, numeric, text) to authenticated;

create or replace function public.zq_cost_data() returns jsonb language sql stable security definer set search_path = public as $$
  with allr as (
    select purchase_key, rate, rate_date, false as manual, null::text as note from public.tpo_packing_rates
    union all select purchase_key, rate, rate_date, false, null from public.zq_sciences_packing where rate is not null
    union all select m.purchase_key, m.rate, m.set_at::date, true, m.note from public.zq_manual_rates m
      where not exists (select 1 from public.tpo_packing_rates t where t.purchase_key = m.purchase_key)
        and not exists (select 1 from public.zq_sciences_packing s where s.purchase_key = m.purchase_key and s.rate is not null))
  select case when not public.hub_can_quotes_admin() then '{}'::jsonb else jsonb_build_object(
    'costs', coalesce((select jsonb_agg(jsonb_build_object('code', code, 'cats', cats, 'cost', cost)) from public.bom_formula_costs), '[]'::jsonb),
    'rates', coalesce((select jsonb_object_agg(id, current_rate) from public.bom_packing_items where current_rate is not null), '{}'::jsonb),
    'purchase', coalesce((select jsonb_object_agg(l.bom_pm_id, jsonb_build_object('rate', r.rate, 'date', r.rate_date, 'key', l.purchase_key, 'manual', r.manual))
                          from public.bom_pm_link l join allr r on r.purchase_key = l.purchase_key where l.status = 'linked'), '{}'::jsonb),
    'sell', coalesce((select jsonb_object_agg(code, jsonb_build_object('price', sell_price, 'mrp', mrp, 'date', sell_price_date)) from public.bom_formula_prices where sell_price is not null), '{}'::jsonb),
    'purchase_rates', coalesce((select jsonb_object_agg(purchase_key, jsonb_build_object('rate', rate, 'date', rate_date, 'manual', manual, 'note', note)) from allr), '{}'::jsonb),
    'purchase_items', coalesce((select jsonb_agg(x.j order by x.n) from (
        select m.material_name n, jsonb_build_object('key', m.purchase_key, 'name', m.material_name, 'type', m.material_type, 'printed', m.print_kind = 'Printed') j
          from public.tpo_packing_materials m where m.purchase_key is not null and m.is_active
        union all
        select s.material_name, jsonb_build_object('key', s.purchase_key, 'name', s.material_name, 'type', s.material_type, 'printed', s.print_kind = 'Printed', 'sci', true)
          from public.zq_sciences_packing s) x), '[]'::jsonb)) end $$;
revoke all on function public.zq_cost_data() from public, anon; grant execute on function public.zq_cost_data() to authenticated;
