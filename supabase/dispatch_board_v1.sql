-- Dispatch board (Beta): the daily count of boxes and bills going out, franchisee + third-party together.
-- One row = one invoice (one bill). Ready = not dispatched, not cancelled. plan_date = the "Today Dispatch" tick (kept until dispatched).
-- Access: same people as Third-Party Orders (owners and people ticked for it).

create table if not exists public.dispatch_entries (
  id uuid primary key default gen_random_uuid(),
  source text not null check (source in ('fr','tp')),            -- fr = franchisee, tp = third party
  party_name text not null,
  tpo_order_id uuid references public.tpo_orders(id) on delete set null,   -- optional link to the third-party order
  fr_order_id text,                                                         -- optional link to the console order (fr_orders.id)
  ref_no text,                                                              -- invoice / proforma number
  product text,
  cases integer not null check (cases > 0),
  amount numeric(14,2),                                                     -- invoice value
  received numeric(14,2),                                                   -- payment received against it
  pi_shared boolean not null default false,                                 -- proforma shared with the party
  instruction text,                                                         -- BY HAND / TCI EXPRESS / client will pick ...
  transporter text,
  lr_no text,
  plan_date date,                                                           -- ticked for dispatch on this day (carries forward until dispatched)
  planned_by_name text,
  dispatched_on date,
  dispatched_by_name text,
  cancelled_at timestamptz,
  cancel_reason text,
  note text,
  created_by uuid default auth.uid(),
  created_by_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists dispatch_entries_open_idx on public.dispatch_entries (plan_date) where dispatched_on is null and cancelled_at is null;
create index if not exists dispatch_entries_done_idx on public.dispatch_entries (dispatched_on);

create table if not exists public.dispatch_log (
  id bigserial primary key,
  entry_id uuid not null,
  action text not null,
  detail jsonb,
  by_name text,
  at timestamptz not null default now()
);

-- mirror of franchisee orders from the console (read-only feed; filled by the sync, never typed here)
create table if not exists public.fr_orders (
  id text primary key,                 -- console order id, e.g. VO-26-005004
  party_code text, party_name text, city text, state text,
  placed_on date, status text, channel text,
  total_pieces integer, net_payable numeric(14,2), payment_amount numeric(14,2),
  proforma_no text, invoice_no text, builty_no text, transporter text, cases integer, dispatched_at timestamptz,
  synced_at timestamptz not null default now()
);

alter table public.dispatch_entries enable row level security;
alter table public.dispatch_log enable row level security;
alter table public.fr_orders enable row level security;

drop policy if exists de_read on public.dispatch_entries; create policy de_read on public.dispatch_entries for select using (public.hub_can_tpo());
drop policy if exists de_ins on public.dispatch_entries;  create policy de_ins on public.dispatch_entries for insert with check (public.hub_can_tpo());
drop policy if exists de_upd on public.dispatch_entries;  create policy de_upd on public.dispatch_entries for update using (public.hub_can_tpo()) with check (public.hub_can_tpo());
-- no delete policy: an entry is cancelled with a reason, never erased
drop policy if exists dl_read on public.dispatch_log; create policy dl_read on public.dispatch_log for select using (public.hub_can_tpo());
drop policy if exists fro_read on public.fr_orders;  create policy fro_read on public.fr_orders for select using (public.hub_can_tpo());

create or replace function public.dispatch_entries_guard() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare me text := public.hub_my_name();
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
    insert into public.dispatch_log(entry_id, action, detail, by_name) values (new.id, case when new.dispatched_on is null then 'dispatch_undone' else 'dispatched' end, jsonb_build_object('on', new.dispatched_on, 'transporter', new.transporter, 'lr_no', new.lr_no), me);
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
drop trigger if exists dispatch_entries_guard on public.dispatch_entries;
create trigger dispatch_entries_guard before insert or update on public.dispatch_entries for each row execute function public.dispatch_entries_guard();
