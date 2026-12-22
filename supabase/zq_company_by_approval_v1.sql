-- The company on a quote / proforma follows the product's approval number: VP... = Velite Pharmaceuticals, RVH-... = Velite Healthcare.
create or replace function public.zq_company_for(p_request uuid) returns uuid language sql stable security definer set search_path to 'public' as $$
  with codes as (
    select distinct case when l.approval_no ~* '^\s*VP\s*-?\s*\d' then 'VP' when l.approval_no ~* '^\s*R?VH\s*-?\s*\d' then 'VH' end as code
      from public.zq_request_lines l where l.request_id = p_request)
  select c.id from public.zq_companies c where c.is_active and (select count(code) from codes) = 1 and c.short_code = (select max(code) from codes) limit 1 $$;
revoke all on function public.zq_company_for(uuid) from public, anon, authenticated;

-- put the right company on a quote made earlier with the wrong one (not while a proforma invoice of the wrong company is still active)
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
  update public.zq_requests set company_id = want where id = p_request;
  insert into public.zq_events(request_id, kind, detail, by_name) values (p_request, 'company_set', jsonb_build_object('company', new_name, 'was', old_name), public.hub_my_name());
  return new_name;
end $$;
revoke all on function public.zq_fix_company(uuid) from public, anon;
grant execute on function public.zq_fix_company(uuid) to authenticated;

-- last safety net: no proforma invoice can be saved for the wrong company, or for products of both companies together
create or replace function public.zq_proforma_company_check() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare want uuid; cn text;
begin
  if exists (select 1 from public.zq_request_lines where request_id = new.request_id and approval_no ~* '^\s*VP\s*-?\s*\d')
     and exists (select 1 from public.zq_request_lines where request_id = new.request_id and approval_no ~* '^\s*R?VH\s*-?\s*\d') then
    raise exception 'This quote has products of both Velite Pharmaceuticals (VP) and Velite Healthcare (RVH). Make a separate quote and proforma for each company.'; end if;
  want := public.zq_company_for(new.request_id);
  if want is not null and new.company_id is distinct from want then
    select name into cn from public.zq_companies where id = want;
    raise exception 'The approval number belongs to %. Correct the company on the quote first.', cn; end if;
  return new;
end $$;
revoke all on function public.zq_proforma_company_check() from public, anon, authenticated;
drop trigger if exists zq_proforma_company_check on public.zq_proformas;
create trigger zq_proforma_company_check before insert on public.zq_proformas for each row execute function public.zq_proforma_company_check();
