-- Velite Sciences Pvt Ltd packing items that Healthcare / Pharmaceuticals do not have (name, type, latest rate only; no stock).
-- Kept apart from tpo_packing_materials so Third-Party Orders (stock, readiness) is not affected. Quotes approvers only. Written by purchase-sync.
create table if not exists public.zq_sciences_packing (
  purchase_key text primary key, material_name text not null, material_type text not null, print_kind text not null, unit text,
  rate numeric, rate_date date, synced_at timestamptz not null default now()
);
alter table public.zq_sciences_packing enable row level security;
drop policy if exists zq_sciences_packing_read on public.zq_sciences_packing;
create policy zq_sciences_packing_read on public.zq_sciences_packing for select using (public.hub_can_quotes_admin());

create or replace function public.zq_cost_data() returns jsonb language sql stable security definer set search_path = public as $$
  select case when not public.hub_can_quotes_admin() then '{}'::jsonb else jsonb_build_object(
    'costs', coalesce((select jsonb_agg(jsonb_build_object('code', code, 'cats', cats, 'cost', cost)) from public.bom_formula_costs), '[]'::jsonb),
    'rates', coalesce((select jsonb_object_agg(id, current_rate) from public.bom_packing_items where current_rate is not null), '{}'::jsonb),
    'purchase', coalesce((select jsonb_object_agg(l.bom_pm_id, jsonb_build_object('rate', r.rate, 'date', r.rate_date, 'key', l.purchase_key))
                          from public.bom_pm_link l join public.tpo_packing_rates r on r.purchase_key = l.purchase_key where l.status = 'linked'), '{}'::jsonb),
    'sell', coalesce((select jsonb_object_agg(code, jsonb_build_object('price', sell_price, 'mrp', mrp, 'date', sell_price_date)) from public.bom_formula_prices where sell_price is not null), '{}'::jsonb),
    'purchase_rates', coalesce((select jsonb_object_agg(purchase_key, jsonb_build_object('rate', rate, 'date', rate_date)) from (
        select purchase_key, rate, rate_date from public.tpo_packing_rates
        union all select purchase_key, rate, rate_date from public.zq_sciences_packing where rate is not null) u), '{}'::jsonb),
    'purchase_items', coalesce((select jsonb_agg(x.j order by x.n) from (
        select m.material_name n, jsonb_build_object('key', m.purchase_key, 'name', m.material_name, 'type', m.material_type, 'printed', m.print_kind = 'Printed') j
          from public.tpo_packing_materials m where m.purchase_key is not null and m.is_active
        union all
        select s.material_name, jsonb_build_object('key', s.purchase_key, 'name', s.material_name, 'type', s.material_type, 'printed', s.print_kind = 'Printed', 'sci', true)
          from public.zq_sciences_packing s) x), '[]'::jsonb)) end $$;
revoke all on function public.zq_cost_data() from public, anon; grant execute on function public.zq_cost_data() to authenticated;

create or replace function public.zq_link_packing(p_bom_pm text, p_key text) returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.hub_can_quotes_admin() then raise exception 'Not allowed'; end if;
  if not exists (select 1 from public.bom_packing_items where id = p_bom_pm) then raise exception 'Unknown BOM packing item'; end if;
  if not exists (select 1 from public.tpo_packing_materials where purchase_key = p_key) then
    if exists (select 1 from public.zq_sciences_packing where purchase_key = p_key) then raise exception 'Velite Sciences items can be used in a quote but cannot be remembered for a BOM item'; end if;
    raise exception 'Unknown Purchase item';
  end if;
  insert into public.bom_pm_link(bom_pm_id, purchase_key, status, created_by, created_by_name, updated_by_name)
    values (p_bom_pm, p_key, 'linked', auth.uid(), public.hub_my_name(), public.hub_my_name())
  on conflict (bom_pm_id) do update set purchase_key = excluded.purchase_key, status = 'linked', updated_by_name = excluded.updated_by_name, updated_at = now();
end $$;
revoke all on function public.zq_link_packing(text, text) from public, anon; grant execute on function public.zq_link_packing(text, text) to authenticated;
