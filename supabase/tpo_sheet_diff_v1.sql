-- Differences between the Third-Party master sheet (copied into tpo_sheet_stage) and tpo_parties.
-- Read-only: nothing here writes to tpo_parties. Needs the confirmed match list (tpo_party_review_match).
create or replace function public.tpo_norm(t text) returns text language sql immutable as $$
  select regexp_replace(regexp_replace(lower(coalesce(t,'')), '\m(pvt|private|ltd|limited|llp|the|and|co|inc|opc)\M', ' ', 'g'), '[^a-z0-9]', '', 'g')
$$;

create or replace function public.tpo_sheet_diff_raw()
returns table (party_id uuid, party_name text, field text, kind text, hub_value text, sheet_value text, others text, source text, sheet_name text)
language sql stable security definer set search_path = public as $$
with
junk(v) as (values ('na'),('n/a'),('-'),('nil'),('none'),('.')),
names as (
  select distinct btrim(cells->>0) n from tpo_sheet_stage where tab='cust' and row_no>0
  union select distinct btrim(cells->>3) from tpo_sheet_stage where tab='prod' and row_no>0
  union select distinct btrim(cells->>0) from tpo_sheet_stage where tab='care' and row_no>0
  union select distinct btrim(cells->>1) from tpo_sheet_stage where tab='onb' and row_no>0
),
hubkeys as (
  select p.id, k from tpo_parties p, lateral (
    select tpo_norm(x) k from unnest(regexp_split_to_array(p.name, E'[/\\n]')) x union select tpo_norm(p.name)) kk where k <> ''
),
keep as (select party_id from tpo_party_review_dupes where proposed_keep),
cands as (
  select n.n, hk.id from names n join hubkeys hk on hk.k in (
    select tpo_norm(x) from unnest(regexp_split_to_array(n.n, E'[/\\n]')) x union select tpo_norm(n.n))
  where n.n <> ''
  group by n.n, hk.id
),
exact as (
  select n, case when count(*)=1 then (array_agg(id))[1]
                 when count(*) filter (where id in (select party_id from keep))=1 then (array_agg(id) filter (where id in (select party_id from keep)))[1] end id
  from cands group by n
),
map as (
  select n.n, coalesce(
    case when r.decision is not null then (case when r.decision='same' then r.decision_party_id end) end,
    case when r.sheet_name is null then e.id end) party_id,
    case when r.decision is not null then 'confirmed' when e.id is not null then 'exact' when exists(select 1 from cands c where c.n=n.n) then 'ambiguous' else 'none' end how
  from names n left join tpo_party_review_match r on btrim(r.sheet_name)=n.n left join exact e on e.n=n.n
),
ok(v) as (select 1),
raw as (
  -- customer master
  select 'cust' src, 2 prio, m.party_id, btrim(c.cells->>0) sn, 'email' f, lower(x[1]) v, false bad
    from tpo_sheet_stage c join map m on m.n=btrim(c.cells->>0), lateral regexp_matches(coalesce(c.cells->>4,''), '([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})', 'g') x
    where c.tab='cust' and c.row_no>0 and m.party_id is not null
  union all
  select 'cust',2,m.party_id,btrim(c.cells->>0),'email',btrim(c.cells->>4),true from tpo_sheet_stage c join map m on m.n=btrim(c.cells->>0)
    where c.tab='cust' and c.row_no>0 and m.party_id is not null and btrim(coalesce(c.cells->>4,''))<>'' and c.cells->>4 !~ '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}'
  union all
  select 'cust',2,m.party_id,btrim(c.cells->>0),'phone', case when length(d)>=10 then right(d,10) else btrim(x) end, length(d)<10
    from tpo_sheet_stage c join map m on m.n=btrim(c.cells->>0), lateral unnest(regexp_split_to_array(coalesce(c.cells->>3,''), E'[/,;\\n]+')) x, lateral (select regexp_replace(x,'\D','','g') d) dd
    where c.tab='cust' and c.row_no>0 and m.party_id is not null and btrim(x)<>''
  union all
  select 'cust',2,m.party_id,btrim(c.cells->>0),'location', btrim(split_part(c.cells->>1, ',', 1)), false from tpo_sheet_stage c join map m on m.n=btrim(c.cells->>0)
    where c.tab='cust' and c.row_no>0 and m.party_id is not null and btrim(split_part(coalesce(c.cells->>1,''), ',', 1))<>''
  union all
  select 'cust',2,m.party_id,btrim(c.cells->>0),'state', btrim((regexp_split_to_array(c.cells->>1, ','))[array_length(regexp_split_to_array(c.cells->>1, ','),1)]), false from tpo_sheet_stage c join map m on m.n=btrim(c.cells->>0)
    where c.tab='cust' and c.row_no>0 and m.party_id is not null and position(',' in coalesce(c.cells->>1,''))>0
  union all
  select 'cust',2,m.party_id,btrim(c.cells->>0),'contact_person', btrim(c.cells->>2), false from tpo_sheet_stage c join map m on m.n=btrim(c.cells->>0)
    where c.tab='cust' and c.row_no>0 and m.party_id is not null and btrim(coalesce(c.cells->>2,''))<>''
  union all
  -- customer care
  select 'care',3,m.party_id,btrim(c.cells->>0),'customer_care_email', lower(btrim(c.cells->>1)), btrim(c.cells->>1) !~ '@' from tpo_sheet_stage c join map m on m.n=btrim(c.cells->>0)
    where c.tab='care' and c.row_no>0 and m.party_id is not null and btrim(coalesce(c.cells->>1,''))<>''
  union all
  select 'care',3,m.party_id,btrim(c.cells->>0),'customer_care_no', case when length(regexp_replace(c.cells->>2,'\D','','g'))>=10 then right(regexp_replace(c.cells->>2,'\D','','g'),10) else btrim(c.cells->>2) end, length(regexp_replace(c.cells->>2,'\D','','g'))<10
    from tpo_sheet_stage c join map m on m.n=btrim(c.cells->>0)
    where c.tab='care' and c.row_no>0 and m.party_id is not null and btrim(coalesce(c.cells->>2,''))<>''
  union all
  -- onboarding form (most detailed: priority 1)
  select 'onb',1,m.party_id,btrim(c.cells->>1),f.f, f.v, f.bad from tpo_sheet_stage c join map m on m.n=btrim(c.cells->>1), lateral (values
    ('gst_no', upper(regexp_replace(coalesce(c.cells->>9,''),'\s','','g')), upper(regexp_replace(coalesce(c.cells->>9,''),'\s','','g')) !~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$'),
    ('email', lower(btrim(c.cells->>6)), btrim(c.cells->>6) !~ '^[^@\s]+@[^@\s]+\.[A-Za-z]{2,}$'),
    ('phone', right(regexp_replace(coalesce(c.cells->>7,''),'\D','','g'),10), length(regexp_replace(coalesce(c.cells->>7,''),'\D','','g'))<10),
    ('billing_address', btrim(c.cells->>13), false),
    ('delivery_address', btrim(c.cells->>16), false),
    ('dispatch_through', btrim(c.cells->>17), false),
    ('delivery_type', btrim(c.cells->>18), false),
    ('dl_number', btrim(c.cells->>11), false),
    ('contact_person', btrim(c.cells->>5), false)) f(f,v,bad)
    where c.tab='onb' and c.row_no>0 and m.party_id is not null and btrim(coalesce(f.v,''))<>'' and lower(btrim(f.v)) not in (select v from junk)
),
clean as (select * from raw where v is not null and btrim(v)<>'' and lower(btrim(v)) not in (select v from junk)),
hubv as (
  select p.id party_id, p.name party_name, f.f, f.v hv from tpo_parties p, lateral (values
    ('email',p.email),('phone',p.phone),('location',p.location),('state',p.state),('gst_no',p.gst_no),
    ('billing_address',p.billing_address),('delivery_address',p.delivery_address),('dispatch_through',p.dispatch_through),('delivery_type',p.delivery_type),
    ('customer_care_email',p.customer_care_email),('customer_care_no',p.customer_care_no),
    ('dl_number',p.extra->>'dl_number'),('contact_person',coalesce(p.extra->>'contact_person',p.extra->>'owner_name',p.extra->>'manager_name'))) f(f,v)
),
nrm as (
  select c.*, case when f in ('phone','customer_care_no') then right(regexp_replace(v,'\D','','g'),10)
                   when f='gst_no' then upper(regexp_replace(v,'\s','','g'))
                   else lower(regexp_replace(btrim(v),'\s+',' ','g')) end nv
  from clean c where not bad
),
agg as (
  select party_id, f, (array_agg(v order by prio, v))[1] first_v, (array_agg(nv order by prio, nv))[1] first_nv,
         array_agg(distinct nv) nvs, string_agg(distinct v, ' | ') filter (where true) allv,
         (array_agg(src order by prio))[1] source, (array_agg(sn order by prio))[1] sheet_name
  from nrm group by party_id, f
),
fields as (
  select a.party_id, h.party_name, a.f field,
    case when coalesce(btrim(h.hv),'')='' then 'fill'
         when (case when a.f in ('phone','customer_care_no') then right(regexp_replace(h.hv,'\D','','g'),10) when a.f='gst_no' then upper(regexp_replace(h.hv,'\s','','g')) else lower(regexp_replace(btrim(h.hv),'\s+',' ','g')) end) = any(a.nvs)
           or (a.f in ('email','customer_care_email') and exists (select 1 from unnest(a.nvs) z where position(z in lower(h.hv))>0)) then 'same'
         else 'conflict' end kind,
    h.hv hub_value, a.first_v sheet_value, case when array_length(a.nvs,1)>1 then a.allv end others, a.source, a.sheet_name
  from agg a join hubv h on h.party_id=a.party_id and h.f=a.f
),
bads as (
  select distinct party_id, (select name from tpo_parties where id=party_id) party_name, f field, 'bad' kind, null::text hub_value, v sheet_value, null::text others, src source, sn sheet_name from clean where bad
),
st as (
  select m.party_id, btrim(c.cells->>0) sn, upper(btrim(c.cells->>5)) s from tpo_sheet_stage c join map m on m.n=btrim(c.cells->>0) where c.tab='cust' and c.row_no>0 and m.party_id is not null and btrim(coalesce(c.cells->>5,''))<>''
),
stat as (
  select s.party_id, p.name party_name, 'status' field,
    case when bool_or(s.s='INACTIVE') and not bool_or(s.s in ('ACTIVE','EXPORT')) then (case when p.is_active then 'deactivate' else 'same' end)
         when p.is_active then 'same' else 'conflict' end kind,
    case when p.is_active then 'ACTIVE' else 'INACTIVE' end hub_value,
    case when bool_or(s.s='INACTIVE') and not bool_or(s.s in ('ACTIVE','EXPORT')) then 'INACTIVE' else 'ACTIVE' end sheet_value,
    null::text others, 'cust' source, (array_agg(s.sn))[1] sheet_name
  from st s join tpo_parties p on p.id=s.party_id group by s.party_id, p.name, p.is_active
  union all
  select s.party_id, p.name, 'export', 'export', null, 'EXPORT', null, 'cust', (array_agg(s.sn))[1] from st s join tpo_parties p on p.id=s.party_id where s.s='EXPORT' group by s.party_id, p.name
),
unm as (
  select null::uuid, null::text, 'party', case when m.how='none' then 'unmatched' else m.how end, null::text, m.n, null::text, null::text, m.n
  from map m where m.party_id is null and not exists (select 1 from tpo_party_review_match r where btrim(r.sheet_name)=m.n and r.decision in ('new','ignore'))
  union all
  select null, null, 'party', 'new', null, r.sheet_name, r.reason, null, r.sheet_name from tpo_party_review_match r where r.decision='new'
)
select * from fields union all select * from bads union all select * from stat union all select * from unm
$$;
revoke all on function public.tpo_sheet_diff_raw() from public, anon, authenticated;
