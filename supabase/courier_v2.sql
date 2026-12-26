-- Courier: goods from the Console without a docket no. are the same courier as their row in the old sheet (matched in src/lib/courier.js, joinGoods).
-- Such a row completes the goods entry instead of adding a second one, and gives it the real sending date.
create or replace function public.courier_import_history(p_rows jsonb) returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare x jsonb; n int := 0; f int := 0; skip int := 0; c public.couriers; j boolean; me text := public.hub_my_name();
begin
  if not public.hub_can_courier() then raise exception 'No access'; end if;
  perform set_config('hub.courier_sync', '1', true);
  for x in select * from jsonb_array_elements(p_rows) loop
    if public.courier_key(x->>'name') is null or nullif(x->>'ref', '') is null then skip := skip + 1; continue; end if;
    c := null; select * into c from public.couriers where sheet_ref = x->>'ref';
    if c.id is null and public.courier_key(x->>'docket') is not null then select * into c from public.couriers where public.courier_key(docket_no) = public.courier_key(x->>'docket') and cancelled_at is null and sheet_ref is null order by created_at limit 1; end if;
    j := c.id is null and nullif(x->>'join_id', '') is not null;
    if j then select * into c from public.couriers where id = (x->>'join_id')::uuid and origin in ('console','dispatch') and docket_no is null and sheet_ref is null and cancelled_at is null; end if;
    if c.id is not null then
      update public.couriers set sheet_ref = coalesce(sheet_ref, x->>'ref'), docket_no = coalesce(docket_no, x->>'docket'), vendor = coalesce(vendor, x->>'vendor'), service = coalesce(service, x->>'service'), sent_on = case when j then coalesce((x->>'sent_on')::date, sent_on) else coalesce(sent_on, (x->>'sent_on')::date) end, delivered_on = coalesce(delivered_on, (x->>'delivered_on')::date), weight_kg = coalesce(weight_kg, (x->>'weight_kg')::numeric),
        boxes = coalesce(boxes, (x->>'boxes')::int), to_city = coalesce(to_city, x->>'place'), note = coalesce(note, x->>'note'), contents = case when contents is null or contents = 'Goods with bill' then coalesce(x->>'contents', contents) else contents end where id = c.id;
      f := f + 1;
    else
      insert into public.couriers(type, sender, address_id, to_name, to_city, contents, packing, boxes, weight_kg, vendor, service, docket_no, sent_on, delivered_on, note, origin, sheet_ref, asked_by_name, created_by_name, created_at)
      values (x->>'type', x->>'sender', (select id from public.courier_addresses where id = nullif(x->>'address_id', '')::uuid), btrim(x->>'name'), x->>'place', x->>'contents', x->>'packing', (x->>'boxes')::int, (x->>'weight_kg')::numeric, x->>'vendor', x->>'service', x->>'docket', (x->>'sent_on')::date, (x->>'delivered_on')::date, x->>'note', 'sheet', x->>'ref', x->>'asked_by', me, coalesce((x->>'on')::timestamptz, now()));
      n := n + 1;
    end if;
  end loop;
  perform set_config('hub.courier_sync', '', true);
  return jsonb_build_object('added', n, 'completed', f, 'skipped', skip);
end $$;
revoke all on function public.courier_import_history(jsonb) from public, anon; grant execute on function public.courier_import_history(jsonb) to authenticated;
