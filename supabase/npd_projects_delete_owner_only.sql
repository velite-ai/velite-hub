-- NPD: deleting (soft delete, deleted_at) or restoring a project is for owners only, enforced in the database.
create or replace function public.npd_projects_guard_delete() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.deleted_at is distinct from old.deleted_at and not public.hub_is_owner() then raise exception 'Only owners can delete or restore a project'; end if;
  return new;
end $$;
drop trigger if exists npd_projects_guard_delete on public.npd_projects;
create trigger npd_projects_guard_delete before update on public.npd_projects for each row execute function public.npd_projects_guard_delete();
