-- Party master: apply the recorded answers to the real parties (owners only), with a preview and an undo record.
--  tpo_party_apply_plan()            read-only: lists every change that would be made
--  tpo_party_apply(p_keys, p_fill)   makes the ticked changes in one transaction and saves an undo copy
--  tpo_party_apply_undo(p_run)       puts back what that run changed (latest run first)
-- Nothing is deleted: merged / removed / switched-off parties stay (inactive) with their history.
create table if not exists public.tpo_party_apply_runs (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(), created_by_name text,
  summary jsonb not null default '{}'::jsonb, snapshot jsonb not null default '{}'::jsonb,
  undone_at timestamptz, undone_by_name text
);
alter table public.tpo_party_apply_runs enable row level security;
drop policy if exists tpar_read on public.tpo_party_apply_runs;
create policy tpar_read on public.tpo_party_apply_runs for select using (public.hub_is_owner());
grant select on public.tpo_party_apply_runs to authenticated;

create or replace function public.tpo_party_apply_plan() returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare merges jsonb; removes jsonb; news jsonb; fills jsonb; deact jsonb; issues jsonb := '[]'::jsonb;
begin
  if not public.hub_is_owner() then raise exception 'Owners only'; end if;
  with tgt as (select group_name, party_id from public.tpo_party_review_dupes where proposed_keep)
  select coalesce(jsonb_agg(jsonb_build_object(
      'key','merge:'||d.party_id||':'||t.party_id, 'from_id', d.party_id, 'from_name', pf.name, 'into_id', t.party_id, 'into_name', pt.name,
      'orders', (select count(*) from public.tpo_orders o where o.party_id=d.party_id),
      'rates', (select count(*) from public.tpo_commercials c where c.party_id=d.party_id),
      'quotes', (select count(*) from public.zq_requests r where r.party_id=d.party_id) + (select count(*) from public.zq_quotes q where q.party_id=d.party_id),
      'warn', case when dt.decision in ('remove') then 'The record to keep is marked Remove' when dt.decision = 'separate' then 'The record to keep is marked Separate: check' end) order by pf.name), '[]'::jsonb)
    into merges
  from public.tpo_party_review_dupes d join tgt t on t.group_name=d.group_name and t.party_id<>d.party_id
  join public.tpo_party_review_dupes dt on dt.party_id=t.party_id
  join public.tpo_parties pf on pf.id=d.party_id join public.tpo_parties pt on pt.id=t.party_id
  where d.decision='merge' and pf.is_active and (dt.decision is distinct from 'remove');
  select coalesce(jsonb_agg(jsonb_build_object('key','remove:'||d.party_id,'id',d.party_id,'name',p.name,
      'orders',(select count(*) from public.tpo_orders o where o.party_id=d.party_id),'rates',(select count(*) from public.tpo_commercials c where c.party_id=d.party_id),
      'warn', case when exists (select 1 from public.tpo_orders o where o.party_id=d.party_id) then 'Has orders: they stay on this switched-off party' end) order by p.name),'[]'::jsonb)
    into removes from public.tpo_party_review_dupes d join public.tpo_parties p on p.id=d.party_id where d.decision='remove' and p.is_active;
  select coalesce(jsonb_agg(jsonb_build_object('key','new:'||r.id,'name',public.tpo_trim(r.sheet_name),
      'exists', exists (select 1 from public.tpo_parties p where upper(regexp_replace(p.name,'[^A-Za-z0-9]','','g')) = upper(regexp_replace(r.sheet_name,'[^A-Za-z0-9]','','g')))) order by r.sheet_name),'[]'::jsonb)
    into news from public.tpo_party_review_match r where r.decision='new';
  select coalesce(jsonb_agg(jsonb_build_object('party_id',x.party_id,'party_name',x.party_name,'field',x.field,'value',x.sheet_value) order by x.party_name,x.field),'[]'::jsonb)
    into fills from public.tpo_sheet_diff_raw() x join public.tpo_parties p on p.id=x.party_id where x.kind='fill' and p.is_active;
  select coalesce(jsonb_agg(jsonb_build_object('key','deactivate:'||x.party_id,'id',x.party_id,'name',x.party_name,
      'orders',(select count(*) from public.tpo_orders o where o.party_id=x.party_id and o.deleted_at is null),'rates',(select count(*) from public.tpo_commercials c where c.party_id=x.party_id)) order by x.party_name),'[]'::jsonb)
    into deact from public.tpo_sheet_diff_raw() x where x.kind='deactivate' and x.field='status';
  return jsonb_build_object('merges',merges,'removes',removes,'news',news,'fills',fills,'deactivate',deact,
    'last_run',(select jsonb_build_object('id',id,'at',created_at,'by',created_by_name,'summary',summary,'undone',undone_at is not null) from public.tpo_party_apply_runs order by created_at desc limit 1));
