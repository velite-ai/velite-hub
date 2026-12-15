-- Repeat quote, BOM first (Dec 2026).
-- Products and rates come from the BOM (read live, nothing copied). The party master gives only party details.
-- A BOM brand owner is linked to one or more parties in zq_brand_links (confirmed once by an approver).
-- City -> state lookup; corrections to party details made on a quote are written back to the master and logged.

create table if not exists public.zq_brand_links (
  id uuid primary key default gen_random_uuid(), brand text not null, party_id uuid not null references public.tpo_parties(id),
  linked_by text, linked_at timestamptz default now(), unique (brand, party_id));
create table if not exists public.zq_brand_skips (brand text primary key, note text, by_name text, at timestamptz default now());
create table if not exists public.zq_city_state (city_norm text primary key, city text not null, state text not null, added_by text, added_at timestamptz default now());
create table if not exists public.zq_party_changes (
  id uuid primary key default gen_random_uuid(), party_id uuid not null, field text not null, old_value text, new_value text,
  changed_by text, changed_at timestamptz default now(), request_id uuid, undone_at timestamptz);
alter table public.zq_brand_links enable row level security; alter table public.zq_brand_skips enable row level security;
alter table public.zq_city_state enable row level security; alter table public.zq_party_changes enable row level security;
drop policy if exists zq_brand_links_r on public.zq_brand_links; create policy zq_brand_links_r on public.zq_brand_links for select using (public.hub_can_quotes());
drop policy if exists zq_brand_skips_r on public.zq_brand_skips; create policy zq_brand_skips_r on public.zq_brand_skips for select using (public.hub_can_quotes());
drop policy if exists zq_city_state_r on public.zq_city_state; create policy zq_city_state_r on public.zq_city_state for select using (public.hub_can_quotes());
drop policy if exists zq_party_changes_r on public.zq_party_changes; create policy zq_party_changes_r on public.zq_party_changes for select using (public.hub_can_quotes_admin());

-- name "core": drops company-type words so "DR JAYA EXULT COSMETICA PVT LTD" and "Dr. Jaya Exult Cosmetica" compare equal
create or replace function public.zq_name_core(t text) returns text language sql immutable as $$
  select coalesce(string_agg(w, '' order by ord), '') from (
    select w, ord from regexp_split_to_table(lower(regexp_replace(coalesce(t,''), '[^a-zA-Z0-9]+', ' ', 'g')), ' ') with ordinality as x(w, ord)
    where w <> '' and w not in ('pvt','ltd','private','limited','the','and','llp','co','company','india','indian','healthcare','health','care','cosmetics','cosmetic','cosmeceuticals','cosmeceutical','laboratories','laboratory','labs','lab','pharma','pharmaceuticals','pharmaceutical','industries','international','enterprises','ayurveda','biotech','lifesciences','life','sciences','dr')) y $$;

-- city -> state
create or replace function public.zq_state_for_city(p_city text) returns text language sql stable security definer set search_path = public as $$
  select s.state from public.zq_city_state s where public.hub_can_quotes() and s.city_norm = regexp_replace(lower(coalesce(p_city,'')), '[^a-z0-9]', '', 'g') limit 1 $$;
grant execute on function public.zq_state_for_city(text) to authenticated;
create or replace function public.zq_add_city(p_city text, p_state text) returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.hub_can_quotes() then raise exception 'No access to Quotes'; end if;
  if btrim(coalesce(p_city,'')) = '' or btrim(coalesce(p_state,'')) = '' then raise exception 'City and state are both needed'; end if;
  insert into public.zq_city_state(city_norm, city, state, added_by) values (regexp_replace(lower(p_city), '[^a-z0-9]', '', 'g'), btrim(p_city), btrim(p_state), public.hub_my_name())
  on conflict (city_norm) do update set state = excluded.state, city = excluded.city, added_by = excluded.added_by, added_at = now();
end $$;
grant execute on function public.zq_add_city(text, text) to authenticated;

