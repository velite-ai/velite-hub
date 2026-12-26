-- Third-Party Orders: "Ask the party". The team sends a private link; the party fills what is missing; blank boxes of the order fill by themselves.
-- Safety: an answer never replaces something the team typed (it waits as 'differs'); money and the affidavit always wait for the team ('check').
-- Only the SHA-256 of the link's code is stored. The party's page talks to the edge function "order-form", which alone may call the _open/_submit/_upload functions.

create table if not exists public.tpo_ask_links (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique,
  party_id uuid references public.tpo_parties(id) on delete set null,
  party_name text not null,
  order_ids uuid[] not null,
  spec jsonb not null,                      -- {"orders":[{"id":"..","ask":["mrp","trademark","advance","po"]}],"common":["affidavit","delivery","gst","care"]}
  status text not null default 'open' check (status in ('open','done','cancelled')),
  sent jsonb not null default '[]',         -- [{"via":"email","to":"..","at":"..","by":".."}]
  uploads int not null default 0,
  expires_at timestamptz not null,
  created_by uuid, created_by_name text, created_at timestamptz not null default now(),
  opened_at timestamptz, answered_at timestamptz
);
create index if not exists tpo_ask_links_orders on public.tpo_ask_links using gin (order_ids);

create table if not exists public.tpo_ask_answers (
  id uuid primary key default gen_random_uuid(),
  link_id uuid not null references public.tpo_ask_links(id) on delete cascade,
  order_id uuid not null references public.tpo_orders(id) on delete cascade,
  field text not null check (field in ('confirm','mrp','trademark','advance','po','affidavit','delivery','gst','care')),
  answer jsonb not null,
  old_value text,                           -- what the order had when the party answered
  state text not null check (state in ('filled','same','differs','check','accepted','kept')),
  created_at timestamptz not null default now(),
  decided_by_name text, decided_at timestamptz,
  unique (link_id, order_id, field)
);
create index if not exists tpo_ask_answers_order on public.tpo_ask_answers (order_id);

alter table public.tpo_ask_links enable row level security;
alter table public.tpo_ask_answers enable row level security;
revoke all on public.tpo_ask_links, public.tpo_ask_answers from anon, authenticated;
grant select on public.tpo_ask_links, public.tpo_ask_answers to authenticated;
drop policy if exists tpo_ask_links_read on public.tpo_ask_links;
create policy tpo_ask_links_read on public.tpo_ask_links for select to authenticated using (public.hub_can_tpo());
drop policy if exists tpo_ask_answers_read on public.tpo_ask_answers;
create policy tpo_ask_answers_read on public.tpo_ask_answers for select to authenticated using (public.hub_can_tpo());

-- history lines written while the party's answer is being saved say "Party (form)" instead of "Unknown"
create or replace function public.hub_my_name() returns text language sql stable security definer set search_path to 'public' as $$
  select coalesce((select nullif(full_name,'') from public.hub_profiles where id = auth.uid()), case when auth.uid() is null then nullif(current_setting('hub.actor', true), '') end, 'Unknown');
$$;

create or replace function public.tpo_ask_norm(v text) returns text language sql immutable set search_path = public as $$
  select case when t ~ '^[0-9]+(\.[0-9]+)?$' then trim_scale(t::numeric)::text else t end
  from (select regexp_replace(regexp_replace(lower(coalesce(v,'')), '^\s*(₹|rs\.?|inr)\s*', ''), '[\s,]+', '', 'g') as t) x;
$$;

