-- Quotes: (1) Velite India can issue quotes, and the company can be chosen by hand; (2) HSN and GST rate of every product, confirmed once by Accounts.

-- 1. Velite India's letterhead (name, address, GSTIN, D.L. no. as already kept in Export). Bank details are typed by the owner under Quotes > Settings.
insert into public.zq_companies(name, address, gstin, email, phone, sort, is_active, short_code, dl_no, state_code)
select f.name, regexp_replace(f.address, ',\s*India\s*$', ''), f.gstin, f.email, f.phone, 3, true, 'VI', f.dl_no, '03'
from public.exp_firms f where f.id = 'VI' and not exists (select 1 from public.zq_companies c where c.short_code = 'VI' or lower(btrim(c.name)) = 'velite india');

-- true = the company was picked by a person, so the approval number (VP / RVH) no longer decides it
alter table public.zq_requests add column if not exists company_manual boolean not null default false;

create or replace function public.zq_choose_company(p_request uuid, p_company uuid) returns text language plpgsql security definer set search_path to 'public' as $$
declare r public.zq_requests; want uuid; old_name text; new_name text; pi text;
begin
  if not public.hub_can_quotes() then raise exception 'No access to Quotes'; end if;
  select * into r from public.zq_requests where id = p_request for update;
  if not found then raise exception 'Quote not found'; end if;
  if r.status in ('cancelled','lost','expired') then raise exception 'This quote is closed'; end if;
  select name into new_name from public.zq_companies where id = p_company and is_active;
  if new_name is null then raise exception 'Choose a company'; end if;
  select p.pi_no into pi from public.zq_proformas p where p.request_id = p_request and p.status <> 'cancelled' limit 1;
  if pi is not null and r.company_id is distinct from p_company then raise exception 'Cancel proforma % first; then the company can be changed', pi; end if;
  want := public.zq_company_for(p_request);
  select name into old_name from public.zq_companies where id = r.company_id;
  update public.zq_requests set company_id = p_company, company_manual = (want is distinct from p_company) where id = p_request;
  if r.company_id is distinct from p_company then
    insert into public.zq_events(request_id, kind, detail, by_name) values (p_request, 'company_set', jsonb_build_object('company', new_name, 'was', old_name, 'by_hand', true), public.hub_my_name());
  end if;
  return new_name;
end $$;
revoke all on function public.zq_choose_company(uuid, uuid) from public, anon;
grant execute on function public.zq_choose_company(uuid, uuid) to authenticated;

-- the four functions below are the live ones, changed only to keep / respect company_manual
create or replace function public.zq_edit_request(p_request uuid, p_head jsonb, p_lines jsonb) returns void language plpgsql security definer set search_path = public as $$
declare r public.zq_requests; me text := public.hub_my_name(); n int; a record;
begin
  if not public.hub_can_quotes() then raise exception 'No access to Quotes'; end if;
  select * into r from public.zq_requests where id = p_request for update;
  if not found then raise exception 'Quote request not found'; end if;
  if r.status <> 'requested' then raise exception 'This request is already %. Only a request waiting for its price can be edited.', r.status; end if;
  if r.created_by is distinct from auth.uid() and not public.hub_can_quotes_admin() then raise exception 'Only the person who asked, or an approver, can edit this request'; end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then raise exception 'At least one product is needed'; end if;
  update public.zq_requests set
    company_id = nullif(p_head->>'company_id','')::uuid, company_manual = coalesce((p_head->>'company_manual')::boolean, false), party_id = nullif(p_head->>'party_id','')::uuid, contact_id = nullif(p_head->>'contact_id',''),
    customer_name = p_head->>'customer_name', contact_person = p_head->>'contact_person', company_line = p_head->>'company_line',
    city = p_head->>'city', state = p_head->>'state', country = p_head->>'country', email = p_head->>'email', phone = p_head->>'phone',
    include_printed = coalesce((p_head->>'include_printed')::boolean, false), note_id = nullif(p_head->>'note_id','')::uuid, note_text = p_head->>'note_text',
    terms = coalesce(p_head->'terms', '[]'::jsonb), remarks = p_head->>'remarks'
  where id = p_request;
  delete from public.zq_request_lines where request_id = p_request;
  delete from public.zq_drafts where request_id = p_request;
  insert into public.zq_request_lines(request_id, line_no, approval_no, formula_code, product_name, description, pack_size, qty, packaging)
  select p_request, (x.ord)::int, nullif(x.v->>'approval_no',''), nullif(x.v->>'formula_code',''), x.v->>'product_name', nullif(x.v->>'description',''), nullif(x.v->>'pack_size',''),
         (x.v->>'qty')::numeric, coalesce(x.v->'packaging', '[]'::jsonb)
  from jsonb_array_elements(p_lines) with ordinality as x(v, ord);
  get diagnostics n = row_count;
  insert into public.zq_events(request_id, kind, detail, by_name) values (p_request, 'edited', jsonb_build_object('lines', n), me);
  for a in select p.id from public.hub_profiles p where p.status = 'approved' and (p.role = 'owner' or p.quotes_admin) and p.id is distinct from auth.uid() loop
    insert into public.hub_notifications(user_id, kind, title, body, entity_type, entity_id, actor_name)
    values (a.id, 'quote_followup', '✏️ Quote request for ' || r.customer_name || ' was edited', coalesce(me, 'Someone') || ' changed it before pricing. Please look at it again.', 'quote', r.id, me);
  end loop;