end $$;

-- primary key column of each table that points at a party
create or replace function public.tpo_party_pk(tbl text) returns text language sql immutable as $$
  select case tbl when 'zq_contacts' then 'zoho_id' when 'zq_quotes' then 'quote_number' else 'id' end $$;

create or replace function public.tpo_party_apply(p_keys text[], p_fill boolean default true) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare
  me text := public.hub_my_name(); k text; a text[]; f uuid; t uuid; ids text[]; tbl text; pk text; col text; x record; newid uuid; mid uuid; n int;
  snap_parties jsonb := '[]'::jsonb; snap_moves jsonb := '[]'::jsonb; snap_created jsonb := '[]'::jsonb; snap_match jsonb := '[]'::jsonb;
  touched uuid[] := '{}'; skipped jsonb := '[]'::jsonb; nm int := 0; nr int := 0; nn int := 0; nf int := 0; nd int := 0; left_over int := 0;
  tbls text[] := array['tpo_orders','tpo_commercials','tpo_wa_messages','zq_brand_links','zq_contacts','zq_quotes','zq_requests'];
  run_id uuid;
begin
  if not public.hub_is_owner() then raise exception 'Owners only'; end if;
  if exists (select 1 from public.tpo_party_apply_runs where created_at > now() - interval '1 minute') then raise exception 'A run was made a moment ago: wait a minute and check the screen first'; end if;

  -- remember a party's row once, before the first change
  create temp table if not exists _tpa_seen(id uuid primary key) on commit drop;
  delete from _tpa_seen;

  -- 1. merges: move everything that points at the duplicate to the record kept, then switch the duplicate off
  foreach k in array coalesce(p_keys,'{}') loop
    if k like 'merge:%' then
      a := string_to_array(k, ':'); f := a[2]::uuid; t := a[3]::uuid;
      if not exists (select 1 from public.tpo_party_review_dupes d where d.party_id=f and d.decision='merge') then skipped := skipped || to_jsonb(k||' no longer a merge answer'); continue; end if;
      foreach col in array array[f::text, t::text] loop
        if not exists (select 1 from _tpa_seen where id = col::uuid) then insert into _tpa_seen values (col::uuid); snap_parties := snap_parties || (select to_jsonb(p) from public.tpo_parties p where p.id = col::uuid); end if;
      end loop;
      foreach tbl in array tbls loop
        pk := public.tpo_party_pk(tbl);
        if tbl = 'zq_brand_links' then
          execute format('select coalesce(array_agg(%I::text),''{}'') from public.%I x where x.party_id=$1 and not exists (select 1 from public.zq_brand_links y where y.party_id=$2 and y.brand=x.brand)', pk, tbl) into ids using f, t;
          execute format('select count(*) from public.%I x where x.party_id=$1', tbl) into n using f; left_over := left_over + (n - coalesce(array_length(ids,1),0));
        else execute format('select coalesce(array_agg(%I::text),''{}'') from public.%I where party_id=$1', pk, tbl) into ids using f; end if;
        if coalesce(array_length(ids,1),0) > 0 then
          execute format('update public.%I set party_id=$2 where party_id=$1 and %I::text = any($3)', tbl, pk) using f, t, ids;
          snap_moves := snap_moves || jsonb_build_object('table', tbl, 'from', f, 'into', t, 'ids', to_jsonb(ids));
        end if;
      end loop;
      update public.tpo_parties set is_active=false, notes = left(coalesce(notes||E'\n','') || 'Merged into ' || (select name from public.tpo_parties where id=t) || ' (' || to_char(now(),'DD-Mon-YYYY') || ')', 2000) where id=f;
      nm := nm + 1;
    end if;
  end loop;

  -- 2. removes: switch off
  foreach k in array coalesce(p_keys,'{}') loop
    if k like 'remove:%' then
      f := split_part(k,':',2)::uuid;
      if not exists (select 1 from public.tpo_party_review_dupes d where d.party_id=f and d.decision='remove') then skipped := skipped || to_jsonb(k||' no longer a remove answer'); continue; end if;
      if not exists (select 1 from _tpa_seen where id=f) then insert into _tpa_seen values (f); snap_parties := snap_parties || (select to_jsonb(p) from public.tpo_parties p where p.id=f); end if;
      update public.tpo_parties set is_active=false, notes = left(coalesce(notes||E'\n','') || 'Switched off in the party review (' || to_char(now(),'DD-Mon-YYYY') || ')', 2000) where id=f;
      nr := nr + 1;
    end if;
  end loop;

  -- 3. new parties: added with their name; the sheet's details are filled in step 4
  foreach k in array coalesce(p_keys,'{}') loop
    if k like 'new:%' then
      mid := split_part(k,':',2)::uuid;
      select * into x from public.tpo_party_review_match where id=mid and decision='new';
      if not found then skipped := skipped || to_jsonb(k||' no longer a new-party answer'); continue; end if;
      if exists (select 1 from public.tpo_parties p where upper(regexp_replace(p.name,'[^A-Za-z0-9]','','g')) = upper(regexp_replace(x.sheet_name,'[^A-Za-z0-9]','','g'))) then skipped := skipped || to_jsonb(x.sheet_name||' already exists as a party'); continue; end if;
      insert into public.tpo_parties(name, name_norm, is_active, notes) values (public.tpo_trim(x.sheet_name), upper(regexp_replace(x.sheet_name,'[^A-Za-z0-9]','','g')), true, 'Added from the master sheet in the party review') returning id into newid;
      snap_created := snap_created || to_jsonb(newid);
      snap_match := snap_match || jsonb_build_object('id', x.id, 'decision', x.decision, 'decision_party_id', x.decision_party_id, 'decided_by', x.decided_by, 'decided_at', x.decided_at);
      update public.tpo_party_review_match set decision='same', decision_party_id=newid where id=x.id;
      nn := nn + 1;
    end if;
  end loop;

  -- 4. fill empty details from the sheet (never overwrite what the Hub already has)
  if p_fill then
    for x in select * from public.tpo_sheet_diff_raw() d where d.kind='fill' and d.party_id is not null and exists (select 1 from public.tpo_parties p where p.id=d.party_id and p.is_active) loop
      if not exists (select 1 from _tpa_seen where id=x.party_id) then insert into _tpa_seen values (x.party_id); snap_parties := snap_parties || (select to_jsonb(p) from public.tpo_parties p where p.id=x.party_id); end if;
      if x.field in ('email','phone','billing_address','delivery_address','dispatch_through','delivery_type','gst_no','customer_care_no','customer_care_email','location','state') then
        execute format('update public.tpo_parties set %I=$2 where id=$1 and coalesce(btrim(%I),)=', x.field, x.field) using x.party_id, x.sheet_value;
        get diagnostics n = row_count; nf := nf + n;
      elsif x.field in ('dl_number','contact_person') then
        update public.tpo_parties set extra = jsonb_set(coalesce(extra,'{}'::jsonb), array[x.field], to_jsonb(x.sheet_value)) where id=x.party_id and coalesce(btrim(extra->>x.field),'')='' and (x.field <> 'contact_person' or coalesce(btrim(coalesce(extra->>'owner_name', extra->>'manager_name')),'')='');
        get diagnostics n = row_count; nf := nf + n;
      end if;
    end loop;
  end if;

  -- 5. switch off the parties the sheet marks Inactive (only the ticked ones)
  foreach k in array coalesce(p_keys,'{}') loop
    if k like 'deactivate:%' then
      f := split_part(k,':',2)::uuid;
      if not exists (select 1 from public.tpo_sheet_diff_raw() d where d.party_id=f and d.kind='deactivate') then skipped := skipped || to_jsonb(k||' the sheet no longer says Inactive'); continue; end if;
      if not exists (select 1 from _tpa_seen where id=f) then insert into _tpa_seen values (f); snap_parties := snap_parties || (select to_jsonb(p) from public.tpo_parties p where p.id=f); end if;
      update public.tpo_parties set is_active=false where id=f and is_active;
      get diagnostics n = row_count; nd := nd + n;
    end if;
  end loop;

  insert into public.tpo_party_apply_runs(created_by_name, summary, snapshot) values (me,
    jsonb_build_object('merged',nm,'removed',nr,'new_parties',nn,'details_filled',nf,'switched_off',nd,'links_left_behind',left_over,'skipped',skipped),
    jsonb_build_object('parties',snap_parties,'moves',snap_moves,'created',snap_created,'match',snap_match)) returning id into run_id;
  return jsonb_build_object('run', run_id, 'merged',nm,'removed',nr,'new_parties',nn,'details_filled',nf,'switched_off',nd,'links_left_behind',left_over,'skipped',skipped);
