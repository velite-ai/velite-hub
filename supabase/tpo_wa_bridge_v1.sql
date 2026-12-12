-- WhatsApp bridge, Hub side: (1) find the Third-Party party that owns a mobile number, (2) keep messages the CRM passes on.
-- Only the tpo-wa-bridge function (service role, shared key) uses these.
create or replace function public.tpo_party_by_phone(p_phone text)
returns table (party_id uuid, party_name text) language sql stable security definer set search_path to 'public' as $$
  with k as (select right(regexp_replace(coalesce(p_phone,''),'\D','','g'), 10) as d),
  nums as (
    select pa.id, pa.name, right(regexp_replace(n,'\D','','g'), 10) as d
      from public.tpo_parties pa, regexp_split_to_table(coalesce(pa.phone,''), '[,/;]') n where pa.is_active
    union all
    select pa.id, pa.name, right(regexp_replace(n,'\D','','g'), 10)
      from public.tpo_orders o join public.tpo_parties pa on pa.id = o.party_id, regexp_split_to_table(coalesce(o.contact_no,''), '[,/;]') n
     where o.deleted_at is null and pa.is_active
  )
  select distinct nums.id, nums.name from nums, k where length(k.d) = 10 and nums.d = k.d
$$;
revoke all on function public.tpo_party_by_phone(text) from public, anon, authenticated;
grant execute on function public.tpo_party_by_phone(text) to service_role;

create table if not exists public.tpo_wa_messages (
  id uuid primary key default gen_random_uuid(),
  party_id uuid references public.tpo_parties(id) on delete set null,
  order_id uuid references public.tpo_orders(id) on delete set null,
  phone text not null, direction text not null check (direction in ('in','out')),
  msg_type text, body text, wa_message_id text unique, status text,
  sent_by_name text, created_at timestamptz not null default now(), read_at timestamptz
);
create index if not exists tpo_wa_messages_party_idx on public.tpo_wa_messages(party_id, created_at desc);
alter table public.tpo_wa_messages enable row level security;
drop policy if exists tpo_wa_messages_read on public.tpo_wa_messages;
create policy tpo_wa_messages_read on public.tpo_wa_messages for select using (public.hub_can_tpo());
