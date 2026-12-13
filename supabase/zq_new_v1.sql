-- Quotes (new): requests started by Quotes staff, priced and approved by approvers, then shared. BOM costs are readable by approvers only.
alter table public.hub_profiles add column if not exists quotes_admin boolean not null default false;
create or replace function public.hub_can_quotes_admin() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.hub_profiles where id = auth.uid() and status = 'approved' and (role = 'owner' or quotes_admin)) $$;
create or replace function public.hub_admin_set_quotes_admin(p_user uuid, p_on boolean) returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.hub_is_owner() then raise exception 'Owners only'; end if;
  update public.hub_profiles set quotes_admin = p_on where id = p_user;
end $$;

-- BOM cost per piece in parts (sent by the BOM app's export). Approvers only.
create table if not exists public.bom_formula_costs (code text primary key, cats jsonb, cost jsonb, synced_at timestamptz not null default now());
alter table public.bom_formula_costs enable row level security;
drop policy if exists bom_formula_costs_read on public.bom_formula_costs;
create policy bom_formula_costs_read on public.bom_formula_costs for select using (public.hub_can_quotes_admin());

create table if not exists public.zq_companies (
  id uuid primary key default gen_random_uuid(), name text not null, address text, gstin text, email text, phone text, sort int not null default 0, is_active boolean not null default true,
  created_at timestamptz not null default now()
);
create table if not exists public.zq_terms (
  id uuid primary key default gen_random_uuid(), kind text not null check (kind in ('term','note')), grp text, label text not null, body text not null,
  default_on boolean not null default true, sort int not null default 0, is_active boolean not null default true
);
create sequence if not exists public.zq_quote_seq start 832;

create table if not exists public.zq_requests (
  id uuid primary key default gen_random_uuid(), quote_no text unique,
  company_id uuid references public.zq_companies(id), party_id uuid references public.tpo_parties(id) on delete set null, contact_id text references public.zq_contacts(zoho_id) on delete set null,
  customer_name text not null, contact_person text, company_line text, city text, state text, country text, email text, phone text,
  status text not null default 'requested' check (status in ('requested','approved','sent','accepted','lost','expired','cancelled')),
  include_printed boolean not null default false, note_id uuid references public.zq_terms(id), note_text text, terms jsonb not null default '[]'::jsonb,
  remarks text, valid_days int not null default 15, quote_date date, approved_by text, approved_at timestamptz, sent_by text, sent_at timestamptz, outcome_reason text, closed_at timestamptz,
  created_by uuid default auth.uid(), created_by_name text, created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table if not exists public.zq_request_lines (
  id uuid primary key default gen_random_uuid(), request_id uuid not null references public.zq_requests(id) on delete cascade, line_no int not null,
  approval_no text, formula_code text, product_name text not null, description text, pack_size text, qty numeric, unit text not null default 'pcs',
  packaging jsonb not null default '[]'::jsonb, include_box boolean not null default false, remarks text, unique (request_id, line_no)
);
-- the price lives apart so it can stay hidden from preparers until the quote is approved
create table if not exists public.zq_line_prices (
  line_id uuid primary key references public.zq_request_lines(id) on delete cascade, request_id uuid not null references public.zq_requests(id) on delete cascade,
  price numeric not null check (price > 0), cost_pc numeric, note text, set_by text, set_at timestamptz not null default now()
);
create table if not exists public.zq_events (
  id bigserial primary key, request_id uuid not null references public.zq_requests(id) on delete cascade, kind text not null, detail jsonb, by_name text, at timestamptz not null default now()
);
create index if not exists zq_requests_status_idx on public.zq_requests(status, created_at desc);
create index if not exists zq_events_req_idx on public.zq_events(request_id, at);

do $$ declare t text; begin
  foreach t in array array['zq_companies','zq_terms','zq_requests','zq_request_lines','zq_line_prices','zq_events'] loop
    execute format('alter table public.%I enable row level security', t);
  end loop; end $$;
drop policy if exists zq_companies_read on public.zq_companies; create policy zq_companies_read on public.zq_companies for select using (public.hub_can_quotes());
drop policy if exists zq_companies_write on public.zq_companies; create policy zq_companies_write on public.zq_companies for all using (public.hub_is_owner()) with check (public.hub_is_owner());
drop policy if exists zq_terms_read on public.zq_terms; create policy zq_terms_read on public.zq_terms for select using (public.hub_can_quotes());
drop policy if exists zq_terms_write on public.zq_terms; create policy zq_terms_write on public.zq_terms for all using (public.hub_can_quotes_admin()) with check (public.hub_can_quotes_admin());
drop policy if exists zq_requests_read on public.zq_requests; create policy zq_requests_read on public.zq_requests for select using (public.hub_can_quotes());
drop policy if exists zq_requests_ins on public.zq_requests; create policy zq_requests_ins on public.zq_requests for insert with check (public.hub_can_quotes() and status = 'requested' and quote_no is null);
drop policy if exists zq_requests_upd on public.zq_requests; create policy zq_requests_upd on public.zq_requests for update using (public.hub_can_quotes_admin() or (public.hub_can_quotes() and status = 'requested' and created_by = auth.uid())) with check (public.hub_can_quotes_admin() or (public.hub_can_quotes() and status = 'requested'));
drop policy if exists zq_lines_read on public.zq_request_lines; create policy zq_lines_read on public.zq_request_lines for select using (public.hub_can_quotes());
drop policy if exists zq_lines_write on public.zq_request_lines; create policy zq_lines_write on public.zq_request_lines for all
  using (public.hub_can_quotes_admin() or (public.hub_can_quotes() and exists (select 1 from public.zq_requests r where r.id = request_id and r.status = 'requested' and r.created_by = auth.uid())))
  with check (public.hub_can_quotes_admin() or (public.hub_can_quotes() and exists (select 1 from public.zq_requests r where r.id = request_id and r.status = 'requested' and r.created_by = auth.uid())));
drop policy if exists zq_prices_read on public.zq_line_prices;
create policy zq_prices_read on public.zq_line_prices for select using (public.hub_can_quotes_admin() or (public.hub_can_quotes() and exists (select 1 from public.zq_requests r where r.id = request_id and r.status in ('approved','sent','accepted','lost','expired'))));
drop policy if exists zq_events_read on public.zq_events; create policy zq_events_read on public.zq_events for select using (public.hub_can_quotes());

create or replace function public.zq_stamp() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then new.created_by := auth.uid(); new.created_by_name := coalesce(public.hub_my_name(), new.created_by_name); new.created_at := now(); end if;
  new.updated_at := now(); return new;
end $$;
drop trigger if exists zq_requests_stamp on public.zq_requests;
create trigger zq_requests_stamp before insert or update on public.zq_requests for each row when (auth.uid() is not null) execute function public.zq_stamp();

-- Approver: set every price, approve, and give the quote its number. Refuses a missing or zero price.
create or replace function public.zq_approve(p_request uuid, p_prices jsonb, p_valid_days int default 15) returns text language plpgsql security definer set search_path = public as $$
declare r public.zq_requests; l record; pr numeric; me text := public.hub_my_name(); n int := 0; no text;
begin
  if not public.hub_can_quotes_admin() then raise exception 'Only a quote approver can approve prices'; end if;
  select * into r from public.zq_requests where id = p_request for update;
  if not found then raise exception 'Quote request not found'; end if;
  if r.status <> 'requested' then raise exception 'This request is already %', r.status; end if;
  for l in select * from public.zq_request_lines where request_id = p_request order by line_no loop
    pr := nullif(p_prices -> l.id::text ->> 'price', '')::numeric;
    if pr is null or pr <= 0 then raise exception 'Line % (%) has no price', l.line_no, l.product_name; end if;
    insert into public.zq_line_prices(line_id, request_id, price, cost_pc, note, set_by) values (l.id, p_request, pr, nullif(p_prices -> l.id::text ->> 'cost_pc','')::numeric, nullif(p_prices -> l.id::text ->> 'note',''), me)
      on conflict (line_id) do update set price = excluded.price, cost_pc = excluded.cost_pc, note = excluded.note, set_by = excluded.set_by, set_at = now();
    n := n + 1;
  end loop;
  if n = 0 then raise exception 'This request has no products'; end if;
  no := 'QT-' || lpad(nextval('public.zq_quote_seq')::text, 6, '0');
  update public.zq_requests set status = 'approved', quote_no = no, quote_date = current_date, valid_days = coalesce(p_valid_days, 15), approved_by = me, approved_at = now() where id = p_request;
  insert into public.zq_events(request_id, kind, detail, by_name) values (p_request, 'approved', jsonb_build_object('quote_no', no), me);
  return no;
end $$;
revoke all on function public.zq_approve(uuid, jsonb, int) from public, anon; grant execute on function public.zq_approve(uuid, jsonb, int) to authenticated;

-- Move a quote on: sent, accepted, lost, expired, cancelled. Sent is open to all Quotes staff; the rest too, a reason is asked for lost.
create or replace function public.zq_set_status(p_request uuid, p_status text, p_reason text default null) returns void language plpgsql security definer set search_path = public as $$
declare r public.zq_requests; me text := public.hub_my_name();
begin
  if not public.hub_can_quotes() then raise exception 'No access to Quotes'; end if;
  select * into r from public.zq_requests where id = p_request for update;
  if not found then raise exception 'Quote request not found'; end if;
  if p_status not in ('sent','accepted','lost','expired','cancelled') then raise exception 'Unknown status'; end if;
  if p_status = 'sent' and r.status <> 'approved' then raise exception 'Only an approved quote can be sent'; end if;
  if p_status in ('accepted','lost','expired') and r.status not in ('sent','approved') then raise exception 'The quote has not been approved yet'; end if;
  if p_status = 'cancelled' and r.status not in ('requested') and not public.hub_can_quotes_admin() then raise exception 'Only an approver can cancel an approved quote'; end if;
  if p_status = 'lost' and coalesce(trim(p_reason), '') = '' then raise exception 'Please give the reason it was lost'; end if;
  update public.zq_requests set status = p_status, outcome_reason = case when p_status in ('lost','expired','cancelled') then p_reason else outcome_reason end,
    sent_by = case when p_status = 'sent' then me else sent_by end, sent_at = case when p_status = 'sent' then now() else sent_at end,
    closed_at = case when p_status in ('accepted','lost','expired','cancelled') then now() else closed_at end where id = p_request;
  insert into public.zq_events(request_id, kind, detail, by_name) values (p_request, p_status, case when p_reason is null then null else jsonb_build_object('reason', p_reason) end, me);
end $$;
revoke all on function public.zq_set_status(uuid, text, text) from public, anon; grant execute on function public.zq_set_status(uuid, text, text) to authenticated;

-- Starting data: Velite Healthcare as on the sample quote, and the terms of that quote. Add Velite Pharmaceuticals under Quotes > Settings.
insert into public.zq_companies(name, address, gstin, sort) select 'Velite Healthcare', 'Grewal Nagar, First Floor, Derma Wing, Ludhiana, Punjab 141110, India', '03ACQPV5065L1ZY', 1
  where not exists (select 1 from public.zq_companies where name = 'Velite Healthcare');
insert into public.zq_terms(kind, grp, label, body, default_on, sort)
select * from (values
 ('term','printed','Printed packaging not included','The "Material Cost" mentioned above does not include the cost of Printed Packaging material, such as cartons, labels, tubes, etc.', true, 10),
 ('term','printed','Printed packaging included','The "Material Cost" mentioned above includes the cost of Printed Packaging material, such as cartons, labels, tubes, etc.', false, 11),
 ('term',null,'Packaging supplied or printed for the buyer','The packaging material is either to be supplied by the buyer or will be printed on behalf of the buyer. The invoice from the printer for the packaging material shall be cleared directly by the buyer.', false, 20),
 ('term',null,'Product development charge','One-time Product Development Charges amount to Rs. 3000/- plus GST per product.', false, 30),
 ('term',null,'Ex-factory rates','Quoted rates are ex-factory, and any additional charges, including taxes, transportation, and insurance, shall be borne by the buyer.', true, 40),
 ('term',null,'Rates may change','The quoted rates are subject to change as the price of raw materials is volatile. Any changes in the rates will be communicated to the buyer and will be applicable to future orders.', true, 50),
 ('term',null,'Payment terms','Payment terms require 60% advance payment along with the Purchase Order. The remaining 40% payment must be made before delivery, after the goods are ready for dispatch.', true, 60),
 ('term',null,'Validity','The validity of this quotation is 15 days from the date of issuance and is subject to revision after the expiration period.', true, 70),
 ('term',null,'Acceptance and availability','All orders are subject to acceptance by the seller and are subject to availability of the raw materials.', true, 80),
 ('term',null,'Buyer information','The buyer is responsible for providing accurate and complete information regarding the order, including billing details, product specifications, quantities, and delivery details.', true, 90),
 ('term',null,'Customisation','Any additional customization or modification requests may incur extra charges, which will be communicated to the buyer and must be approved in writing.', true, 100),
 ('term',null,'Right to modify or cancel','The seller reserves the right to modify or cancel the quotation, in whole or in part, due to unforeseen circumstances, including raw material shortages, or force majeure events.', true, 110),
 ('term',null,'Packaging disclaimer','Packaging Disclaimer: While Velite, takes utmost care in checking the quality of packaging materials used, occasional leakage or malfunction may occur due to inherent manufacturing defects in bottles, jars, or pumps. Velite shall not be held liable for such issues beyond its control.', true, 120),
 ('note','note','Printed packaging not included','Please note that the cost of Printed Packaging Material is not included in this quote and will be billed separately by the supplier.', true, 10),
 ('note','note','Not included, bottle as per image','Please note that the cost of Printed Packaging Material is not included in this quote and will be billed separately by the supplier. The cost in this quotation includes the Bottle packaging material according to the image provided. Any deviations from the specifications mentioned in the attached image may result in a change in pricing.', false, 11),
 ('note','note','Printed packaging included','Please note that the cost of Printed Packaging Material is included in this quote.', false, 12)
) v(kind, grp, label, body, default_on, sort) where not exists (select 1 from public.zq_terms);
