-- Dispatch details v2 (Dec 2026): LR date, vehicle, e-way bill on every bill; a transporter pick-list; console dispatches flow into the board.
-- Additive only. Console remains the master for franchisee dispatch; the Hub board is the master for third-party bills.

alter table public.fr_orders
  add column if not exists builty_date date,
  add column if not exists vehicle_no text,
  add column if not exists eway_no text;

alter table public.dispatch_entries
  add column if not exists lr_date date,
  add column if not exists vehicle_no text,
  add column if not exists eway_no text,
  add column if not exists console_synced_at timestamptz;

-- One list of carriers. 'console' rows come from the names written on console orders; 'hub' rows are added from the board.
create table if not exists public.dispatch_transporters (
  id uuid primary key default gen_random_uuid(),
  name text not null check (btrim(name) <> ''),
  name_key text generated always as (lower(regexp_replace(btrim(name), '\s+', ' ', 'g'))) stored,
  source text not null default 'hub' check (source in ('console', 'hub')),
  orders integer not null default 0,
  last_used date,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index if not exists dispatch_transporters_key on public.dispatch_transporters (name_key);
alter table public.dispatch_transporters enable row level security;
drop policy if exists dtr_read on public.dispatch_transporters;   create policy dtr_read on public.dispatch_transporters for select using (public.hub_can_tpo());
drop policy if exists dtr_insert on public.dispatch_transporters; create policy dtr_insert on public.dispatch_transporters for insert with check (public.hub_can_tpo() and source = 'hub');
drop policy if exists dtr_update on public.dispatch_transporters; create policy dtr_update on public.dispatch_transporters for update using (public.hub_can_tpo()) with check (public.hub_can_tpo());

-- Names: a person's own name, or 'Console' when the change comes from the console sync (no signed-in user).
create or replace function public.dispatch_entries_guard() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare me text := case when auth.uid() is null then 'Console' else public.hub_my_name() end;
begin
  if tg_op = 'INSERT' then
    new.created_by_name := me; new.created_at := now(); new.updated_at := now();
    if new.plan_date is not null then new.planned_by_name := me; end if;
    insert into public.dispatch_log(entry_id, action, detail, by_name) values (new.id, 'added', jsonb_build_object('cases', new.cases, 'party', new.party_name, 'ref', new.ref_no), me);
    return new;
  end if;
  new.updated_at := now();
  if new.plan_date is distinct from old.plan_date then
    new.planned_by_name := case when new.plan_date is null then null else me end;
    insert into public.dispatch_log(entry_id, action, detail, by_name) values (new.id, case when new.plan_date is null then 'unplanned' else 'planned' end, jsonb_build_object('plan_date', new.plan_date), me);
  end if;
  if new.dispatched_on is distinct from old.dispatched_on then
    new.dispatched_by_name := case when new.dispatched_on is null then null else me end;
    insert into public.dispatch_log(entry_id, action, detail, by_name) values (new.id, case when new.dispatched_on is null then 'dispatch_undone' else 'dispatched' end, jsonb_build_object('on', new.dispatched_on, 'transporter', new.transporter, 'lr_no', new.lr_no, 'lr_date', new.lr_date, 'vehicle_no', new.vehicle_no, 'eway_no', new.eway_no), me);
  elsif old.dispatched_on is not null and (new.transporter, new.lr_no, new.lr_date, new.vehicle_no, new.eway_no) is distinct from (old.transporter, old.lr_no, old.lr_date, old.vehicle_no, old.eway_no) then
    insert into public.dispatch_log(entry_id, action, detail, by_name) values (new.id, 'details_changed',
      jsonb_build_object('from', jsonb_build_object('transporter', old.transporter, 'lr_no', old.lr_no, 'lr_date', old.lr_date, 'vehicle_no', old.vehicle_no, 'eway_no', old.eway_no),
                         'to', jsonb_build_object('transporter', new.transporter, 'lr_no', new.lr_no, 'lr_date', new.lr_date, 'vehicle_no', new.vehicle_no, 'eway_no', new.eway_no)), me);
  end if;
  if new.cancelled_at is distinct from old.cancelled_at then
    if new.cancelled_at is not null and coalesce(btrim(new.cancel_reason), '') = '' then raise exception 'Say why it is being cancelled'; end if;
    insert into public.dispatch_log(entry_id, action, detail, by_name) values (new.id, case when new.cancelled_at is null then 'restored' else 'cancelled' end, jsonb_build_object('reason', new.cancel_reason), me);
  end if;
  if new.cases is distinct from old.cases then
    insert into public.dispatch_log(entry_id, action, detail, by_name) values (new.id, 'cases_changed', jsonb_build_object('from', old.cases, 'to', new.cases), me);
  end if;
  return new;
end $$;

-- Called by the dispatch-sync edge function (service role) after it has copied the console's orders into fr_orders.
-- 1) a bill linked to a console order that has been dispatched there becomes dispatched here, with the console's transporter / LR / vehicle / e-way bill;
-- 2) a bill already dispatched keeps following the console's corrected details (only non-empty console values, so the Hub never loses what was typed here).
create or replace function public.dispatch_apply_console() returns jsonb language plpgsql security definer set search_path to 'public' as $$
declare n_new int; n_upd int;
begin
  update public.dispatch_entries e set
      dispatched_on = (f.dispatched_at at time zone 'Asia/Kolkata')::date,
      transporter = coalesce(nullif(btrim(f.transporter), ''), e.transporter),
      lr_no = coalesce(nullif(btrim(f.builty_no), ''), e.lr_no),
      lr_date = coalesce(f.builty_date, e.lr_date),
      vehicle_no = coalesce(nullif(btrim(f.vehicle_no), ''), e.vehicle_no),
      eway_no = coalesce(nullif(btrim(f.eway_no), ''), e.eway_no),
      cases = case when f.cases > 0 then f.cases else e.cases end,
      console_synced_at = now()
    from public.fr_orders f
   where e.fr_order_id = f.id and e.source = 'fr' and e.cancelled_at is null and e.dispatched_on is null and f.dispatched_at is not null;
  get diagnostics n_new = row_count;
  update public.dispatch_entries e set
      transporter = coalesce(nullif(btrim(f.transporter), ''), e.transporter),
      lr_no = coalesce(nullif(btrim(f.builty_no), ''), e.lr_no),
      lr_date = coalesce(f.builty_date, e.lr_date),
      vehicle_no = coalesce(nullif(btrim(f.vehicle_no), ''), e.vehicle_no),
      eway_no = coalesce(nullif(btrim(f.eway_no), ''), e.eway_no),
      console_synced_at = now()
    from public.fr_orders f
   where e.fr_order_id = f.id and e.source = 'fr' and e.cancelled_at is null and e.dispatched_on is not null and f.dispatched_at is not null
     and (e.transporter, e.lr_no, e.lr_date, e.vehicle_no, e.eway_no) is distinct from (
            coalesce(nullif(btrim(f.transporter), ''), e.transporter), coalesce(nullif(btrim(f.builty_no), ''), e.lr_no), coalesce(f.builty_date, e.lr_date),
            coalesce(nullif(btrim(f.vehicle_no), ''), e.vehicle_no), coalesce(nullif(btrim(f.eway_no), ''), e.eway_no));
  get diagnostics n_upd = row_count;
  return jsonb_build_object('dispatched', n_new, 'updated', n_upd);
end $$;
revoke all on function public.dispatch_apply_console() from public, anon, authenticated;
grant execute on function public.dispatch_apply_console() to service_role;