-- BOM brands for review: each brand, how many formulas, current links and suggestions from the party names
create or replace function public.zq_brand_review() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r jsonb;
begin
  if not public.hub_can_quotes() then raise exception 'No access to Quotes'; end if;
  with b as (select brand, count(*) n from public.bom_formulas where btrim(coalesce(brand,'')) <> '' group by brand),
  pn as (select id, name, public.zq_name_core(name) core, regexp_replace(lower(name), '[^a-z0-9]', '', 'g') full_ from public.tpo_parties where is_active)
  select coalesce(jsonb_agg(jsonb_build_object('brand', b.brand, 'formulas', b.n,
    'skipped', exists (select 1 from public.zq_brand_skips s where s.brand = b.brand),
    'linked', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name) order by p.name) from public.zq_brand_links l join public.tpo_parties p on p.id = l.party_id where l.brand = b.brand), '[]'::jsonb),
    'suggest', coalesce((select jsonb_agg(jsonb_build_object('id', q.id, 'name', q.name, 'how', q.how) order by q.rank, q.name) from (
        select pn.id, pn.name, case when pn.full_ = regexp_replace(lower(b.brand), '[^a-z0-9]', '', 'g') then 'exact' when pn.core <> '' and pn.core = public.zq_name_core(b.brand) then 'close' else 'maybe' end how,
               case when pn.full_ = regexp_replace(lower(b.brand), '[^a-z0-9]', '', 'g') then 1 when pn.core <> '' and pn.core = public.zq_name_core(b.brand) then 2 else 3 end rank
        from pn where pn.full_ = regexp_replace(lower(b.brand), '[^a-z0-9]', '', 'g') or (pn.core <> '' and pn.core = public.zq_name_core(b.brand))
           or (length(pn.core) >= 5 and length(public.zq_name_core(b.brand)) >= 5 and (pn.core like left(public.zq_name_core(b.brand), 6) || '%' or public.zq_name_core(b.brand) like left(pn.core, 6) || '%'))
        order by 4, 2 limit 4) q), '[]'::jsonb)) order by b.brand), '[]'::jsonb) into r from b;
  return r;
end $$;
revoke all on function public.zq_brand_review() from public, anon; grant execute on function public.zq_brand_review() to authenticated;

create or replace function public.zq_brand_link(p_brand text, p_party uuid, p_on boolean default true) returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.hub_can_quotes_admin() then raise exception 'Only an approver can link brands'; end if;
  if p_on then
    insert into public.zq_brand_links(brand, party_id, linked_by) values (p_brand, p_party, public.hub_my_name()) on conflict do nothing;
    delete from public.zq_brand_skips where brand = p_brand;
  else delete from public.zq_brand_links where brand = p_brand and party_id = p_party; end if;
end $$;
revoke all on function public.zq_brand_link(text, uuid, boolean) from public, anon; grant execute on function public.zq_brand_link(text, uuid, boolean) to authenticated;
create or replace function public.zq_brand_skip(p_brand text, p_on boolean default true) returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.hub_can_quotes_admin() then raise exception 'Only an approver can do this'; end if;
  if p_on then insert into public.zq_brand_skips(brand, by_name) values (p_brand, public.hub_my_name()) on conflict do nothing; else delete from public.zq_brand_skips where brand = p_brand; end if;
end $$;
revoke all on function public.zq_brand_skip(text, boolean) from public, anon; grant execute on function public.zq_brand_skip(text, boolean) to authenticated;
-- confirm every brand whose only suggestion is an exact name match and that has no link yet
create or replace function public.zq_brand_confirm_exact() returns integer language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not public.hub_can_quotes_admin() then raise exception 'Only an approver can link brands'; end if;
  with rv as (select jsonb_array_elements(public.zq_brand_review()) x)
  insert into public.zq_brand_links(brand, party_id, linked_by)
  select x->>'brand', (s->>'id')::uuid, public.hub_my_name() from rv, jsonb_array_elements(x->'suggest') s
  where s->>'how' = 'exact' and jsonb_array_length(x->'linked') = 0 and not (x->>'skipped')::boolean on conflict do nothing;
  get diagnostics n = row_count; return n;
end $$;
revoke all on function public.zq_brand_confirm_exact() from public, anon; grant execute on function public.zq_brand_confirm_exact() to authenticated;

