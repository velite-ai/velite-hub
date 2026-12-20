-- Velite Hub: owner button "Log everyone out". Ends every sign-in session (optionally keeping the owner's own), and clears the email-code records
-- so the next sign-in asks for a fresh code. Open Hubs notice within about a minute through hub_session_alive() and sign themselves out.
create or replace function public.hub_session_alive() returns boolean
language sql stable security definer set search_path = public, auth as $$
  select case when nullif(auth.jwt() ->> 'session_id','') is null then true
         else exists (select 1 from auth.sessions s where s.id = (auth.jwt() ->> 'session_id')::uuid and s.user_id = auth.uid()) end;
$$;

create or replace function public.hub_logout_everyone(p_keep_me boolean default true) returns int
language plpgsql security definer set search_path = public, auth as $$
declare me uuid := nullif(auth.jwt() ->> 'session_id','')::uuid; n int; who text;
begin
  if not public.hub_is_owner() then raise exception 'Only an owner can log everyone out'; end if;
  if exists (select 1 from public.hub_activity where action = 'logout_all' and at > now() - interval '1 minute') then
    raise exception 'Everyone was logged out a moment ago. Please wait a minute.'; end if;
  delete from auth.sessions s where not (p_keep_me and s.id = me);
  get diagnostics n = row_count;
  delete from public.hub_login_verified v where not (p_keep_me and v.session_id = me);
  select full_name into who from public.hub_profiles where id = auth.uid();
  insert into public.hub_activity (actor_id, actor_name, entity_type, action, summary)
    values (auth.uid(), who, 'session', 'logout_all', 'Logged everyone out of the Hub (' || n || ' sign-ins ended' || case when p_keep_me then ', owner kept' else '' end || ')');
  return n;
end $$;

revoke execute on function public.hub_session_alive(), public.hub_logout_everyone(boolean) from public, anon;
grant execute on function public.hub_session_alive(), public.hub_logout_everyone(boolean) to authenticated;
