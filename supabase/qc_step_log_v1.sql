-- QC Release: who did each step and exactly when (Indian time is shown by the app; stored as UTC).
-- Steps stamped here: sampling, QC result, microbiology, final release. (Production comes from Batch Detail.)
-- Entries made before this change have no log rows: the app shows their dates only.
create table if not exists public.hub_qc_step_log (
  id uuid primary key default gen_random_uuid(),
  qc_id uuid not null references public.hub_qc_releases(id) on delete cascade,
  step text not null check (step in ('sampling','qc','micro','final')),
  kind text not null check (kind in ('set','changed','cleared')),
  at timestamptz not null default now(),
  by_id uuid,
  by_name text,
  detail text
);
create index if not exists hub_qc_step_log_qc on public.hub_qc_step_log(qc_id, at);
alter table public.hub_qc_step_log enable row level security;
drop policy if exists hub_qc_step_log_read on public.hub_qc_step_log;
create policy hub_qc_step_log_read on public.hub_qc_step_log for select to authenticated using (public.hub_can_qc());
-- no insert / update / delete policies: only the trigger below writes, and nobody can edit the log

create or replace function public.hub_qc_step_log_fn() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare me text; uid uuid := auth.uid();
begin
  if uid is null or new.legacy_ref is not null then return null; end if;   -- imports, sync and the SQL editor are not logged
  me := coalesce(public.hub_my_name(), 'Unknown');
  -- sampling
  perform public.hub_qc_step_note(new.id, 'sampling', case when tg_op='INSERT' then null::text else coalesce(old.sampling_date::text,'') end, coalesce(new.sampling_date::text,''), new.sampling_date::text, uid, me, tg_op);
  -- QC result (date or remark)
  perform public.hub_qc_step_note(new.id, 'qc', case when tg_op='INSERT' then null::text else coalesce(old.qc_release_date::text,'')||'|'||coalesce(old.qc_remarks,'') end, coalesce(new.qc_release_date::text,'')||'|'||coalesce(new.qc_remarks,''), concat_ws(' · ', new.qc_release_date::text, new.qc_remarks), uid, me, tg_op);
  -- microbiology
  perform public.hub_qc_step_note(new.id, 'micro', case when tg_op='INSERT' then null::text else coalesce(old.micro_release_date::text,'')||'|'||coalesce(old.micro_remarks,'') end, coalesce(new.micro_release_date::text,'')||'|'||coalesce(new.micro_remarks,''), concat_ws(' · ', new.micro_release_date::text, new.micro_remarks), uid, me, tg_op);
  -- final release
  perform public.hub_qc_step_note(new.id, 'final', case when tg_op='INSERT' then null::text else coalesce(old.final_release_date::text,'') end, coalesce(new.final_release_date::text,''), new.final_release_date::text, uid, me, tg_op);
  return null;
end $$;

-- one step: compares before / after ('' or '|' means empty) and writes set / changed / cleared
create or replace function public.hub_qc_step_note(p_qc uuid, p_step text, p_old text, p_new text, p_detail text, p_uid uuid, p_name text, p_op text) returns void language plpgsql security definer set search_path to 'public' as $$
declare was_empty boolean; is_empty boolean;
begin
  is_empty := p_new in ('', '|'); was_empty := coalesce(p_old, '') in ('', '|');
  if p_old is not null and p_old = p_new then return; end if;
  if is_empty and was_empty then return; end if;
  insert into public.hub_qc_step_log(qc_id, step, kind, by_id, by_name, detail)
  values (p_qc, p_step, case when is_empty then 'cleared' when was_empty then 'set' else 'changed' end, p_uid, p_name, p_detail);
end $$;
revoke all on function public.hub_qc_step_note(uuid,text,text,text,text,uuid,text,text) from public, anon, authenticated;

drop trigger if exists hub_qc_step_log_trg on public.hub_qc_releases;
create trigger hub_qc_step_log_trg after insert or update on public.hub_qc_releases for each row execute function public.hub_qc_step_log_fn();

do $$ begin
  if exists (select 1 from pg_publication where pubname='supabase_realtime') and not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and tablename='hub_qc_step_log') then
    alter publication supabase_realtime add table public.hub_qc_step_log;
  end if;
end $$;