-- the BOM formulas of a party (through its linked brands). ready = can be quoted now; otherwise `why` says what to fix in the BOM
create or replace function public.zq_party_bom_products(p_party uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r jsonb;
begin
  if not public.hub_can_quotes() then raise exception 'No access to Quotes'; end if;
  select coalesce(jsonb_agg(x order by x->>'name'), '[]'::jsonb) into r from (
    select jsonb_build_object('code', f.code, 'brand', f.brand,
      'name', btrim(regexp_replace(f.name, '\s*[0-9]+(\.[0-9]+)?\s*(ml|gm|g|kg|ltr|l|mg|pcs|tabs)\.?\s*$', '', 'i')), 'full_name', f.name,
      'approval_no', nullif(btrim(coalesce(c.cats->>'apn','')),''), 'pack_size', case when f.fill_ml is not null and f.fill_ml > 0 then regexp_replace(regexp_replace(f.fill_ml::text, '(\.[0-9]*[1-9])0+$', '\1'), '\.0+$', '') || ' ' || coalesce(f.fill_unit,'ml') end,
      'rate', p.sell_price,
      'ready', (c.cats->>'approved') = 'true' and nullif(btrim(coalesce(c.cats->>'apn','')),'') is not null and coalesce(f.fill_ml,0) > 0 and coalesce(p.sell_price,0) > 0,
      'why', case when c.code is null or (c.cats->>'approved') is distinct from 'true' then 'Not approved in the BOM' when nullif(btrim(coalesce(c.cats->>'apn','')),'') is null then 'No approval number in the BOM'
                  when coalesce(f.fill_ml,0) <= 0 then 'No pack size in the BOM' when coalesce(p.sell_price,0) <= 0 then 'No sell price in the BOM' end) x
    from public.bom_formulas f join public.zq_brand_links l on l.brand = f.brand and l.party_id = p_party
    left join public.bom_formula_costs c on c.code = f.code left join public.bom_formula_prices p on p.code = f.code) q;
  return r;
end $$;
revoke all on function public.zq_party_bom_products(uuid) from public, anon; grant execute on function public.zq_party_bom_products(uuid) to authenticated;

-- party details from the master (contact person from extra, else a linked Zoho contact)
create or replace function public.zq_party_card(p_party uuid) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare p record; cp text; ct jsonb;
begin
  if not public.hub_can_quotes() then raise exception 'No access to Quotes'; end if;
  select * into p from public.tpo_parties where id = p_party; if not found then return null; end if;
  select coalesce(jsonb_agg(jsonb_build_object('name', z.display_name, 'phone', z.phone, 'email', z.email, 'city', z.city, 'state', z.state) order by z.display_name), '[]'::jsonb) into ct from public.zq_contacts z where z.party_id = p_party;
  cp := coalesce(nullif(p.extra->>'contact_person',''), ct->0->>'name');
  return jsonb_build_object('id', p.id, 'name', p.name, 'city', p.location, 'state', coalesce(nullif(p.state,''), public.zq_state_for_city(p.location)), 'email', coalesce(nullif(p.email,''), ct->0->>'email'),
    'phone', coalesce(nullif(p.phone,''), ct->0->>'phone'), 'address', p.billing_address, 'gst_no', p.gst_no, 'contact_person', cp, 'contacts', ct);
end $$;
revoke all on function public.zq_party_card(uuid) from public, anon; grant execute on function public.zq_party_card(uuid) to authenticated;

-- corrections typed on a quote are written to the party master (contact fields only) and logged; a blank never erases anything
create or replace function public.zq_party_update(p_party uuid, p_changes jsonb, p_request uuid default null) returns integer language plpgsql security definer set search_path = public as $$
declare me text := public.hub_my_name(); n int := 0; k text; v text; old text; p record;
begin
  if not public.hub_can_quotes() then raise exception 'No access to Quotes'; end if;
  select * into p from public.tpo_parties where id = p_party; if not found then return 0; end if;
  for k, v in select key, btrim(value) from jsonb_each_text(coalesce(p_changes,'{}'::jsonb)) loop
    if v is null or v = '' or k not in ('city','state','email','phone','address','contact_person') then continue; end if;
    old := case k when 'city' then p.location when 'state' then p.state when 'email' then p.email when 'phone' then p.phone when 'address' then p.billing_address when 'contact_person' then p.extra->>'contact_person' end;
    if lower(btrim(coalesce(old,''))) = lower(v) then continue; end if;
    if k = 'city' then update public.tpo_parties set location = v, updated_by_name = me, updated_at = now() where id = p_party;
    elsif k = 'state' then update public.tpo_parties set state = v, updated_by_name = me, updated_at = now() where id = p_party;
    elsif k = 'email' then update public.tpo_parties set email = v, updated_by_name = me, updated_at = now() where id = p_party;
    elsif k = 'phone' then update public.tpo_parties set phone = v, updated_by_name = me, updated_at = now() where id = p_party;
    elsif k = 'address' then update public.tpo_parties set billing_address = v, updated_by_name = me, updated_at = now() where id = p_party;
    else update public.tpo_parties set extra = coalesce(extra,'{}'::jsonb) || jsonb_build_object('contact_person', v), updated_by_name = me, updated_at = now() where id = p_party; end if;
    insert into public.zq_party_changes(party_id, field, old_value, new_value, changed_by, request_id) values (p_party, k, old, v, me, p_request);
    n := n + 1;
  end loop;
  if nullif(btrim(coalesce(p_changes->>'city','')),'') is not null and nullif(btrim(coalesce(p_changes->>'state','')),'') is not null then
    insert into public.zq_city_state(city_norm, city, state, added_by) values (regexp_replace(lower(p_changes->>'city'), '[^a-z0-9]', '', 'g'), btrim(p_changes->>'city'), btrim(p_changes->>'state'), me) on conflict do nothing;
  end if;
  return n;
end $$;
revoke all on function public.zq_party_update(uuid, jsonb, uuid) from public, anon; grant execute on function public.zq_party_update(uuid, jsonb, uuid) to authenticated;

create or replace function public.zq_party_change_undo(p_change uuid) returns void language plpgsql security definer set search_path = public as $$
declare c record;
begin
  if not public.hub_can_quotes_admin() then raise exception 'Only an approver can undo this'; end if;
  select * into c from public.zq_party_changes where id = p_change and undone_at is null; if not found then raise exception 'Already undone or not found'; end if;
  if c.field = 'city' then update public.tpo_parties set location = c.old_value where id = c.party_id;
  elsif c.field = 'state' then update public.tpo_parties set state = c.old_value where id = c.party_id;
  elsif c.field = 'email' then update public.tpo_parties set email = c.old_value where id = c.party_id;
  elsif c.field = 'phone' then update public.tpo_parties set phone = c.old_value where id = c.party_id;
  elsif c.field = 'address' then update public.tpo_parties set billing_address = c.old_value where id = c.party_id;
  else update public.tpo_parties set extra = case when c.old_value is null then coalesce(extra,'{}'::jsonb) - 'contact_person' else coalesce(extra,'{}'::jsonb) || jsonb_build_object('contact_person', c.old_value) end where id = c.party_id; end if;
  update public.zq_party_changes set undone_at = now() where id = p_change;
end $$;
revoke all on function public.zq_party_change_undo(uuid) from public, anon; grant execute on function public.zq_party_change_undo(uuid) to authenticated;
create or replace function public.zq_party_changes_list() returns jsonb language sql stable security definer set search_path = public as $$
  select case when public.hub_can_quotes_admin() then coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'party', p.name, 'field', c.field, 'old', c.old_value, 'new', c.new_value, 'by', c.changed_by, 'at', c.changed_at, 'undone', c.undone_at is not null) order by c.changed_at desc), '[]'::jsonb) else '[]'::jsonb end
  from (select * from public.zq_party_changes order by changed_at desc limit 100) c join public.tpo_parties p on p.id = c.party_id $$;