end $$;

create or replace function public.zq_apply_repeat(p_head jsonb, p_lines jsonb)
 returns uuid language plpgsql security definer set search_path to 'public' as $function$
declare me text := public.hub_my_name(); rid uuid; x jsonb; i int := 0; lk jsonb; pid uuid := nullif(p_head->>'party_id','')::uuid; pr numeric; src jsonb; d date; a record;
  md text; nopr int := 0;
begin
  if not public.hub_can_quotes() then raise exception 'No access to Quotes'; end if;
  if pid is null or not exists (select 1 from public.tpo_parties where id = pid) then raise exception 'Choose an existing party'; end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then raise exception 'Add at least one product'; end if;
  insert into public.zq_requests(kind, company_manual, company_id, party_id, contact_id, customer_name, contact_person, company_line, city, state, country, email, phone, include_printed, note_id, note_text, terms, remarks)
  values ('repeat', coalesce((p_head->>'company_manual')::boolean, false), coalesce(nullif(p_head->>'company_id','')::uuid, (select c.id from public.zq_companies c where c.is_active order by c.sort limit 1)), pid, nullif(p_head->>'contact_id',''), p_head->>'customer_name', p_head->>'contact_person', p_head->>'company_line', p_head->>'city', p_head->>'state', p_head->>'country', p_head->>'email', p_head->>'phone',
          coalesce((p_head->>'include_printed')::boolean, false), nullif(p_head->>'note_id','')::uuid, p_head->>'note_text', coalesce(p_head->'terms','[]'::jsonb), p_head->>'remarks') returning id into rid;
  if jsonb_typeof(p_head->'party_update') = 'object' then perform public.zq_party_update(pid, p_head->'party_update', rid); end if;
  for x in select * from jsonb_array_elements(p_lines) loop
    i := i + 1;
    md := nullif(x->>'mode','');
    if md is not null and md not in ('owner_decides','bom_needed','manual') then raise exception 'Line %: unknown way of pricing', i; end if;
    if nullif(x->>'qty','') is null or (x->>'qty')::numeric <= 0 then raise exception 'Line %: enter the quantity', i; end if;
    if coalesce(btrim(x->>'product_name'),'') = '' then raise exception 'Line %: enter the product name', i; end if;
    lk := public.zq_repeat_lookup(pid, x->>'product_name', x->>'approval_no', null, x->>'pack_size'); src := lk->'source';
    if src is null or jsonb_typeof(src) = 'null' then
      if md is null then raise exception 'Line %: %', i, coalesce(lk->'bom'->>'message', 'the BOM rate was not found'); end if;
      nopr := nopr + 1;
      insert into public.zq_request_lines(request_id, line_no, approval_no, formula_code, product_name, description, pack_size, qty, packaging, proposed_price, source, slip)
      values (rid, i, nullif(btrim(coalesce(x->>'approval_no','')),''), nullif(x->>'formula_code',''), x->>'product_name', nullif(x->>'description',''), nullif(x->>'pack_size',''), (x->>'qty')::numeric,
              coalesce(x->'packaging','[]'::jsonb), null,
              jsonb_build_object('origin', md, 'note', nullif(btrim(coalesce(x->>'mode_note','')),''), 'bom_message', lk->'bom'->>'message', 'asked_on', current_date, 'pack_size', nullif(x->>'pack_size','')),
              coalesce(x->'slip','{}'::jsonb));
      continue;
    end if;
    d := (src->>'date')::date;
    if d is null then raise exception 'Line %: the last rate has no date. Use New quote instead.', i; end if;
    if nullif(btrim(coalesce(x->>'approval_no','')),'') is not null and not coalesce((lk->'approval'->>'found')::boolean, false) then raise exception 'Line %: approval number % is not in the approvals list', i, x->>'approval_no'; end if;
    pr := (src->>'price')::numeric;
    insert into public.zq_request_lines(request_id, line_no, approval_no, formula_code, product_name, description, pack_size, qty, packaging, proposed_price, source, slip)
    values (rid, i, nullif(btrim(coalesce(x->>'approval_no','')),''), coalesce(nullif(x->>'formula_code',''), src->>'formula', lk->'approval'->>'formula'), x->>'product_name', nullif(x->>'description',''), nullif(x->>'pack_size',''), (x->>'qty')::numeric,
            coalesce(x->'packaging','[]'::jsonb), pr, src, coalesce(x->'slip','{}'::jsonb));
  end loop;
  insert into public.zq_events(request_id, kind, detail, by_name) values (rid, 'repeat_applied', jsonb_build_object('lines', i, 'without_rate', nopr), me);
  for a in select p.id from public.hub_profiles p where p.status = 'approved' and (p.role = 'owner' or p.quotes_admin) and p.id is distinct from auth.uid() loop
    insert into public.hub_notifications(user_id, kind, title, body, entity_type, entity_id, actor_name)
    values (a.id, 'quote', case when nopr > 0 then 'Quote to approve: ' || nopr || ' product(s) have no BOM rate' else 'Repeat quote to approve' end,
            coalesce(p_head->>'customer_name','') || ' - ' || i || ' product(s)' || case when nopr > 0 then ', ' || nopr || ' need a BOM or a hand price' else ', at the last approved rate' end, 'quote', rid, me);
  end loop;
  return rid;
