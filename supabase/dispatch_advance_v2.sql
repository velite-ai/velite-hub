-- Correct an advance that was typed wrongly (amount, date, how paid, note), and in the same step the amounts already adjusted against orders.
-- The old values stay in "edits" with who, when and why. Nothing may leave more adjusted than received.
alter table public.dispatch_advances add column if not exists edits jsonb not null default '[]'::jsonb;

-- p_adjust: {"<id of an adjust line of the same party>": new amount}; lines that are not named stay as they are
create or replace function public.dispatch_advance_edit(p_id uuid, p_amount numeric, p_date date, p_mode text, p_note text, p_reason text, p_adjust jsonb default '{}'::jsonb) returns void language plpgsql security definer set search_path to 'public' as $$
declare a public.dispatch_advances; j public.dispatch_advances; x record; amt numeric; me text := public.hub_my_name(); why text := nullif(btrim(p_reason), ''); bal numeric; md text := nullif(btrim(p_mode), ''); nt text := nullif(btrim(p_note), '');
begin
  if not public.hub_can_tpo() then raise exception 'No access to Dispatch'; end if;
  if why is null then raise exception 'Type the reason'; end if;
  if p_amount is null or round(p_amount, 2) <= 0 then raise exception 'Type the advance amount'; end if;
  if p_date is null or p_date > (now() at time zone 'Asia/Kolkata')::date then raise exception 'Choose the date the advance was received (not a future date)'; end if;
  select * into a from public.dispatch_advances where id = p_id;
  if not found or a.kind <> 'advance' then raise exception 'Advance not found'; end if;
  perform pg_advisory_xact_lock(hashtext('dispatch_advance|' || a.source || '|' || a.party_key));
  select * into a from public.dispatch_advances where id = p_id for update;
  if a.cancelled_at is not null then raise exception 'This advance is cancelled. Enter a new one.'; end if;
  if (a.amount, a.on_date, coalesce(a.mode, ''), coalesce(a.note, '')) is distinct from (round(p_amount, 2), p_date, coalesce(md, ''), coalesce(nt, '')) then
    update public.dispatch_advances set amount = round(p_amount, 2), on_date = p_date, mode = md, note = nt,
      edits = edits || jsonb_build_array(jsonb_build_object('at', now(), 'by', me, 'reason', why, 'was', jsonb_build_object('amount', a.amount, 'on_date', a.on_date, 'mode', a.mode, 'note', a.note))) where id = a.id;
  end if;
  for x in select key, value from jsonb_each_text(coalesce(p_adjust, '{}'::jsonb)) loop
    amt := round(x.value::numeric, 2);
    select * into j from public.dispatch_advances where id = x.key::uuid and kind = 'adjust' and source = a.source and party_key = a.party_key and cancelled_at is null for update;
    if not found then raise exception 'An adjustment was changed by someone else. Close this and open it again.'; end if;
    if amt is null or amt <= 0 then raise exception 'Type the adjusted amount. To take it off fully, use Undo on that line.'; end if;
    if amt <> j.amount then
      update public.dispatch_advances set amount = amt, edits = edits || jsonb_build_array(jsonb_build_object('at', now(), 'by', me, 'reason', why, 'was', jsonb_build_object('amount', j.amount))) where id = j.id;
    end if;
  end loop;
  bal := public.dispatch_advance_balance(a.source, a.party_key);
  if bal < 0 then raise exception 'More would be adjusted than received (by ₹%). Reduce the adjusted amount also.', -bal; end if;
end $$;
revoke all on function public.dispatch_advance_edit(uuid, numeric, date, text, text, text, jsonb) from public, anon;
grant execute on function public.dispatch_advance_edit(uuid, numeric, date, text, text, text, jsonb) to authenticated;
