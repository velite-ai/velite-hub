-- "Reserve pack" (Dec 2026): a named person who only looks at Packing Materials may also reserve packing for orders.
-- 'reserve' works only together with 'packing'. Still no parties, rates, prices or changes to orders. Every reservation is written to the order's change log, as before.
create or replace function public.hub_admin_set_tpo_views(p_user uuid, p_views text[]) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.hub_is_owner() then raise exception 'Owners only'; end if;
  update public.hub_profiles set tpo_views = coalesce((select array_agg(distinct v) from unnest(p_views) v where v in ('needs','packing') or (v = 'reserve' and 'packing' = any(p_views))), '{}') where id = p_user;
end $$;

drop policy if exists tpo_pm_reserve_view_packing on public.tpo_pm_reserve;
create policy tpo_pm_reserve_view_packing on public.tpo_pm_reserve for select using (public.hub_tpo_view('packing'));
drop policy if exists tpo_pm_reserve_ins_reserve on public.tpo_pm_reserve;
create policy tpo_pm_reserve_ins_reserve on public.tpo_pm_reserve for insert with check (public.hub_tpo_view('reserve'));
drop policy if exists tpo_pm_reserve_upd_reserve on public.tpo_pm_reserve;
create policy tpo_pm_reserve_upd_reserve on public.tpo_pm_reserve for update using (public.hub_tpo_view('reserve')) with check (public.hub_tpo_view('reserve'));
drop policy if exists tpo_pm_reserve_del_reserve on public.tpo_pm_reserve;
create policy tpo_pm_reserve_del_reserve on public.tpo_pm_reserve for delete using (public.hub_tpo_view('reserve'));

-- the order list without prices also says whether the packing was already issued (nothing left to reserve)
create or replace view public.tpo_orders_lite as
  select id, company_name, brand_name, pack_size, order_qty, qty, batch_status, order_status, order_date, actual_order_date,
         expected_dispatch_date, packing_overall_status, retention_approval_number, equivalent_product_id, deleted_at,
         pack_go_status, pack_go_note, pack_go_by_name, pack_go_at,
         exists (select 1 from public.tpo_order_stages s where s.order_id = tpo_orders.id and s.stage = 'packing' and s.done_date is not null) as pack_done
  from public.tpo_orders where public.hub_tpo_view_any();