end $function$;

create or replace function public.zq_proforma_company_check() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare want uuid; cn text;
begin
  -- a company picked by hand is respected (e.g. a Velite Healthcare product supplied by Velite India)
  if exists (select 1 from public.zq_requests where id = new.request_id and company_manual) then return new; end if;
  if exists (select 1 from public.zq_request_lines where request_id = new.request_id and approval_no ~* '^\s*VP\s*-?\s*\d')
     and exists (select 1 from public.zq_request_lines where request_id = new.request_id and approval_no ~* '^\s*R?VH\s*-?\s*\d') then
    raise exception 'This quote has products of both Velite Pharmaceuticals (VP) and Velite Healthcare (RVH). Make a separate quote and proforma for each company.'; end if;
  want := public.zq_company_for(new.request_id);
  if want is not null and new.company_id is distinct from want then
    select name into cn from public.zq_companies where id = want;
    raise exception 'The approval number belongs to %. Correct the company on the quote first.', cn; end if;
  return new;
end $$;

create or replace function public.zq_fix_company(p_request uuid) returns text language plpgsql security definer set search_path to 'public' as $$
declare r public.zq_requests; want uuid; old_name text; new_name text; pi text;
begin
  if not public.hub_can_quotes() then raise exception 'No access to Quotes'; end if;
  select * into r from public.zq_requests where id = p_request for update;
  if not found then raise exception 'Quote not found'; end if;
  want := public.zq_company_for(p_request);
  if want is null then raise exception 'The approval numbers on this quote do not point to one company'; end if;
  select name into new_name from public.zq_companies where id = want;
  if r.company_id is not distinct from want then return new_name; end if;
  select p.pi_no into pi from public.zq_proformas p where p.request_id = p_request and p.status <> 'cancelled' limit 1;
  if pi is not null then raise exception 'Cancel proforma % first; then the company can be corrected', pi; end if;
  select name into old_name from public.zq_companies where id = r.company_id;
  update public.zq_requests set company_id = want, company_manual = false where id = p_request;
  insert into public.zq_events(request_id, kind, detail, by_name) values (p_request, 'company_set', jsonb_build_object('company', new_name, 'was', old_name), public.hub_my_name());
  return new_name;
