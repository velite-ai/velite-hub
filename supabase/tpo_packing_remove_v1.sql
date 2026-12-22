-- Team logins with Third-Party Orders access may remove packing lines (until now owners only: the ✕ looked saved but the line came back).
-- Every removal is written to the order's History of changes.
drop policy if exists tpo_packing_del on public.tpo_packing;
create policy tpo_packing_del on public.tpo_packing for delete using (public.hub_can_tpo());

create or replace function public.tpo_packing_del_log() returns trigger language plpgsql security definer set search_path to 'public' as $$
begin
  insert into public.tpo_order_log (order_id, field, old_value, new_value, changed_by, changed_by_name)
  values (old.order_id, 'packline_' || coalesce(old.item_type, ''), coalesce(old.required_qty, 0)::text || ' pcs', 'removed', auth.uid(),
          coalesce(public.hub_my_name(), case when auth.uid() is null then 'Database / system' end));
  return old;
end $$;
revoke all on function public.tpo_packing_del_log() from public, anon, authenticated;
drop trigger if exists tpo_packing_del_log on public.tpo_packing;
create trigger tpo_packing_del_log after delete on public.tpo_packing for each row execute function public.tpo_packing_del_log();
