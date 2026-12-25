-- The holiday list for 2027 is final: nobody can propose a holiday any more. Owners can still add or correct an official one.
drop policy if exists hh_insert on public.hub_holidays;
create policy hh_insert on public.hub_holidays for insert with check (public.hub_is_owner() and kind = 'official');
drop policy if exists hh_delete on public.hub_holidays;
create policy hh_delete on public.hub_holidays for delete using (public.hub_is_owner());