end $$;

-- 2. HSN and GST rate per product (key = approval number; a product without one is kept by its name)
alter table public.hub_profiles add column if not exists gst_access boolean not null default false;
create or replace function public.hub_can_gst() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.hub_profiles where id = auth.uid() and status = 'approved' and (role = 'owner' or gst_access)) $$;
revoke all on function public.hub_can_gst() from public, anon;
grant execute on function public.hub_can_gst() to authenticated;
create or replace function public.hub_admin_set_gst(p_user uuid, p_on boolean) returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.hub_is_owner() then raise exception 'Owners only'; end if;
  update public.hub_profiles set gst_access = p_on where id = p_user;
end $$;
revoke all on function public.hub_admin_set_gst(uuid, boolean) from public, anon;
grant execute on function public.hub_admin_set_gst(uuid, boolean) to authenticated;

create table if not exists public.zq_gst_rates (
  key text primary key, approval_no text, product_name text, hsn text not null check (hsn ~ '^(\d{4}|\d{6}|\d{8})$'), gst numeric not null check (gst >= 0 and gst <= 40),
  confirmed_by uuid, confirmed_by_name text, confirmed_at timestamptz not null default now());
create table if not exists public.zq_gst_log (id bigint generated always as identity primary key, key text not null, old_hsn text, old_gst numeric, hsn text, gst numeric, by_name text, at timestamptz not null default now());
alter table public.zq_gst_rates enable row level security;
alter table public.zq_gst_log enable row level security;
revoke all on public.zq_gst_rates, public.zq_gst_log from anon, authenticated;

