-- QC Release: who may delete an entry (it goes to the recycle bin). Owners always; others only with the tick in Admin.
alter table public.hub_profiles add column if not exists qc_delete boolean not null default false;

create or replace function public.hub_can_qc_delete() returns boolean language sql stable security definer set search_path to 'public' as $$
  select exists (select 1 from public.hub_profiles where id = auth.uid() and status = 'approved' and (role = 'owner' or (qc_access and qc_delete))) $$;
revoke all on function public.hub_can_qc_delete() from public, anon;
grant execute on function public.hub_can_qc_delete() to authenticated;

create or replace function public.hub_admin_set_qc_delete(p_user uuid, p_on boolean) returns void language plpgsql security definer set search_path to 'public' as $$
begin
  if not public.hub_is_owner() then raise exception 'Owners only'; end if;
  update public.hub_profiles set qc_delete = p_on where id = p_user;
end $$;
revoke all on function public.hub_admin_set_qc_delete(uuid, boolean) from public, anon;
grant execute on function public.hub_admin_set_qc_delete(uuid, boolean) to authenticated;

-- was: hub_can_edit_ipr() (the Trademarks right), which had nothing to do with QC
drop policy if exists hub_qc_edit on public.hub_qc_releases;
create policy hub_qc_edit on public.hub_qc_releases for update using (public.hub_can_qc()) with check (public.hub_can_qc() and (deleted_at is null or public.hub_can_qc_delete()));

update public.hub_profiles set qc_delete = true where full_name = 'Shiwani Yadav' and status = 'approved';
