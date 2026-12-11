-- Third-party orders, phase 2d (Dec 2026): link each BOM packing item to the Purchase app's item (the stock authority).
-- bom_pm_id = bom_packing_items.id (e.g. PM190); purchase_key = tpo_packing_materials.purchase_key (the item as named in the Purchase app).
create table if not exists public.bom_pm_link (
  bom_pm_id text primary key,
  purchase_key text references public.tpo_packing_materials(purchase_key) on delete set null,
  status text not null default 'linked' check (status in ('linked','not_stocked')),
  created_by uuid, created_by_name text, created_at timestamptz default now(), updated_by_name text, updated_at timestamptz default now(),
  constraint bom_pm_link_target check ((status = 'linked' and purchase_key is not null) or status = 'not_stocked'));
alter table public.bom_pm_link enable row level security;
create trigger bom_pm_link_stamp before insert or update on public.bom_pm_link for each row execute function public.tpo_stamp();
create policy bom_pm_link_read on public.bom_pm_link for select using (public.hub_can_tpo());
create policy bom_pm_link_ins on public.bom_pm_link for insert with check (public.hub_can_tpo());
create policy bom_pm_link_upd on public.bom_pm_link for update using (public.hub_can_tpo()) with check (public.hub_can_tpo());
create policy bom_pm_link_del on public.bom_pm_link for delete using (public.hub_can_tpo());