end $$;

create or replace function public.tpo_party_apply_undo(p_run uuid) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
declare me text := public.hub_my_name(); r public.tpo_party_apply_runs; m jsonb; pk text; n int; back int := 0; sp jsonb; cid text;
begin
  if not public.hub_is_owner() then raise exception 'Owners only'; end if;
  select * into r from public.tpo_party_apply_runs where id=p_run for update;
  if not found then raise exception 'Run not found'; end if;
  if r.undone_at is not null then raise exception 'This run was already undone'; end if;
  if exists (select 1 from public.tpo_party_apply_runs where created_at > r.created_at and undone_at is null) then raise exception 'A newer run exists: undo that one first'; end if;
  -- put moved rows back (only the ones still where the run left them)
  for m in select * from jsonb_array_elements(r.snapshot->'moves') loop
    pk := public.tpo_party_pk(m->>'table');
    execute format('update public.%I set party_id=$1 where party_id=$2 and %I::text = any($3)', m->>'table', pk)
      using (m->>'from')::uuid, (m->>'into')::uuid, (select array_agg(v) from jsonb_array_elements_text(m->'ids') v);
    get diagnostics n = row_count; back := back + n;
  end loop;
  -- restore the parties' own details
  for sp in select * from jsonb_array_elements(r.snapshot->'parties') loop
    update public.tpo_parties t set is_active=s.is_active, email=s.email, phone=s.phone, location=s.location, state=s.state, billing_address=s.billing_address,
      delivery_address=s.delivery_address, delivery_type=s.delivery_type, dispatch_through=s.dispatch_through, gst_no=s.gst_no, customer_care_no=s.customer_care_no,
      customer_care_email=s.customer_care_email, extra=s.extra, notes=s.notes
    from jsonb_populate_record(null::public.tpo_parties, sp) s where t.id=s.id;
  end loop;
  -- put the match answers back, then take away the parties the run created (switched off if they have orders or rates by now)
  for m in select * from jsonb_array_elements(r.snapshot->'match') loop
    update public.tpo_party_review_match set decision=m->>'decision', decision_party_id=nullif(m->>'decision_party_id','')::uuid, decided_by=m->>'decided_by', decided_at=nullif(m->>'decided_at','')::timestamptz where id=(m->>'id')::uuid;
  end loop;
  for cid in select jsonb_array_elements_text(r.snapshot->'created') loop
    if exists (select 1 from public.tpo_orders where party_id=cid::uuid) or exists (select 1 from public.tpo_commercials where party_id=cid::uuid) or exists (select 1 from public.zq_requests where party_id=cid::uuid) then
      update public.tpo_parties set is_active=false where id=cid::uuid;
    else delete from public.tpo_parties where id=cid::uuid; end if;
  end loop;
  update public.tpo_party_apply_runs set undone_at=now(), undone_by_name=me where id=p_run;
  return jsonb_build_object('rows_moved_back', back, 'parties_restored', jsonb_array_length(r.snapshot->'parties'));
end $$;
grant execute on function public.tpo_party_apply_plan() to authenticated;
grant execute on function public.tpo_party_apply(text[], boolean) to authenticated;
grant execute on function public.tpo_party_apply_undo(uuid) to authenticated;