-- The team makes a link. Returns {id, token}; the token is shown once only.
create or replace function public.tpo_ask_create(p_party uuid, p_name text, p_spec jsonb, p_days int default 14)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare tok text; ids uuid[]; new_id uuid; clean jsonb; com jsonb;
begin
  if not public.hub_can_tpo() then raise exception 'No access to Third-Party Orders'; end if;
  if nullif(btrim(coalesce(p_name,'')),'') is null then raise exception 'The party name is missing'; end if;
  select array_agg((x->>'id')::uuid), jsonb_agg(jsonb_build_object('id', x->>'id', 'ask',
      (select coalesce(jsonb_agg(a),'[]') from jsonb_array_elements_text(coalesce(x->'ask','[]')) a where a in ('mrp','trademark','advance','po'))))
    into ids, clean from jsonb_array_elements(coalesce(p_spec->'orders','[]')) x;
  if coalesce(cardinality(ids),0) = 0 or cardinality(ids) > 40 then raise exception 'Choose 1 to 40 orders'; end if;
  if (select count(*) from public.tpo_orders o where o.id = any(ids) and o.deleted_at is null
        and (o.party_id = p_party or lower(btrim(o.company_name)) = lower(btrim(p_name)))) <> cardinality(ids) then
    raise exception 'All orders on one link must belong to the same party'; end if;
  select coalesce(jsonb_agg(a),'[]') into com from jsonb_array_elements_text(coalesce(p_spec->'common','[]')) a where a in ('affidavit','delivery','gst','care');
  tok := rtrim(translate(encode(gen_random_bytes(24),'base64'),'+/','-_'),'=');
  insert into public.tpo_ask_links(token_hash, party_id, party_name, order_ids, spec, expires_at, created_by, created_by_name)
  values (encode(digest(tok,'sha256'),'hex'), p_party, btrim(p_name), ids, jsonb_build_object('orders', clean, 'common', com),
          now() + make_interval(days => least(greatest(coalesce(p_days,14),1),30)), auth.uid(), public.hub_my_name())
  returning id into new_id;
  return jsonb_build_object('id', new_id, 'token', tok);
end $$;

-- note how the link was sent (the message itself goes by email, WhatsApp or the user's own phone)
create or replace function public.tpo_ask_sent(p_link uuid, p_via text, p_to text) returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.hub_can_tpo() then raise exception 'No access to Third-Party Orders'; end if;
  if p_via not in ('email','whatsapp','own','copied') then raise exception 'Unknown way of sending'; end if;
  update public.tpo_ask_links set sent = sent || jsonb_build_object('via', p_via, 'to', left(coalesce(p_to,''),200), 'at', now(), 'by', public.hub_my_name()) where id = p_link;
end $$;

create or replace function public.tpo_ask_cancel(p_link uuid) returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.hub_can_tpo() then raise exception 'No access to Third-Party Orders'; end if;
  update public.tpo_ask_links set status = 'cancelled' where id = p_link and status = 'open';
end $$;

-- ---------- called only by the edge function (service role) ----------
-- 'ok' | 'missing' | 'expired'
create or replace function public.tpo_ask_state(l public.tpo_ask_links) returns text language sql stable set search_path = public as $$
  select case when l.id is null or l.status = 'cancelled' then 'missing' when l.status = 'open' and l.expires_at < now() then 'expired' else 'ok' end;
$$;

-- a question is settled when the party answered it and the team did not send it back; "not paid yet" can be answered again later
create or replace function public.tpo_ask_settled(p_link uuid, p_order uuid, p_field text) returns boolean language sql stable set search_path = public as $$
  select exists (select 1 from public.tpo_ask_answers a where a.link_id = p_link and a.order_id = p_order and a.field = p_field
    and not (a.field in ('advance','affidavit') and a.state = 'kept') and not (a.field = 'advance' and a.answer->>'paid' = 'no'));
$$;

-- an affidavit is needed for a brand that is not registered and has none yet
create or replace function public.tpo_ask_needs_affidavit(o public.tpo_orders) returns boolean language sql stable set search_path = public as $$
  select coalesce(o.tm_registered,'') <> 'Yes' and coalesce(o.tm_affidavit_received,'') <> 'Yes';
$$;

-- What the party sees. Never a rate, price or order value.
create or replace function public.tpo_ask_open(p_hash text) returns jsonb language plpgsql security definer set search_path = public as $$
declare l public.tpo_ask_links; st text; ords jsonb; com jsonb; first_o public.tpo_orders;
begin
  select * into l from public.tpo_ask_links where token_hash = p_hash; st := public.tpo_ask_state(l);
  if st <> 'ok' then return jsonb_build_object('state', st); end if;
  if l.opened_at is null then update public.tpo_ask_links set opened_at = now() where id = l.id; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'product', o.brand_name, 'pack', o.pack_size, 'qty', coalesce(nullif(o.order_qty,''), o.qty::text), 'date', o.order_date,
      'needs_affidavit', public.tpo_ask_needs_affidavit(o), 'tm_known', o.tm_registered,
      'ask', (select coalesce(jsonb_agg(a),'[]') from jsonb_array_elements_text('["confirm"]'::jsonb || (x->'ask')) a where not public.tpo_ask_settled(l.id, o.id, a)),
      'values', jsonb_strip_nulls(jsonb_build_object('mrp', case when x->'ask' ? 'mrp' then nullif(o.mrp,'') end, 'po', case when x->'ask' ? 'po' then nullif(o.po_number,'') end,
        'trademark', case when x->'ask' ? 'trademark' then case o.tm_registered when 'Yes' then 'registered' when 'No' then case when nullif(o.tm_app_no,'') is not null then 'applied' end end end,
        'tm_no', case when x->'ask' ? 'trademark' then nullif(o.tm_app_no,'') end))) order by n), '[]')
    into ords from jsonb_array_elements(l.spec->'orders') with ordinality t(x, n) join public.tpo_orders o on o.id = (x->>'id')::uuid and o.deleted_at is null;
  select o.* into first_o from jsonb_array_elements(l.spec->'orders') with ordinality t(x, n) join public.tpo_orders o on o.id = (x->>'id')::uuid and o.deleted_at is null order by n limit 1;
  select coalesce(jsonb_agg(c),'[]') into com from jsonb_array_elements_text(l.spec->'common') c
    where exists (select 1 from public.tpo_orders o where o.id = any(l.order_ids) and o.deleted_at is null and not public.tpo_ask_settled(l.id, o.id, c) and (c <> 'affidavit' or public.tpo_ask_needs_affidavit(o)));
  return jsonb_build_object('state', case when l.status = 'done' then 'done' else 'open' end, 'party_name', l.party_name, 'expires_at', l.expires_at, 'answered', l.answered_at is not null, 'orders', ords, 'common', com,
    'values', jsonb_strip_nulls(jsonb_build_object('delivery', case when com ? 'delivery' then nullif(first_o.delivery_address,'') end, 'gst', case when com ? 'gst' then nullif(first_o.gst_no,'') end, 'care', case when com ? 'care' then nullif(first_o.customer_care_info,'') end)));
