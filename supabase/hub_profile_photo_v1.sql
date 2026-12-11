-- Profile photo: a small (about 256 px) JPEG kept as a data URL on the person's own profile row.
alter table public.hub_profiles add column if not exists photo_data text;
create or replace function public.hub_set_my_photo(p_photo text) returns void language plpgsql security definer set search_path = public as $$
begin
  if p_photo is not null and (p_photo not like 'data:image/jpeg;base64,%' or length(p_photo) > 150000) then
    raise exception 'Photo must be a small JPEG';
  end if;
  update public.hub_profiles set photo_data = p_photo where id = auth.uid();
end $$;
grant execute on function public.hub_set_my_photo(text) to authenticated;
