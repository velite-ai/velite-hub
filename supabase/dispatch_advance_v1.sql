-- Dispatch: advance payments from parties (third-party and franchisee), adjusted later against an order's payment.
-- One ledger: 'advance' adds to the party's balance, 'adjust' takes from it. Nothing is deleted; a wrong line is cancelled with a reason.
create table if not exists public.dispatch_advances (
  id uuid primary key default gen_random_uuid(),
  source text not null check (source in ('tp','fr')),
  party_key text not null,          -- tpo_parties.id (as text) or the franchisee code
  party_name text not null,
  kind text not null check (kind in ('advance','adjust')),
  amount numeric(14,2) not null check (amount > 0),
  on_date date not null default ((now() at time zone 'Asia/Kolkata')::date),
  mode text,
  note text,
  order_id uuid references public.tpo_orders(id) on delete set null,
  fr_order_id text,
  ref text,                         -- what it was adjusted against, in words
  created_by uuid default auth.uid(),
  created_by_name text,
  created_at timestamptz not null default now(),
  cancelled_at timestamptz,
  cancelled_by_name text,
  cancel_reason text
);
create index if not exists dispatch_advances_party_idx on public.dispatch_advances (source, party_key);
alter table public.dispatch_advances enable row level security;
drop policy if exists dadv_read on public.dispatch_advances;
create policy dadv_read on public.dispatch_advances for select using (public.hub_can_tpo());
revoke insert, update, delete, truncate on public.dispatch_advances from anon, authenticated;   -- only through the functions below

create or replace function public.dispatch_advance_balance(p_source text, p_key text) returns numeric language sql stable security definer set search_path to 'public' as $$
  select coalesce(sum(case when kind = 'advance' then amount else -amount end), 0) from public.dispatch_advances where source = p_source and party_key = p_key and cancelled_at is null $$;
revoke all on function public.dispatch_advance_balance(text, text) from public, anon, authenticated;

create or replace function public.dispatch_advance_add(p_source text, p_key text, p_amount numeric, p_date date, p_mode text, p_note text) returns uuid language plpgsql security definer set search_path to 'public' as $$
declare nm text; rid uuid;
begin
  if not public.hub_can_tpo() then raise exception 'No access to Dispatch'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Type the advance amount'; end if;
  if p_date is null or p_date > (now() at time zone 'Asia/Kolkata')::date then raise exception 'Choose the date the advance was received (not a future date)'; end if;
  if p_source = 'tp' then select name into nm from public.tpo_parties where id::text = p_key;
  elsif p_source = 'fr' then
    select name into nm from public.fr_partners where code = p_key;
    if nm is null then select party_name into nm from public.fr_orders where party_code = p_key order by placed_on desc nulls last limit 1; end if;
  end if;
  if nm is null then raise exception 'Choose the party from the list'; end if;
  insert into public.dispatch_advances(source, party_key, party_name, kind, amount, on_date, mode, note, created_by_name)
  values (p_source, p_key, nm, 'advance', round(p_amount, 2), p_date, nullif(btrim(p_mode), ''), nullif(btrim(p_note), ''), public.hub_my_name()) returning id into rid;
  return rid;
end $$;

-- use part of the advance for one order; the order decides whose advance it is
create or replace function public.dispatch_advance_adjust(p_source text, p_order text, p_amount numeric) returns uuid language plpgsql security definer set search_path to 'public' as $$
declare k text; nm text; rf text; bal numeric; rid uuid;
begin
  if not public.hub_can_tpo() then raise exception 'No access to Dispatch'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Type the amount to adjust'; end if;
  if p_source = 'tp' then
    select o.party_id::text, coalesce(p.name, o.company_name), concat_ws(' ', o.brand_name, o.pack_size) into k, nm, rf
      from public.tpo_orders o left join public.tpo_parties p on p.id = o.party_id where o.id::text = p_order and o.deleted_at is null;
  elsif p_source = 'fr' then
    select f.party_code, f.party_name, 'Order ' || f.id into k, nm, rf from public.fr_orders f where f.id = p_order;
  end if;
  if k is null then raise exception 'This order is not linked to a party'; end if;
  perform pg_advisory_xact_lock(hashtext('dispatch_advance|' || p_source || '|' || k));
  bal := public.dispatch_advance_balance(p_source, k);
  if round(p_amount, 2) > bal then raise exception 'Only ₹% of advance is left for this party', bal; end if;
  insert into public.dispatch_advances(source, party_key, party_name, kind, amount, order_id, fr_order_id, ref, created_by_name)
  values (p_source, k, nm, 'adjust', round(p_amount, 2), case when p_source = 'tp' then p_order::uuid end, case when p_source = 'fr' then p_order end, rf, public.hub_my_name()) returning id into rid;
  return rid;
end $$;

-- cancel a wrong line: a cancelled adjustment goes back to the advance; an advance already used cannot be cancelled first
create or replace function public.dispatch_advance_cancel(p_id uuid, p_reason text) returns void language plpgsql security definer set search_path to 'public' as $$
declare a public.dispatch_advances;
begin
  if not public.hub_can_tpo() then raise exception 'No access to Dispatch'; end if;
  if coalesce(btrim(p_reason), '') = '' then raise exception 'Type the reason'; end if;
  select * into a from public.dispatch_advances where id = p_id;
  if not found then raise exception 'Entry not found'; end if;
  perform pg_advisory_xact_lock(hashtext('dispatch_advance|' || a.source || '|' || a.party_key));
  select * into a from public.dispatch_advances where id = p_id for update;
  if a.cancelled_at is not null then return; end if;
  if a.kind = 'advance' and public.dispatch_advance_balance(a.source, a.party_key) < a.amount then
    raise exception 'This advance is already adjusted against an order. Undo that adjustment first.'; end if;
  update public.dispatch_advances set cancelled_at = now(), cancelled_by_name = public.hub_my_name(), cancel_reason = btrim(p_reason) where id = p_id;
end $$;
revoke all on function public.dispatch_advance_add(text, text, numeric, date, text, text), public.dispatch_advance_adjust(text, text, numeric), public.dispatch_advance_cancel(uuid, text) from public, anon;
grant execute on function public.dispatch_advance_add(text, text, numeric, date, text, text), public.dispatch_advance_adjust(text, text, numeric), public.dispatch_advance_cancel(uuid, text) to authenticated;