end $$;

-- one more file for this link (at most 30); returns the link id, or null when the link is not usable
create or replace function public.tpo_ask_upload(p_hash text) returns uuid language sql security definer set search_path = public as $$
  update public.tpo_ask_links set uploads = uploads + 1 where token_hash = p_hash and status = 'open' and expires_at > now() and uploads < 30 returning id;
$$;

create or replace function public.tpo_ask_file_ok(p_link uuid, p_path text) returns boolean language sql stable security definer set search_path = public as $$
  select p_path like 'ask/' || p_link || '/%' and exists (select 1 from storage.objects where bucket_id = 'tpo-proofs' and name = p_path);
$$;

create or replace function public.tpo_ask_submit(p_hash text, p_answers jsonb) returns jsonb language plpgsql security definer set search_path = public as $$
declare l public.tpo_ask_links; st text; x jsonb; o public.tpo_orders; a jsonb; ans jsonb; k text; v text; cur text; s text; n int := 0; waits int := 0; left_n int; col text; lines text := ''; one uuid;
begin
  select * into l from public.tpo_ask_links where token_hash = p_hash for update; st := public.tpo_ask_state(l);
  if st <> 'ok' then return jsonb_build_object('state', st); end if;
  if l.status = 'done' then return jsonb_build_object('state', 'ok', 'saved', 0, 'left', 0); end if;
  perform set_config('hub.actor', 'Party (form)', true);
  for x in select value from jsonb_array_elements(l.spec->'orders') loop
    select * into o from public.tpo_orders where id = (x->>'id')::uuid and deleted_at is null for update;
    if not found then continue; end if;
    one := coalesce(one, o.id); a := coalesce(p_answers->'orders'->(x->>'id'), '{}');
    for k in select f from jsonb_array_elements_text('["confirm"]'::jsonb || (x->'ask') || (l.spec->'common')) f order by (f = 'affidavit') loop
      if public.tpo_ask_settled(l.id, o.id, k) then continue; end if;
      ans := null; cur := null; s := null; col := null;
      if k = 'confirm' then
        if a->>'confirm' = 'yes' then ans := jsonb_build_object('ok','yes'); s := 'same';
        elsif a->>'confirm' = 'no' and nullif(btrim(a->>'wrong'),'') is not null then ans := jsonb_build_object('ok','no','text',left(btrim(a->>'wrong'),500)); s := 'check'; end if;
        cur := concat_ws(' · ', o.brand_name, o.pack_size, coalesce(nullif(o.order_qty,''), o.qty::text) || ' pcs');
      elsif k in ('mrp','po','delivery','gst','care') then
        v := left(nullif(btrim(case when k in ('mrp','po') then a->>k else p_answers->>k end),''), 600);
        if v is null then continue; end if;
        cur := nullif(btrim(coalesce(case k when 'mrp' then o.mrp when 'po' then o.po_number when 'delivery' then o.delivery_address when 'gst' then o.gst_no else o.customer_care_info end,'')),'');
        ans := jsonb_build_object('text', v);
        if cur is null then s := 'filled'; perform public.tpo_ask_write(o.id, k, ans);
        elsif public.tpo_ask_norm(cur) = public.tpo_ask_norm(v) then s := 'same'; else s := 'differs'; end if;
      elsif k = 'trademark' then
        if coalesce(a->>'trademark','') not in ('registered','applied','none') then continue; end if;
        ans := jsonb_strip_nulls(jsonb_build_object('tm', a->>'trademark', 'no', case when a->>'trademark' <> 'none' then left(nullif(btrim(a->>'tm_no'),''),40) end));
        cur := nullif(o.tm_registered,'');
        if cur is null then s := 'filled'; perform public.tpo_ask_write(o.id, k, ans);
        elsif (cur = 'Yes') = (a->>'trademark' = 'registered') and (nullif(o.tm_app_no,'') is null or ans->>'no' is null or public.tpo_ask_norm(o.tm_app_no) = public.tpo_ask_norm(ans->>'no')) then
          s := 'same'; if nullif(o.tm_app_no,'') is null and ans->>'no' is not null then update public.tpo_orders set tm_app_no = ans->>'no' where id = o.id; s := 'filled'; end if;
        else s := 'differs'; end if;
      elsif k = 'advance' then
        cur := coalesce(nullif(o.advance_state,''), case when o.advance_received_date is not null then 'received' end);
        if a->'advance'->>'paid' = 'no' then
          ans := jsonb_build_object('paid','no');
          if cur is null then s := 'filled'; perform public.tpo_ask_write(o.id, k, ans); elsif cur = 'awaited' then s := 'same'; else s := 'differs'; end if;
        elsif a->'advance'->>'paid' = 'yes' and coalesce(a->'advance'->>'amount','') ~ '^[0-9]{1,9}(\.[0-9]{1,2})?$' and coalesce(a->'advance'->>'date','') ~ '^\d{4}-\d{2}-\d{2}$' then
          v := nullif(a->'advance'->>'file','');
          ans := jsonb_strip_nulls(jsonb_build_object('paid','yes','amount',(a->'advance'->>'amount')::numeric,'date',(a->'advance'->>'date')::date,'utr',left(nullif(btrim(a->'advance'->>'utr'),''),60),
            'file', case when v is not null and public.tpo_ask_file_ok(l.id, v) then v end));
          s := 'check'; -- money is never marked received by the party
        end if;
      elsif k = 'affidavit' then
        select * into o from public.tpo_orders where id = o.id; -- the trademark answer above may have changed it
        v := nullif(p_answers->>'affidavit','');
        if v is null or not public.tpo_ask_needs_affidavit(o) or not public.tpo_ask_file_ok(l.id, v) then continue; end if;
        cur := o.tm_affidavit_received; ans := jsonb_build_object('file', v); s := 'check';
      end if;
      if s is null then continue; end if;
      insert into public.tpo_ask_answers(link_id, order_id, field, answer, old_value, state) values (l.id, o.id, k, ans, cur, s)
      on conflict (link_id, order_id, field) do update set answer = excluded.answer, old_value = excluded.old_value, state = excluded.state, created_at = now(), decided_by_name = null, decided_at = null;
      n := n + 1; if s in ('check','differs') then waits := waits + 1; end if;
    end loop;
  end loop;
  -- the party's list keeps a delivery address and GST number only when it had none
  if l.party_id is not null and n > 0 then
    for k, v in select * from (values ('delivery_address', p_answers->>'delivery'), ('gst_no', p_answers->>'gst')) t(kk, vv) loop
      v := left(nullif(btrim(coalesce(v,'')),''),600);
      if v is null or not (l.spec->'common' ? (case k when 'gst_no' then 'gst' else 'delivery' end)) then continue; end if;
      if k = 'gst_no' then update public.tpo_parties set gst_no = v, updated_by_name = 'Party (form)', updated_at = now() where id = l.party_id and nullif(btrim(coalesce(gst_no,'')),'') is null;
      else update public.tpo_parties set delivery_address = v, updated_by_name = 'Party (form)', updated_at = now() where id = l.party_id and nullif(btrim(coalesce(delivery_address,'')),'') is null; end if;
      if found then insert into public.zq_party_changes(party_id, field, old_value, new_value, changed_by) values (l.party_id, k, null, v, 'Party (form)'); end if;
    end loop;
  end if;
  left_n := public.tpo_ask_left(l.id);
  if n > 0 then
    update public.tpo_ask_links set answered_at = now(), status = case when left_n = 0 then 'done' else 'open' end where id = l.id;
    insert into public.hub_notifications(user_id, kind, title, body, entity_type, entity_id, actor_name)
    select p.id, 'party_answer', l.party_name || ' has sent the order details',
      case when waits > 0 then waits || ' answer' || case when waits = 1 then '' else 's' end || ' to check. The rest filled in by itself.' else 'The order filled in by itself. Nothing to check.' end, 'tpo', one, l.party_name
    from public.hub_profiles p where p.status = 'approved' and ((p.tpo_access and p.role <> 'owner') or p.id = l.created_by);
  end if;
  return jsonb_build_object('state', 'ok', 'saved', n, 'left', left_n);