revoke all on function public.zq_party_changes_list() from public, anon; grant execute on function public.zq_party_changes_list() to authenticated;

-- BOM-side gaps: formulas that cannot be quoted yet, and brands with no party
create or replace function public.zq_bom_gaps2() returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.hub_can_quotes() then raise exception 'No access to Quotes'; end if;
  return jsonb_build_object(
   'formulas', (select coalesce(jsonb_agg(jsonb_build_object('code', f.code, 'name', f.name, 'brand', nullif(btrim(coalesce(f.brand,'')),''), 'approval_no', nullif(btrim(coalesce(c.cats->>'apn','')),''),
        'why', array_to_string(array_remove(array[
          case when btrim(coalesce(f.brand,'')) = '' then 'No brand owner' end,
          case when c.code is null or (c.cats->>'approved') is distinct from 'true' then 'Not approved' end,
          case when nullif(btrim(coalesce(c.cats->>'apn','')),'') is null then 'No approval number' end,
          case when coalesce(f.fill_ml,0) <= 0 then 'No pack size' end,
          case when coalesce(p.sell_price,0) <= 0 then 'No sell price' end], null), ', ')) order by f.brand nulls first, f.name), '[]'::jsonb)
     from public.bom_formulas f left join public.bom_formula_costs c on c.code = f.code left join public.bom_formula_prices p on p.code = f.code
     where btrim(coalesce(f.brand,'')) = '' or c.code is null or (c.cats->>'approved') is distinct from 'true' or nullif(btrim(coalesce(c.cats->>'apn','')),'') is null or coalesce(f.fill_ml,0) <= 0 or coalesce(p.sell_price,0) <= 0),
   'brands', (select coalesce(jsonb_agg(jsonb_build_object('brand', b.brand, 'formulas', b.n) order by b.brand), '[]'::jsonb) from (select brand, count(*) n from public.bom_formulas where btrim(coalesce(brand,'')) <> ''
      and not exists (select 1 from public.zq_brand_links l where l.brand = bom_formulas.brand) and not exists (select 1 from public.zq_brand_skips s where s.brand = bom_formulas.brand) group by brand) b));
