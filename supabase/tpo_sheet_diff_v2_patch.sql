-- Applied after tpo_sheet_diff_v1.sql (run as separate statements in the Hub project). Read-only; nothing here writes to tpo_parties.
-- Helpers
create or replace function public.tpo_trim(t text) returns text language sql immutable as $$ select btrim(coalesce(t,''), E' \t\r\n ') $$;
create or replace function public.tpo_disp(t text) returns text language sql immutable as $$ select regexp_replace(btrim(coalesce(t,''), E' \t\r\n '), '[ \t]+', ' ', 'g') $$;
create or replace function public.tpo_cmp(t text) returns text language sql immutable as $$
  select case x when 'bangalore' then 'bengaluru' when 'new delhi' then 'delhi' when 'west delhi' then 'delhi' when 'baroda' then 'vadodara' when 'm.p' then 'madhya pradesh' when 'andhra pardesh' then 'andhra pradesh' when 'karnatka' then 'karnataka' when 'bhubneshwar' then 'bhubaneswar' when 'gurugram' then 'gurgaon' else x end
  from (select regexp_replace(rtrim(lower(regexp_replace(btrim(coalesce(t,''), E' \t\r\n '), '\s+', ' ', 'g')), '.'), '\s+$', '') x) s $$;
-- tpo_sheet_diff_raw() was then redefined with these changes to v1:
--   btrim( -> tpo_trim(  (tabs / line breaks in the sheet)
--   customer-care e-mail: take the e-mail address out of cells such as "x@y.com (already printed)"
--   comparison uses tpo_cmp() (Bangalore = Bengaluru, New Delhi = Delhi, trailing full stops, ...); shown values use tpo_disp()
--   names in tpo_party_review_match are used even before they are confirmed (the proposal counts, kind 'proposed'), confirmed answers win
-- Wrapper for approvers (used by the screen)
create or replace function public.tpo_sheet_diff()
returns table (party_id uuid, party_name text, field text, kind text, hub_value text, sheet_value text, others text, source text, sheet_name text)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.hub_can_quotes_admin() then raise exception 'Approvers only'; end if;
  return query select * from public.tpo_sheet_diff_raw();
end $$;
grant execute on function public.tpo_sheet_diff() to authenticated;
create or replace function public.tpo_sheet_loaded_at() returns timestamptz language sql stable security definer set search_path = public as $$
  select case when public.hub_can_quotes_admin() then (select max(loaded_at) from public.tpo_sheet_stage) end $$;
grant execute on function public.tpo_sheet_loaded_at() to authenticated;