end $$;

-- questions still without an answer ("not paid yet" counts as open, so the party can come back and tell us)
create or replace function public.tpo_ask_left(p_link uuid) returns int language sql stable security definer set search_path = public as $$
  select count(*)::int from public.tpo_ask_links l cross join lateral jsonb_array_elements(l.spec->'orders') x
    join public.tpo_orders o on o.id = (x->>'id')::uuid and o.deleted_at is null
    cross join lateral jsonb_array_elements_text('["confirm"]'::jsonb || (x->'ask') || (l.spec->'common')) f
  where l.id = p_link and not public.tpo_ask_settled(l.id, o.id, f) and (f <> 'affidavit' or public.tpo_ask_needs_affidavit(o));
$$;

-- puts one answer into the order (internal: called by _submit for blank boxes and by _decide when the team accepts)
create or replace function public.tpo_ask_write(p_order uuid, p_field text, a jsonb) returns void language plpgsql security definer set search_path = public as $$
begin
  if p_field = 'mrp' then update public.tpo_orders set mrp = a->>'text' where id = p_order;
  elsif p_field = 'po' then update public.tpo_orders set po_number = a->>'text' where id = p_order;
  elsif p_field = 'delivery' then update public.tpo_orders set delivery_address = a->>'text' where id = p_order;
  elsif p_field = 'gst' then update public.tpo_orders set gst_no = a->>'text' where id = p_order;
  elsif p_field = 'care' then update public.tpo_orders set customer_care_info = a->>'text' where id = p_order;
  elsif p_field = 'trademark' then
    update public.tpo_orders set tm_registered = case when a->>'tm' = 'registered' then 'Yes' else 'No' end,
      tm_status = case a->>'tm' when 'registered' then 'Registered' when 'applied' then 'Applied' else 'Not applied' end, tm_app_no = coalesce(a->>'no', case when a->>'tm' = 'none' then null else tm_app_no end),
      tm_affidavit_received = case when a->>'tm' = 'registered' then null else tm_affidavit_received end where id = p_order;
  elsif p_field = 'advance' and a->>'paid' = 'no' then update public.tpo_orders set advance_state = 'awaited' where id = p_order;
  elsif p_field = 'advance' then
    update public.tpo_orders set advance_state = 'received', advance_amount = (a->>'amount')::numeric, advance_received_date = (a->>'date')::date, actual_order_date = (a->>'date')::date,
      advance_remarks = coalesce(nullif(concat_ws('; ', nullif(btrim(coalesce(advance_remarks,'')),''), 'UTR ' || nullif(a->>'utr','')),''), advance_remarks) where id = p_order;
  elsif p_field = 'affidavit' then update public.tpo_orders set tm_affidavit_received = 'Yes', tm_registered = coalesce(nullif(tm_registered,''), 'No') where id = p_order;
  end if;
