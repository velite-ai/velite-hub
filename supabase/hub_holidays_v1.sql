-- Holidays list (2027) that everyone can see and react to with emojis; each person may propose one holiday.
create table if not exists public.hub_holidays (
  id uuid primary key default gen_random_uuid(),
  holiday_date date not null,
  name text not null check (length(btrim(name)) between 2 and 80),
  note text check (note is null or length(note) <= 200),
  kind text not null default 'official' check (kind in ('official','proposed')),
  created_by uuid default auth.uid(),
  created_by_name text default public.hub_my_name(),
  created_at timestamptz not null default now()
);
-- one open proposal per person
create unique index if not exists hub_holidays_one_proposal on public.hub_holidays (created_by) where kind = 'proposed';

create table if not exists public.hub_holiday_reactions (
  holiday_id uuid not null references public.hub_holidays(id) on delete cascade,
  user_id uuid not null default auth.uid(),
  emoji text not null check (emoji in ('👍','❤️','🎉','😍','😂','🙏','😢','👎')),
  created_at timestamptz not null default now(),
  primary key (holiday_id, user_id, emoji)
);

alter table public.hub_holidays enable row level security;
alter table public.hub_holiday_reactions enable row level security;
drop policy if exists hh_read on public.hub_holidays;
create policy hh_read on public.hub_holidays for select using (public.hub_is_approved());
drop policy if exists hh_insert on public.hub_holidays;
create policy hh_insert on public.hub_holidays for insert with check (public.hub_is_approved() and ((kind = 'proposed' and created_by = auth.uid()) or public.hub_is_owner()));
drop policy if exists hh_update on public.hub_holidays;
create policy hh_update on public.hub_holidays for update using (public.hub_is_owner()) with check (public.hub_is_owner());
drop policy if exists hh_delete on public.hub_holidays;
create policy hh_delete on public.hub_holidays for delete using (public.hub_is_owner() or (kind = 'proposed' and created_by = auth.uid()));
drop policy if exists hhr_read on public.hub_holiday_reactions;
create policy hhr_read on public.hub_holiday_reactions for select using (public.hub_is_approved());
drop policy if exists hhr_insert on public.hub_holiday_reactions;
create policy hhr_insert on public.hub_holiday_reactions for insert with check (public.hub_is_approved() and user_id = auth.uid());
drop policy if exists hhr_delete on public.hub_holiday_reactions;
create policy hhr_delete on public.hub_holiday_reactions for delete using (user_id = auth.uid());
grant select, insert, update, delete on public.hub_holidays, public.hub_holiday_reactions to authenticated;

-- tell the owners when someone proposes a holiday
create or replace function public.hub_holiday_proposed() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.kind = 'proposed' then
    insert into public.hub_notifications(user_id, kind, title, body, entity_type, actor_name)
    select p.id, 'holiday', 'Holiday proposed: ' || new.name, to_char(new.holiday_date, 'DD Mon YYYY'), 'holiday', new.created_by_name
    from public.hub_profiles p where p.role = 'owner' and p.status = 'approved' and p.id is distinct from new.created_by;
  end if;
  return new;
end $$;
drop trigger if exists hub_holiday_proposed_t on public.hub_holidays;
create trigger hub_holiday_proposed_t after insert on public.hub_holidays for each row execute function public.hub_holiday_proposed();

-- the 2027 list
insert into public.hub_holidays (holiday_date, name, kind, created_by, created_by_name)
select v.d::date, v.n, 'official', null, null from (values
 ('2027-01-26','Republic Day'), ('2027-03-22','Holi'), ('2027-04-14','Baisakhi'), ('2027-08-15','Independence Day'),
 ('2027-08-17','Rakhi'), ('2027-10-02','Mahatma Gandhi Birthday'), ('2027-10-09','Dushera'), ('2027-10-18','Karva Chauth'),
 ('2027-10-29','Diwali'), ('2027-10-30','Vishwakarma Day'), ('2027-11-14','Guru Nanak Day')
) v(d,n)
where not exists (select 1 from public.hub_holidays h where h.kind='official' and h.holiday_date = v.d::date and h.name = v.n);
