-- Temporary: Ambika may use the Party master Apply tab. To withdraw: remove her id from tpo_party_apply_ok().
create or replace function public.tpo_party_apply_ok() returns boolean language sql stable security definer set search_path to 'public' as $$
  select public.hub_is_owner() or auth.uid() = 'a960a4bb-7c91-486b-9ebb-b055b800a473'::uuid $$;
-- tpo_party_apply_plan / tpo_party_apply / tpo_party_apply_undo and policy tpar_read now check tpo_party_apply_ok() instead of hub_is_owner().