end $$;

-- the team decides on an answer that waits: use it (p_take) or keep what we have
create or replace function public.tpo_ask_decide(p_answer uuid, p_take boolean) returns void language plpgsql security definer set search_path = public as $$
declare r public.tpo_ask_answers; y public.tpo_ask_answers;
begin
  if not public.hub_can_tpo() then raise exception 'No access to Third-Party Orders'; end if;
  select * into r from public.tpo_ask_answers where id = p_answer for update;
  if not found or r.state not in ('differs','check') then raise exception 'This answer was already checked'; end if;
  -- one signed affidavit covers all the orders on the link, so one check is enough
  for y in select * from public.tpo_ask_answers t where t.id = r.id or (r.field = 'affidavit' and t.link_id = r.link_id and t.field = 'affidavit' and t.state = 'check' and t.answer = r.answer) loop
    if p_take and y.field <> 'confirm' then perform public.tpo_ask_write(y.order_id, y.field, y.answer); end if;
    update public.tpo_ask_answers set state = case when p_take then 'accepted' else 'kept' end, decided_by_name = public.hub_my_name(), decided_at = now() where id = y.id;
  end loop;
  -- money not found or a wrong paper: the party can answer again on the same link
  if not p_take and r.field in ('advance','affidavit') then update public.tpo_ask_links set status = 'open' where id = r.link_id and status = 'done' and expires_at > now(); end if;
