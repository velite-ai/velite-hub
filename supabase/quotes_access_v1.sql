-- Quotes as its own tab: a separate access tick, and the quote tables are readable by people with that tick (owners always), not by Third-Party access alone.
alter table public.hub_profiles add column if not exists quotes_access boolean not null default false;

create or replace function public.hub_can_quotes() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.hub_profiles where id = auth.uid() and status = 'approved' and (role = 'owner' or quotes_access)) $$;

create or replace function public.hub_admin_set_quotes(p_user uuid, p_on boolean) returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.hub_is_owner() then raise exception 'Owners only'; end if;
  update public.hub_profiles set quotes_access = p_on where id = p_user;
end $$;

-- Party names (and nothing else) for people who have Quotes but not Third-Party access.
create or replace function public.zq_parties() returns table(id uuid, name text, is_active boolean) language sql stable security definer set search_path = public as $$
  select p.id, p.name, p.is_active from public.tpo_parties p where public.hub_can_quotes() order by p.name $$;
revoke all on function public.zq_parties() from public, anon;
grant execute on function public.zq_parties() to authenticated;

do $$ declare t text; begin
  foreach t in array array['zq_contacts','zq_items','zq_quotes','zq_quote_lines'] loop
    execute format('drop policy if exists %I on public.%I', t||'_read', t);
    execute format('create policy %I on public.%I for select using (public.hub_can_quotes())', t||'_read', t);
  end loop; end $$;
