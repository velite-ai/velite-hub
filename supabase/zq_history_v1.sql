-- Quotes (Phase 1): history imported from Zoho Invoice exports (quotes, customers, items). Read-only history; new quotes come in a later phase.
create table if not exists public.zq_contacts (
  zoho_id text primary key, display_name text not null, company_name text, email text, phone text, gstin text, gst_treatment text,
  address text, city text, state text, country text, place_of_supply text,
  party_id uuid references public.tpo_parties(id) on delete set null,
  match_status text not null default 'unchecked' check (match_status in ('unchecked','matched','maybe','none','confirmed','rejected')),
  match_how text, match_note text, created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table if not exists public.zq_items (
  zoho_id text primary key, name text not null, sku text, hsn text, description text, rate numeric, unit text, pack_size text, packing_extra text,
  tax_intra numeric, tax_inter numeric, active boolean not null default true, updated_at timestamptz not null default now()
);
create table if not exists public.zq_quotes (
  quote_number text primary key, zoho_id text, quote_date date, expiry_date date, status text not null default 'draft' check (status in ('draft','sent')),
  customer_name text, zoho_customer_id text references public.zq_contacts(zoho_id) on delete set null, party_id uuid references public.tpo_parties(id) on delete set null,
  place_of_supply text, gst_treatment text, subtotal numeric, total numeric, terms text, notes text,
  outcome text not null default 'unknown' check (outcome in ('unknown','open','accepted','lost','expired','never_sent')),
  outcome_estimated boolean not null default false, outcome_note text,
  source text not null default 'zoho_import', created_at timestamptz not null default now()
);
create table if not exists public.zq_quote_lines (
  id bigserial primary key, quote_number text not null references public.zq_quotes(quote_number) on delete cascade, line_no int not null,
  item_name text, description text, hsn text, qty numeric, unit text, price numeric, tax_name text, tax_pct numeric, line_total numeric, pack_size text,
  unique (quote_number, line_no)
);
create index if not exists zq_quotes_party_idx on public.zq_quotes(party_id);
create index if not exists zq_quotes_cust_idx on public.zq_quotes(zoho_customer_id);
create index if not exists zq_quotes_date_idx on public.zq_quotes(quote_date desc);
create index if not exists zq_contacts_party_idx on public.zq_contacts(party_id);
do $$ declare t text; begin
  foreach t in array array['zq_contacts','zq_items','zq_quotes','zq_quote_lines'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t||'_read', t);
    execute format('create policy %I on public.%I for select using (public.hub_can_tpo())', t||'_read', t);
  end loop; end $$;

-- Owner-only loader: the screen sends the parsed rows in small batches. Re-running updates rows instead of duplicating them.
create or replace function public.zq_import(p_kind text, p_rows jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare n int := 0; r jsonb;
begin
  if not public.hub_is_owner() then raise exception 'Only the owner can load quote history'; end if;
  if p_kind = 'contacts' then
    insert into zq_contacts(zoho_id,display_name,company_name,email,phone,gstin,gst_treatment,address,city,state,country,place_of_supply)
    select x->>'zoho_id', x->>'display_name', nullif(x->>'company_name',''), nullif(x->>'email',''), nullif(x->>'phone',''), nullif(x->>'gstin',''), nullif(x->>'gst_treatment',''),
           nullif(x->>'address',''), nullif(x->>'city',''), nullif(x->>'state',''), nullif(x->>'country',''), nullif(x->>'place_of_supply','')
    from jsonb_array_elements(p_rows) x
    on conflict (zoho_id) do update set display_name=excluded.display_name, company_name=excluded.company_name, email=excluded.email, phone=excluded.phone, gstin=excluded.gstin,
      gst_treatment=excluded.gst_treatment, address=excluded.address, city=excluded.city, state=excluded.state, country=excluded.country, place_of_supply=excluded.place_of_supply, updated_at=now();
  elsif p_kind = 'items' then
    insert into zq_items(zoho_id,name,sku,hsn,description,rate,unit,pack_size,packing_extra,tax_intra,tax_inter,active)
    select x->>'zoho_id', x->>'name', nullif(x->>'sku',''), nullif(x->>'hsn',''), nullif(x->>'description',''), nullif(x->>'rate','')::numeric, nullif(x->>'unit',''), nullif(x->>'pack_size',''),
           nullif(x->>'packing_extra',''), nullif(x->>'tax_intra','')::numeric, nullif(x->>'tax_inter','')::numeric, coalesce((x->>'active')::boolean,true)
    from jsonb_array_elements(p_rows) x
    on conflict (zoho_id) do update set name=excluded.name, sku=excluded.sku, hsn=excluded.hsn, description=excluded.description, rate=excluded.rate, unit=excluded.unit,
      pack_size=excluded.pack_size, packing_extra=excluded.packing_extra, tax_intra=excluded.tax_intra, tax_inter=excluded.tax_inter, active=excluded.active, updated_at=now();
  elsif p_kind = 'quotes' then
    for r in select * from jsonb_array_elements(p_rows) loop
      insert into zq_quotes(quote_number,zoho_id,quote_date,expiry_date,status,customer_name,zoho_customer_id,place_of_supply,gst_treatment,subtotal,total,terms,notes,outcome)
      values (r->>'quote_number', r->>'zoho_id', nullif(r->>'quote_date','')::date, nullif(r->>'expiry_date','')::date, coalesce(nullif(r->>'status',''),'draft'), r->>'customer_name',
              (select zoho_id from zq_contacts where zoho_id = r->>'zoho_customer_id'), nullif(r->>'place_of_supply',''), nullif(r->>'gst_treatment',''),
              nullif(r->>'subtotal','')::numeric, nullif(r->>'total','')::numeric, nullif(r->>'terms',''), nullif(r->>'notes',''),
              case when r->>'status'='draft' then 'never_sent' else 'unknown' end)
      on conflict (quote_number) do update set zoho_id=excluded.zoho_id, quote_date=excluded.quote_date, expiry_date=excluded.expiry_date, status=excluded.status,
        customer_name=excluded.customer_name, zoho_customer_id=excluded.zoho_customer_id, place_of_supply=excluded.place_of_supply, gst_treatment=excluded.gst_treatment,
        subtotal=excluded.subtotal, total=excluded.total, terms=excluded.terms, notes=excluded.notes;
      delete from zq_quote_lines where quote_number = r->>'quote_number';
      insert into zq_quote_lines(quote_number,line_no,item_name,description,hsn,qty,unit,price,tax_name,tax_pct,line_total,pack_size)
      select r->>'quote_number', (l.ord)::int, l.x->>'item_name', nullif(l.x->>'description',''), nullif(l.x->>'hsn',''), nullif(l.x->>'qty','')::numeric, nullif(l.x->>'unit',''),
             nullif(l.x->>'price','')::numeric, nullif(l.x->>'tax_name',''), nullif(l.x->>'tax_pct','')::numeric, nullif(l.x->>'line_total','')::numeric, nullif(l.x->>'pack_size','')
      from jsonb_array_elements(r->'lines') with ordinality as l(x, ord);
    end loop;
  else raise exception 'Unknown kind %', p_kind;
  end if;
  get diagnostics n = row_count;
  return jsonb_array_length(p_rows);
end $$;
revoke all on function public.zq_import(text, jsonb) from public, anon;
grant execute on function public.zq_import(text, jsonb) to authenticated;

-- Owner-only matcher: links each Zoho customer to a Third-Party party. Never changes the party itself.
-- matched = same GSTIN or same email or same name (case, spacing ignored); maybe = same last-10-digit phone, or name contained in the other.
create or replace function public.zq_match_contacts() returns jsonb
language plpgsql security definer set search_path = public as $$
declare res jsonb;
begin
  if not public.hub_is_owner() then raise exception 'Only the owner can match customers'; end if;
  update zq_contacts set party_id=null, match_status='unchecked', match_how=null, match_note=null where match_status in ('unchecked','matched','maybe','none');
  with p as (select id, name, lower(regexp_replace(coalesce(name_norm,name),'[^a-z0-9]','','gi')) nn, nullif(upper(gst_no),'') g, lower(nullif(email,'')) e,
                    right(regexp_replace(coalesce(phone,''),'\D','','g'),10) ph from tpo_parties),
       c as (select zoho_id, lower(regexp_replace(display_name,'[^a-z0-9]','','gi')) nn, lower(regexp_replace(coalesce(company_name,''),'[^a-z0-9]','','gi')) cn,
                    nullif(upper(gstin),'') g, lower(nullif(email,'')) e, right(regexp_replace(coalesce(phone,''),'\D','','g'),10) ph from zq_contacts where match_status in ('unchecked','none')),
       hits as (
         select c.zoho_id, p.id pid, p.name, 'gstin' how, 1 pri from c join p on c.g is not null and c.g=p.g
         union all select c.zoho_id, p.id, p.name, 'name', 2 from c join p on c.nn<>'' and (c.nn=p.nn or (c.cn<>'' and c.cn=p.nn))
         union all select c.zoho_id, p.id, p.name, 'email', 3 from c join p on c.e is not null and c.e=p.e
         union all select c.zoho_id, p.id, p.name, 'phone', 4 from c join p on length(c.ph)=10 and c.ph=p.ph
         union all select c.zoho_id, p.id, p.name, 'name-part', 5 from c join p on length(c.nn)>=6 and length(p.nn)>=6 and c.nn<>p.nn and (c.nn like '%'||p.nn||'%' or p.nn like '%'||c.nn||'%')),
       best as (select distinct on (zoho_id) zoho_id, pid, name, how, pri, (select count(distinct pid) from hits h2 where h2.zoho_id=hits.zoho_id and h2.pri<=hits.pri) cnt from hits order by zoho_id, pri, pid)
  update zq_contacts z set party_id = case when b.cnt=1 and b.pri<=3 then b.pid else null end,
         match_status = case when b.cnt=1 and b.pri<=3 then 'matched' else 'maybe' end, match_how=b.how,
         match_note = case when b.cnt=1 and b.pri<=3 then null else 'Possible: '||b.name||' ('||b.how||')'||case when b.cnt>1 then ', and '||(b.cnt-1)||' other(s)' else '' end end
  from best b where z.zoho_id=b.zoho_id;
  update zq_contacts set match_status='none' where match_status='unchecked';
  update zq_quotes q set party_id = c.party_id from zq_contacts c where q.zoho_customer_id=c.zoho_id and c.match_status in ('matched','confirmed');
  select jsonb_build_object('matched',(select count(*) from zq_contacts where match_status in ('matched','confirmed')),'maybe',(select count(*) from zq_contacts where match_status='maybe'),
         'none',(select count(*) from zq_contacts where match_status='none')) into res;
  return res;
end $$;
revoke all on function public.zq_match_contacts() from public, anon;
grant execute on function public.zq_match_contacts() to authenticated;

-- Owner confirms or rejects one customer-to-party link (party null = "none of these").
create or replace function public.zq_set_match(p_zoho_id text, p_party_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.hub_is_owner() then raise exception 'Only the owner can confirm matches'; end if;
  update zq_contacts set party_id=p_party_id, match_status = case when p_party_id is null then 'rejected' else 'confirmed' end, match_note=null, updated_at=now() where zoho_id=p_zoho_id;
  update zq_quotes set party_id=p_party_id where zoho_customer_id=p_zoho_id;
end $$;
revoke all on function public.zq_set_match(text, uuid) from public, anon;
grant execute on function public.zq_set_match(text, uuid) to authenticated;
