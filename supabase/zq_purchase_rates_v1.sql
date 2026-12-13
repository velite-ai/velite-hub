-- Quotes: latest Purchase-app rate per packing item (before GST), used only where the BOM has no rate. Written by purchase-sync (service role).
-- Kept in its own table so people who may see packing stock (view-only logins) never see rates; only Quotes approvers read it.
create table if not exists public.tpo_packing_rates (
  purchase_key text primary key references public.tpo_packing_materials(purchase_key) on delete cascade,
  rate numeric not null, rate_date date not null, synced_at timestamptz not null default now()
);
alter table public.tpo_packing_rates enable row level security;
drop policy if exists tpo_packing_rates_read on public.tpo_packing_rates;
create policy tpo_packing_rates_read on public.tpo_packing_rates for select using (public.hub_can_quotes_admin());

-- zq_cost_data: also hand approvers the Purchase rate of each BOM packing item that is linked to a Purchase item
create or replace function public.zq_cost_data() returns jsonb language sql stable security definer set search_path = public as $$
  select case when not public.hub_can_quotes_admin() then '{}'::jsonb else jsonb_build_object(
    'costs', coalesce((select jsonb_agg(jsonb_build_object('code', code, 'cats', cats, 'cost', cost)) from public.bom_formula_costs), '[]'::jsonb),
    'rates', coalesce((select jsonb_object_agg(id, current_rate) from public.bom_packing_items where current_rate is not null), '{}'::jsonb),
    'purchase', coalesce((select jsonb_object_agg(l.bom_pm_id, jsonb_build_object('rate', r.rate, 'date', r.rate_date))
                          from public.bom_pm_link l join public.tpo_packing_rates r on r.purchase_key = l.purchase_key where l.status = 'linked'), '{}'::jsonb)) end $$;
revoke all on function public.zq_cost_data() from public, anon; grant execute on function public.zq_cost_data() to authenticated;
