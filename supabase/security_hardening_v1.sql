-- Security hardening v1 (Dec 2026)
-- 1) Five SECURITY DEFINER views were readable without signing in.
-- 2) SECURITY DEFINER functions were executable by anyone (anon) — admin RPCs included.
-- Signed-in behaviour is unchanged. Trigger functions keep working (EXECUTE is not checked when a trigger fires).

revoke select on public.project_latest, public.qc_batch_overview, public.open_product_issues,
                 public.hub_chk_status, public.hub_cmp_applicable from anon, public;

do $$
declare r record;
begin
  for r in
    select p.oid, p.proname, pg_get_function_identity_arguments(p.oid) args, p.prorettype = 'trigger'::regtype as is_trigger
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prosecdef
  loop
    -- anon keeps only the three token/secret-checked entry points used before sign-in
    if r.proname in ('hub_careers_task','hub_file_upload','hub_ipr_upload') then
      continue;
    end if;
    execute format('revoke execute on function public.%I(%s) from public, anon', r.proname, r.args);
    if r.is_trigger then
      execute format('revoke execute on function public.%I(%s) from authenticated', r.proname, r.args);
    else
      execute format('grant execute on function public.%I(%s) to authenticated', r.proname, r.args);
    end if;
  end loop;
end $$;

-- New functions are no longer public by default.
alter default privileges in schema public revoke execute on functions from public, anon;