-- every approved product, with the brands made on it, the HSN / GST kept in Zoho as a suggestion, and what Accounts confirmed
create or replace function public.zq_gst_list() returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not (public.hub_can_quotes() or public.hub_can_gst()) then raise exception 'Not allowed'; end if;
  return (
    with ap as (select distinct on (public.zq_apn_norm(approval_no)) public.zq_apn_norm(approval_no) k, approval_no, cosmetic_name, product_name from public.bom_approvals where coalesce(btrim(approval_no), '') <> '' order by 1),
    ln as (select coalesce(nullif(public.zq_apn_norm(approval_no), ''), 'N:' || public.zq_norm_name(product_name)) k, nullif(btrim(approval_no), '') approval_no, product_name from public.zq_request_lines),
    base as (select k, approval_no, coalesce(nullif(btrim(cosmetic_name), ''), product_name) nm, product_name bom_brands from ap
      union all select distinct on (ln.k) ln.k, ln.approval_no, ln.product_name, null from ln where not exists (select 1 from ap where ap.k = ln.k)),
    br as (select public.zq_apn_norm(retention_approval_number) k, btrim(brand_name) b, public.zq_norm_name(brand_name) nn, (deleted_at is null and order_date >= current_date - 365)::int u from public.tpo_orders where coalesce(btrim(retention_approval_number), '') <> ''
      union all select public.zq_apn_norm(approval_number), btrim(brand_name), public.zq_norm_name(brand_name), 0 from public.tpo_products where coalesce(btrim(approval_number), '') <> ''
      union all select k, btrim(product_name), public.zq_norm_name(product_name), 1 from ln),
    used as (select k, sum(u) used, (array_agg(distinct upper(b)) filter (where b <> ''))[1:8] brands from br group by k),
    names as (select k, nn from br where nn <> '' union select k, public.zq_norm_name(nm) from base),
    zi as (select public.zq_norm_name(name) nn, btrim(hsn) hsn, coalesce(tax_intra, tax_inter) gst from public.zq_items where coalesce(btrim(hsn), '') <> ''),
    hit as (select n.k, zi.hsn, zi.gst, count(*) c from names n join zi on zi.nn = n.nn and n.nn <> '' group by 1, 2, 3),
    sug as (select k, (array_agg(hsn order by c desc, hsn))[1] hsn, (array_agg(gst order by c desc, hsn))[1] gst, count(*) > 1 many from hit group by k)
    select coalesce(jsonb_agg(jsonb_build_object('key', b.k, 'approval_no', b.approval_no, 'name', b.nm, 'brands', coalesce(to_jsonb(u.brands), '[]'::jsonb), 'bom_brands', b.bom_brands, 'used', coalesce(u.used, 0),
      'sug_hsn', s.hsn, 'sug_gst', s.gst, 'sug_many', coalesce(s.many, false), 'hsn', g.hsn, 'gst', g.gst, 'by', g.confirmed_by_name, 'at', g.confirmed_at) order by coalesce(u.used, 0) desc, b.approval_no), '[]'::jsonb)
    from base b left join used u on u.k = b.k left join sug s on s.k = b.k left join public.zq_gst_rates g on g.key = b.k);
end $$;
revoke all on function public.zq_gst_list() from public, anon;
grant execute on function public.zq_gst_list() to authenticated;

-- rows: [{key, approval_no, name, hsn, gst}]; all are saved or none
create or replace function public.zq_gst_save(p_rows jsonb) returns int language plpgsql security definer set search_path = public as $$
declare x jsonb; o public.zq_gst_rates; n int := 0; me text := public.hub_my_name(); h text; g numeric;
begin
  if not public.hub_can_gst() then raise exception 'Only the Accounts team (ticked in Admin) or an owner can confirm GST rates'; end if;
  if jsonb_typeof(p_rows) <> 'array' then raise exception 'Nothing to save'; end if;
  for x in select * from jsonb_array_elements(p_rows) loop
    h := btrim(coalesce(x->>'hsn', '')); g := nullif(btrim(coalesce(x->>'gst', '')), '')::numeric;
    if coalesce(x->>'key', '') = '' then raise exception 'Product missing'; end if;
    if h !~ '^(\d{4}|\d{6}|\d{8})$' then raise exception '%: the HSN must be 4, 6 or 8 digits', coalesce(x->>'approval_no', x->>'name'); end if;
    if g is null or g not in (0, 5, 18, 40) then raise exception '%: choose the GST rate', coalesce(x->>'approval_no', x->>'name'); end if;
    select * into o from public.zq_gst_rates where key = x->>'key' for update;
    insert into public.zq_gst_rates(key, approval_no, product_name, hsn, gst, confirmed_by, confirmed_by_name) values (x->>'key', nullif(x->>'approval_no', ''), x->>'name', h, g, auth.uid(), me)
      on conflict (key) do update set approval_no = excluded.approval_no, product_name = excluded.product_name, hsn = excluded.hsn, gst = excluded.gst, confirmed_by = excluded.confirmed_by, confirmed_by_name = excluded.confirmed_by_name, confirmed_at = now();
    insert into public.zq_gst_log(key, old_hsn, old_gst, hsn, gst, by_name) values (x->>'key', o.hsn, o.gst, h, g, me);
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.zq_gst_save(jsonb) from public, anon;
grant execute on function public.zq_gst_save(jsonb) to authenticated;
