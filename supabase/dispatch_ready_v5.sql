-- Dispatch: a packing slip can be edited (boxes, date, slip no., note, order). The database itself notes who changed it, when, and what it said before.
alter table public.dispatch_packed add column if not exists edits jsonb not null default '[]'::jsonb;
create or replace function public.dispatch_packed_note_edit() returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.edits := old.edits; -- nobody can rewrite the record from outside
  if (new.boxes, new.packed_on, new.slip_no, new.note, new.order_id, new.fr_order_id) is distinct from (old.boxes, old.packed_on, old.slip_no, old.note, old.order_id, old.fr_order_id) then
    new.edits := old.edits || jsonb_build_array(jsonb_build_object('at', now(), 'by', public.hub_my_name(),
      'was', jsonb_build_object('boxes', old.boxes, 'packed_on', old.packed_on, 'slip_no', old.slip_no, 'note', old.note, 'order_id', old.order_id, 'fr_order_id', old.fr_order_id)));
  end if;
  return new;
end $$;
revoke all on function public.dispatch_packed_note_edit() from public, anon, authenticated;
drop trigger if exists dispatch_packed_note_edit on public.dispatch_packed;
create trigger dispatch_packed_note_edit before update on public.dispatch_packed for each row execute function public.dispatch_packed_note_edit();
