-- Velite Hub: second step at every new sign-in. A 6-digit code is emailed (to the address kept in the edge secret HUB_LOGIN_CODE_TO)
-- and must be typed before the Hub opens. A "new login" is a new auth session (the session_id claim of the sign-in token).
-- Only the edge function hub-login-code (service role) reads or writes these two tables.
create table if not exists public.hub_login_codes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  session_id uuid not null,
  code_hash text not null,
  attempts int not null default 0,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists hub_login_codes_user_idx on public.hub_login_codes (user_id, created_at desc);
create index if not exists hub_login_codes_session_idx on public.hub_login_codes (session_id, created_at desc);
alter table public.hub_login_codes enable row level security;

create table if not exists public.hub_login_verified (
  session_id uuid primary key,
  user_id uuid not null,
  verified_at timestamptz not null default now()
);
create index if not exists hub_login_verified_user_idx on public.hub_login_verified (user_id, verified_at desc);
alter table public.hub_login_verified enable row level security;

revoke all on public.hub_login_codes, public.hub_login_verified from anon, authenticated;

-- true when the caller's current sign-in session has passed the code check (usable later inside RLS rules)
create or replace function public.hub_session_verified() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.hub_login_verified v
    where v.user_id = auth.uid()
      and v.session_id = nullif(auth.jwt() ->> 'session_id','')::uuid);
$$;
revoke execute on function public.hub_session_verified() from public, anon;
grant execute on function public.hub_session_verified() to authenticated;
