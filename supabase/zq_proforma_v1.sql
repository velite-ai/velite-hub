-- Proforma invoice for approved repeat quotes (rate unchanged -> straight away; rate revised -> only after the party accepted).
alter table public.zq_companies
  add column if not exists short_code text,
  add column if not exists dl_no text,
  add column if not exists bank_text text,
  add column if not exists upi text,
  add column if not exists state_code text default '03',
  add column if not exists pi_terms jsonb;

update public.zq_companies set short_code='VP', dl_no='1843-OSP 1854-B', state_code='03',
  phone=coalesce(phone,'+91-98150-42727'), email=coalesce(email,'velitepharmaceuticals@gmail.com'),
  address='Grewal Nagar, Hambran-141110, Dist. Ludhiana, Punjab',
  bank_text='HDFC Bank, Hambran. A/C No. 50200005412742, IFSC HDFC0002474'
 where name='Velite Pharmaceuticals';
update public.zq_companies set short_code='VH', dl_no='89-COS-PB', state_code='03',
  phone=coalesce(phone,'+91-97807-44143'), email=coalesce(email,'velitehealthcare@yahoo.co.in'),
  address='1st Floor, Grewal Nagar, Hambran-141110, Ludhiana, Punjab',
  bank_text='ICICI Bank, Hambran. Name: VELITE HEALTHCARE. A/C No. 393905000325, IFSC ICIC0003939', upi='9815042727@ICICI'
 where name='Velite Healthcare';

create table if not exists public.zq_pi_counter(company_id uuid not null, fy text not null, last_no int not null default 0, primary key(company_id, fy));
alter table public.zq_pi_counter enable row level security;

create table if not exists public.zq_proformas(
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.zq_requests(id),
  company_id uuid not null,
  pi_no text not null unique,
  pi_date date not null default (now() at time zone 'Asia/Kolkata')::date,
  status text not null default 'issued' check (status in ('issued','sent','cancelled')),
  doc jsonb not null,
  total numeric,
  created_by uuid, created_by_name text, created_at timestamptz not null default now(),
  sent_at timestamptz, sent_by_name text
);
create index if not exists zq_proformas_req_idx on public.zq_proformas(request_id);
alter table public.zq_proformas enable row level security;
drop policy if exists zq_proformas_read on public.zq_proformas;
create policy zq_proformas_read on public.zq_proformas for select using (public.hub_can_quotes());
revoke insert, update, delete on public.zq_proformas from anon, authenticated;
revoke all on public.zq_pi_counter from anon, authenticated;

create or replace function public.zq_make_proforma(p_request uuid, p_doc jsonb)
returns text language plpgsql security definer set search_path=public as $$
declare r record; fy text; yr int; n int; no text; code text; revised boolean; nm text; tot numeric;
begin
  if not public.hub_can_quotes() then raise exception 'Not allowed'; end if;
  select * into r from zq_requests where id=p_request for update;
  if not found then raise exception 'Quote not found'; end if;
  if r.kind<>'repeat' then raise exception 'A proforma invoice is made only for repeat quotes'; end if;
  if r.status not in ('approved','sent','accepted') then raise exception 'The quote must be approved first'; end if;
  select exists(select 1 from zq_events e where e.request_id=p_request and e.kind='repeat_approved'
     and ((jsonb_typeof(e.detail->'revised')='array' and jsonb_array_length(e.detail->'revised')>0)
       or (jsonb_typeof(e.detail->'revised')='object' and e.detail->'revised'<>'{}'::jsonb))) into revised;
  if revised and r.status<>'accepted' then raise exception 'The rate was revised: send the approved quote first; the proforma invoice is made after the party accepts'; end if;
  if r.company_id is null then raise exception 'The quote has no company'; end if;
  if jsonb_typeof(p_doc->'lines')<>'array' or jsonb_array_length(p_doc->'lines')=0 then raise exception 'No lines'; end if;
  if exists(select 1 from zq_proformas where request_id=p_request and status<>'cancelled') then raise exception 'A proforma invoice already exists for this quote'; end if;
  select coalesce(short_code,'PI') into code from zq_companies where id=r.company_id;
  yr := extract(year from (now() at time zone 'Asia/Kolkata'))::int; if extract(month from (now() at time zone 'Asia/Kolkata'))<4 then yr:=yr-1; end if;
  fy := yr||'-'||lpad(((yr+1)%100)::text,2,'0');
  insert into zq_pi_counter(company_id,fy,last_no) values(r.company_id,fy,1)
    on conflict(company_id,fy) do update set last_no=zq_pi_counter.last_no+1 returning last_no into n;
  no := code||'/PI/'||fy||'/'||lpad(n::text,4,'0');
  select coalesce(full_name,'') into nm from hub_profiles where id=auth.uid();
  tot := nullif(p_doc->>'grand_total','')::numeric;
  insert into zq_proformas(request_id,company_id,pi_no,doc,total,created_by,created_by_name)
    values(p_request,r.company_id,no,p_doc||jsonb_build_object('pi_no',no),tot,auth.uid(),nm);
  insert into zq_events(request_id,kind,detail,by_name) values(p_request,'proforma_made',jsonb_build_object('pi_no',no,'total',tot),nm);
  return no;
end $$;
revoke all on function public.zq_make_proforma(uuid,jsonb) from public, anon;
grant execute on function public.zq_make_proforma(uuid,jsonb) to authenticated;

create or replace function public.zq_cancel_proforma(p_id uuid, p_reason text)
returns void language plpgsql security definer set search_path=public as $$
declare nm text; q uuid;
begin
  if not public.hub_can_quotes_admin() then raise exception 'Approvers only'; end if;
  if coalesce(trim(p_reason),'')='' then raise exception 'Give a reason'; end if;
  select coalesce(full_name,'') into nm from hub_profiles where id=auth.uid();
  update zq_proformas set status='cancelled' where id=p_id returning request_id into q;
  if q is null then raise exception 'Not found'; end if;
  insert into zq_events(request_id,kind,detail,by_name) values(q,'proforma_cancelled',jsonb_build_object('reason',p_reason),nm);
end $$;
revoke all on function public.zq_cancel_proforma(uuid,text) from public, anon;
grant execute on function public.zq_cancel_proforma(uuid,text) to authenticated;
