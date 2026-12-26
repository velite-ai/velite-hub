-- Courier part A: when a party has no saved address, look for it in the Hub's own records (party details, third-party orders, quotation contacts, CRM / BOM copies).
-- Only for people with Courier access, only rows whose name shares a word with the asked name. Reads only; a person checks and saves.
create or replace function public.courier_find_address(p_name text) returns table(src text, name text, contact text, address text, city text, state text, pin text, phone text, fr_code text, tp_id uuid)
language plpgsql stable security definer set search_path to 'public' as $$
declare words text[];
begin
  if not public.hub_can_courier() then raise exception 'You do not have access to Courier.'; end if;
  select array_agg(w) into words from (select w from regexp_split_to_table(upper(coalesce(p_name, '')), '[^A-Z0-9]+') w
    where length(w) >= 3 and w not in ('PVT','LTD','LLP','PRIVATE','LIMITED','PHARMA','PHARMACY','PHARMACEUTICAL','PHARMACEUTICALS','HEALTHCARE','HEALTH','CARE','MEDICAL','MEDICALS','AGENCY','AGENCIES','STORE','STORES','DISTRIBUTORS','DISTRIBUTOR','ENTERPRISES','THE','AND','NEW','INDIA','MRS','SMT','GENERAL','LIFE','SCIENCES','CLINIC','SKIN')
    limit 6) x;
  if words is null then
    if length(regexp_replace(coalesce(p_name, ''), '[^A-Za-z0-9]', '', 'g')) < 3 then return; end if;
    words := array[]::text[];
  end if;
  return query with c(src, name, contact, address, city, state, pin, phone, fr_code, tp_id) as (
    select 'Party details', coalesce(f.name, t.name, p.legal_name), p.contact_name, coalesce(nullif(btrim(p.delivery_address), ''), p.billing_address), coalesce(f.city, t.location), coalesce(f.state, t.state),
        case when nullif(btrim(p.delivery_address), '') is not null then p.pin_delivery else p.pin_billing end, coalesce(f.phone, t.phone, p.whatsapp), p.fr_partner_code, p.tpo_party_id
      from party_profiles p left join fr_partners f on f.code = p.fr_partner_code left join tpo_parties t on t.id = p.tpo_party_id
    union all select 'Party details: ' || coalesce(x.label, 'address'), coalesce(f.name, t.name), null, x.address, coalesce(f.city, t.location), coalesce(f.state, t.state), null, coalesce(f.phone, t.phone), x.fr_partner_code, x.tpo_party_id
      from party_addresses x left join fr_partners f on f.code = x.fr_partner_code left join tpo_parties t on t.id = x.tpo_party_id
    union all select 'Third-party master', t.name, null, coalesce(nullif(btrim(t.delivery_address), ''), t.billing_address), t.location, t.state, null, t.phone, null, t.id from tpo_parties t where t.is_active
    union all select distinct 'Third-party order', o.company_name, null, coalesce(nullif(btrim(o.delivery_address), ''), o.billing_address), null, null, null, o.contact_no, null, o.party_id from tpo_orders o where o.deleted_at is null
    union all select 'Quotation contacts', coalesce(z.company_name, z.display_name), null, z.address, z.city, z.state, null, z.phone, null, case when z.match_status = 'confirmed' then z.party_id end from zq_contacts z
    union all select case when a.app like 'crm%' then 'CRM' else 'BOM' end, a.name, a.contact, a.address, a.city, a.state, null, a.phone, null, null from app_parties a)
  select c.src::text, c.name::text, c.contact::text, btrim(c.address)::text, c.city::text, c.state::text, c.pin::text, c.phone::text, c.fr_code::text, c.tp_id from c
    where nullif(btrim(c.address), '') is not null and c.name is not null
      and (regexp_replace(upper(c.name), '[^A-Z0-9]', '', 'g') = regexp_replace(upper(p_name), '[^A-Z0-9]', '', 'g') or regexp_split_to_array(upper(c.name), '[^A-Z0-9]+') && words)
    limit 60;
end $$;
revoke all on function public.courier_find_address(text) from public, anon; grant execute on function public.courier_find_address(text) to authenticated;