end $$;

revoke all on function public.tpo_ask_create(uuid,text,jsonb,int), public.tpo_ask_sent(uuid,text,text), public.tpo_ask_cancel(uuid), public.tpo_ask_decide(uuid,boolean),
  public.tpo_ask_open(text), public.tpo_ask_upload(text), public.tpo_ask_submit(text,jsonb), public.tpo_ask_file_ok(uuid,text), public.tpo_ask_left(uuid), public.tpo_ask_write(uuid,text,jsonb),
  public.tpo_ask_state(public.tpo_ask_links), public.tpo_ask_settled(uuid,uuid,text), public.tpo_ask_needs_affidavit(public.tpo_orders), public.tpo_ask_norm(text) from public, anon, authenticated;
grant execute on function public.tpo_ask_create(uuid,text,jsonb,int), public.tpo_ask_sent(uuid,text,text), public.tpo_ask_cancel(uuid), public.tpo_ask_decide(uuid,boolean) to authenticated;
grant execute on function public.tpo_ask_open(text), public.tpo_ask_upload(text), public.tpo_ask_submit(text,jsonb) to service_role;

do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and tablename='tpo_ask_links') then alter publication supabase_realtime add table public.tpo_ask_links; end if;
  if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and tablename='tpo_ask_answers') then alter publication supabase_realtime add table public.tpo_ask_answers; end if;
end $$;
