-- Party replies: mark a conversation as read (the table itself is read-only for people; this is the one allowed change).
create or replace function public.tpo_wa_mark_read(p_phone text) returns void language plpgsql security definer set search_path to 'public' as $$
begin
  if not public.hub_can_tpo() then raise exception 'Not allowed'; end if;
  update public.tpo_wa_messages set read_at = now() where phone = right(regexp_replace(coalesce(p_phone,''),'\D','','g'),10) and direction = 'in' and read_at is null;
end $$;
revoke all on function public.tpo_wa_mark_read(text) from public, anon;
grant execute on function public.tpo_wa_mark_read(text) to authenticated;
