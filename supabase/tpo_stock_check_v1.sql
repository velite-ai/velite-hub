-- Packing incharge's physical stock check. A working figure beside the system (Purchase app) stock; it never changes the system stock.
create table if not exists public.tpo_stock_checks(
  id uuid primary key default gen_random_uuid(),
  material_id uuid not null references public.tpo_packing_materials(id),
  counted_qty numeric not null check (counted_qty >= 0),
  method text not null check (method in ('exact','weighed','rough')),
  sample_qty numeric, sample_weight_g numeric, total_weight_g numeric,
  system_qty numeric,
  note text,
  checked_by uuid, by_name text,
  checked_at timestamptz not null default now()
);
create index if not exists tpo_stock_checks_mat_idx on public.tpo_stock_checks(material_id, checked_at desc);
alter table public.tpo_stock_checks enable row level security;
drop policy if exists tpo_stock_checks_read on public.tpo_stock_checks;
create policy tpo_stock_checks_read on public.tpo_stock_checks for select using (public.hub_tpo_view('packing'));
revoke insert, update, delete on public.tpo_stock_checks from anon, authenticated;

-- p_items: [{material_id, counted_qty, method, sample_qty, sample_weight_g, total_weight_g, note}]
-- One bell notification (not one per item) goes to the three owners, Aishwarya and Ambika when any count differs from the system stock.
create or replace function public.tpo_stock_check(p_items jsonb) returns int language plpgsql security definer set search_path = public as $$
declare it jsonb; m record; nm text; n int := 0; diffs text[] := '{}'; cq numeric; sysq numeric; meth text;
begin
  if auth.uid() is null or not public.hub_tpo_view('packing') then raise exception 'Not allowed'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 or jsonb_array_length(p_items) > 300 then raise exception 'Nothing to save'; end if;
  select coalesce(full_name,'') into nm from hub_profiles where id = auth.uid();
  for it in select * from jsonb_array_elements(p_items) loop
    select id, material_name, stock_qty into m from tpo_packing_materials where id = (it->>'material_id')::uuid;
    if not found then raise exception 'Material not found'; end if;
    cq := (it->>'counted_qty')::numeric; meth := coalesce(it->>'method','exact');
    if cq is null or cq < 0 then raise exception 'Enter a count of zero or more for %', m.material_name; end if;
    sysq := greatest(0, coalesce(m.stock_qty,0));
    insert into tpo_stock_checks(material_id, counted_qty, method, sample_qty, sample_weight_g, total_weight_g, system_qty, note, checked_by, by_name)
      values (m.id, round(cq), meth, nullif(it->>'sample_qty','')::numeric, nullif(it->>'sample_weight_g','')::numeric, nullif(it->>'total_weight_g','')::numeric, sysq, nullif(trim(coalesce(it->>'note','')),''), auth.uid(), nm);
    n := n + 1;
    if round(cq) <> round(sysq) then diffs := diffs || (m.material_name || ': system ' || round(sysq)::text || ', counted ' || case when meth='exact' then '' else 'about ' end || round(cq)::text || case when meth='weighed' then ' (weighed)' when meth='rough' then ' (rough)' else '' end); end if;
  end loop;
  if array_length(diffs,1) > 0 then
    insert into hub_notifications(user_id, kind, title, body, entity_type, actor_name)
      select p.id, 'stockcheck', 'Packing stock check: ' || array_length(diffs,1) || ' item(s) differ from the system', array_to_string(diffs[1:12], E'\n') || case when array_length(diffs,1) > 12 then E'\n+ ' || (array_length(diffs,1)-12) || ' more' else '' end, 'tpo', nm
      from hub_profiles p where (p.role = 'owner' or p.full_name ~* '^(aishwarya|ambika)') and p.id <> auth.uid();
  end if;
  return n;
end $$;
revoke all on function public.tpo_stock_check(jsonb) from public, anon;
grant execute on function public.tpo_stock_check(jsonb) to authenticated;