end $$;
revoke all on function public.zq_bom_gaps2() from public, anon; grant execute on function public.zq_bom_gaps2() to authenticated;

-- seed the city -> state lookup: cities already used in Zoho contacts and the party master (the commonest state per city), then a standard list
insert into public.zq_city_state(city_norm, city, state, added_by)
select distinct on (n) n, city, state, 'seed' from (
  select regexp_replace(lower(city), '[^a-z0-9]', '', 'g') n, btrim(city) city, btrim(state) state, count(*) c from public.zq_contacts where btrim(coalesce(city,'')) <> '' and btrim(coalesce(state,'')) <> '' group by 1,2,3
  union all select regexp_replace(lower(location), '[^a-z0-9]', '', 'g'), btrim(location), btrim(state), count(*) from public.tpo_parties where btrim(coalesce(location,'')) <> '' and btrim(coalesce(state,'')) <> '' group by 1,2,3) s
where n <> '' order by n, c desc on conflict do nothing;
insert into public.zq_city_state(city_norm, city, state, added_by)
select regexp_replace(lower(c), '[^a-z0-9]', '', 'g'), c, s, 'seed' from (values
('Mumbai','Maharashtra'),('Pune','Maharashtra'),('Nagpur','Maharashtra'),('Nashik','Maharashtra'),('Thane','Maharashtra'),('Aurangabad','Maharashtra'),('Kolhapur','Maharashtra'),('Solapur','Maharashtra'),
('Delhi','Delhi'),('New Delhi','Delhi'),('Gurgaon','Haryana'),('Gurugram','Haryana'),('Faridabad','Haryana'),('Panipat','Haryana'),('Ambala','Haryana'),('Karnal','Haryana'),('Hisar','Haryana'),('Rohtak','Haryana'),('Sonipat','Haryana'),('Yamunanagar','Haryana'),('Panchkula','Haryana'),('Baddi','Himachal Pradesh'),('Solan','Himachal Pradesh'),('Shimla','Himachal Pradesh'),('Paonta Sahib','Himachal Pradesh'),('Nalagarh','Himachal Pradesh'),('Kala Amb','Himachal Pradesh'),
('Chandigarh','Chandigarh'),('Mohali','Punjab'),('Zirakpur','Punjab'),('Ludhiana','Punjab'),('Amritsar','Punjab'),('Jalandhar','Punjab'),('Patiala','Punjab'),('Bathinda','Punjab'),('Derabassi','Punjab'),('Dera Bassi','Punjab'),('Rajpura','Punjab'),('Pathankot','Punjab'),('Hoshiarpur','Punjab'),
('Dehradun','Uttarakhand'),('Haridwar','Uttarakhand'),('Roorkee','Uttarakhand'),('Rudrapur','Uttarakhand'),('Kashipur','Uttarakhand'),('Haldwani','Uttarakhand'),
('Jaipur','Rajasthan'),('Jodhpur','Rajasthan'),('Udaipur','Rajasthan'),('Kota','Rajasthan'),('Ajmer','Rajasthan'),('Bhiwadi','Rajasthan'),('Alwar','Rajasthan'),('Bikaner','Rajasthan'),
('Lucknow','Uttar Pradesh'),('Kanpur','Uttar Pradesh'),('Noida','Uttar Pradesh'),('Greater Noida','Uttar Pradesh'),('Ghaziabad','Uttar Pradesh'),('Agra','Uttar Pradesh'),('Varanasi','Uttar Pradesh'),('Meerut','Uttar Pradesh'),('Allahabad','Uttar Pradesh'),('Prayagraj','Uttar Pradesh'),('Bareilly','Uttar Pradesh'),('Moradabad','Uttar Pradesh'),('Aligarh','Uttar Pradesh'),('Gorakhpur','Uttar Pradesh'),('Saharanpur','Uttar Pradesh'),('Mathura','Uttar Pradesh'),
('Ahmedabad','Gujarat'),('Surat','Gujarat'),('Vadodara','Gujarat'),('Rajkot','Gujarat'),('Gandhinagar','Gujarat'),('Bhavnagar','Gujarat'),('Vapi','Gujarat'),('Ankleshwar','Gujarat'),('Daman','Dadra and Nagar Haveli and Daman and Diu'),('Silvassa','Dadra and Nagar Haveli and Daman and Diu'),
('Bengaluru','Karnataka'),('Bangalore','Karnataka'),('Mysore','Karnataka'),('Mysuru','Karnataka'),('Hubli','Karnataka'),('Mangalore','Karnataka'),('Belgaum','Karnataka'),
('Chennai','Tamil Nadu'),('Coimbatore','Tamil Nadu'),('Madurai','Tamil Nadu'),('Trichy','Tamil Nadu'),('Salem','Tamil Nadu'),('Tiruppur','Tamil Nadu'),('Erode','Tamil Nadu'),
('Hyderabad','Telangana'),('Secunderabad','Telangana'),('Warangal','Telangana'),('Visakhapatnam','Andhra Pradesh'),('Vijayawada','Andhra Pradesh'),('Guntur','Andhra Pradesh'),('Tirupati','Andhra Pradesh'),
('Kochi','Kerala'),('Cochin','Kerala'),('Thiruvananthapuram','Kerala'),('Trivandrum','Kerala'),('Kozhikode','Kerala'),('Calicut','Kerala'),('Thrissur','Kerala'),
('Kolkata','West Bengal'),('Howrah','West Bengal'),('Siliguri','West Bengal'),('Durgapur','West Bengal'),('Bhubaneswar','Odisha'),('Cuttack','Odisha'),('Rourkela','Odisha'),
('Patna','Bihar'),('Gaya','Bihar'),('Muzaffarpur','Bihar'),('Ranchi','Jharkhand'),('Jamshedpur','Jharkhand'),('Dhanbad','Jharkhand'),('Guwahati','Assam'),('Dibrugarh','Assam'),
('Bhopal','Madhya Pradesh'),('Indore','Madhya Pradesh'),('Gwalior','Madhya Pradesh'),('Jabalpur','Madhya Pradesh'),('Ujjain','Madhya Pradesh'),('Raipur','Chhattisgarh'),('Bhilai','Chhattisgarh'),('Bilaspur','Chhattisgarh'),
('Jammu','Jammu and Kashmir'),('Srinagar','Jammu and Kashmir'),('Panaji','Goa'),('Margao','Goa'),('Goa','Goa'),('Puducherry','Puducherry'),('Pondicherry','Puducherry')) v(c, s) on conflict do nothing;

-- zq_apply_repeat: after the request is created, write the party-detail corrections typed on the form to the master (head.party_update = {city,state,email,phone,address,contact_person})
do $$ declare d text; begin
  d := pg_get_functiondef('public.zq_apply_repeat'::regproc);
  if position('zq_party_update' in d) = 0 then
    d := replace(d, E'  for x in select * from jsonb_array_elements(p_lines) loop', E'  if jsonb_typeof(p_head->''party_update'') = ''object'' then perform public.zq_party_update(pid, p_head->''party_update'', rid); end if;\n  for x in select * from jsonb_array_elements(p_lines) loop');
    execute d;
  end if;
end $$;

-- (applied live afterwards) zq_brand_review rewritten with materialised CTEs: 11.7 s -> 50 ms (the browser's 8 s limit made the review screen come up empty).
-- The live definition replaces the one above; it computes each brand's and party's name core once and joins on it.
