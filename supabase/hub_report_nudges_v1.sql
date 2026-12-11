-- Daily report reminders (4:30 pm and next morning, bell only) and appreciation. Working days = Monday to Saturday, Indian time.
alter table public.hub_profiles add column if not exists report_exempt boolean not null default false;

create table if not exists public.hub_report_thanks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.hub_profiles(id) on delete cascade,
  report_date date not null,
  from_id uuid, from_name text, message text,
  created_at timestamptz not null default now()
);
alter table public.hub_report_thanks enable row level security;
drop policy if exists hrt_read on public.hub_report_thanks;
create policy hrt_read on public.hub_report_thanks for select using (hub_is_owner() or user_id = auth.uid());

-- consecutive working days with a report, counting back from p_upto (default today; a not-yet-written today does not break the streak)
create or replace function public.hub_report_streak(p_uid uuid, p_upto date default null) returns int
language plpgsql stable security definer set search_path = public as $$
declare d date := coalesce(p_upto, (now() at time zone 'Asia/Kolkata')::date); n int := 0;
begin
  if p_upto is null and not exists (select 1 from hub_daily_reports where user_id = p_uid and report_date = d) then d := d - 1; end if;
  loop
    if extract(dow from d) = 0 then d := d - 1; continue; end if;
    exit when not exists (select 1 from hub_daily_reports where user_id = p_uid and report_date = d);
    n := n + 1; d := d - 1; exit when n > 400;
  end loop;
  return n;
end $$;

-- owners get everyone, other people only themselves
create or replace function public.hub_report_streaks() returns table(user_id uuid, streak int, missed_7 int)
language sql stable security definer set search_path = public as $$
  select p.id, public.hub_report_streak(p.id),
    (select count(*)::int from generate_series(((now() at time zone 'Asia/Kolkata')::date - 7)::timestamp, ((now() at time zone 'Asia/Kolkata')::date - 1)::timestamp, interval '1 day') g(d)
       where extract(dow from g.d) <> 0 and g.d::date >= p.created_at::date
         and not exists (select 1 from hub_daily_reports r where r.user_id = p.id and r.report_date = g.d::date))
  from hub_profiles p where p.status = 'approved' and (hub_is_owner() or p.id = auth.uid());
$$;

create or replace function public.hub_appreciate(p_user uuid, p_date date, p_message text) returns void
language plpgsql security definer set search_path = public as $$
declare me text := public.hub_my_name();
begin
  if not hub_is_owner() then raise exception 'Only owners can appreciate'; end if;
  insert into hub_report_thanks(user_id, report_date, from_id, from_name, message) values (p_user, p_date, auth.uid(), me, left(coalesce(p_message,''), 300));
  insert into hub_notifications(user_id, kind, title, body, entity_type, actor_name)
  values (p_user, 'thanks', '👏 ' || coalesce(me,'An owner') || ' appreciated your daily report', left(coalesce(nullif(trim(p_message),''), 'Thank you!'), 300), 'report', me);
end $$;

create or replace function public.hub_remind_report(p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
declare me text := public.hub_my_name();
begin
  if not hub_is_owner() then raise exception 'Only owners can remind'; end if;
  insert into hub_notifications(user_id, kind, title, body, entity_type, actor_name)
  values (p_user, 'report_due', '📝 Please write your daily report', 'आपकी डेली रिपोर्ट बाकी है — कृपया लिखें।', 'report', me);
end $$;

create or replace function public.hub_set_report_exempt(p_user uuid, p_exempt boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not hub_is_owner() then raise exception 'Only owners can change this'; end if;
  update hub_profiles set report_exempt = p_exempt where id = p_user;
end $$;

-- run by cron: 'evening' (16:30 IST, Mon-Sat) and 'morning' (10:00 IST, Mon-Sat)
create or replace function public.hub_report_nudges(p_mode text) returns int
language plpgsql security definer set search_path = public as $$
declare t date := (now() at time zone 'Asia/Kolkata')::date; w date; n int := 0; r record; k int;
begin
  if extract(dow from t) = 0 then return 0; end if;
  if p_mode = 'evening' then
    for r in select p.id from hub_profiles p where p.status = 'approved' and p.role <> 'owner' and not p.report_exempt and p.created_at::date <= t
        and not exists (select 1 from hub_daily_reports d where d.user_id = p.id and d.report_date = t)
        and not exists (select 1 from hub_notifications x where x.user_id = p.id and x.kind = 'report_due' and (x.created_at at time zone 'Asia/Kolkata')::date = t) loop
      insert into hub_notifications(user_id, kind, title, body, entity_type, actor_name)
      values (r.id, 'report_due', '📝 Your daily report is not written yet', 'Please write it before you leave. / कृपया जाने से पहले आज की रिपोर्ट लिखें।', 'report', 'Velite Hub'); n := n + 1;
    end loop;
  elsif p_mode = 'morning' then
    w := t - 1; if extract(dow from w) = 0 then w := w - 1; end if;
    for r in select p.id from hub_profiles p where p.status = 'approved' and p.role <> 'owner' and not p.report_exempt and p.created_at::date <= w
        and not exists (select 1 from hub_daily_reports d where d.user_id = p.id and d.report_date = w)
        and not exists (select 1 from hub_notifications x where x.user_id = p.id and x.kind = 'report_missed' and (x.created_at at time zone 'Asia/Kolkata')::date = t) loop
      insert into hub_notifications(user_id, kind, title, body, entity_type, actor_name)
      values (r.id, 'report_missed', '⏰ The daily report for ' || to_char(w, 'Dy DD Mon') || ' is missing', 'You can still add it. / आप अभी भी इसे जोड़ सकते हैं।', 'report', 'Velite Hub'); n := n + 1;
    end loop;
    for r in select p.id from hub_profiles p where p.status = 'approved'
        and exists (select 1 from hub_daily_reports d where d.user_id = p.id and d.report_date = w)
        and not exists (select 1 from hub_notifications x where x.user_id = p.id and x.kind = 'report_thanks' and (x.created_at at time zone 'Asia/Kolkata')::date = t) loop
      k := public.hub_report_streak(r.id, w);
      insert into hub_notifications(user_id, kind, title, body, entity_type, actor_name)
      values (r.id, 'report_thanks', '🌟 Thank you for your daily report',
              case when k >= 2 then k || ' working days in a row. Keep it up! / लगातार ' || k || ' कार्य-दिवस। शाबाश!' else 'Thank you for ' || to_char(w, 'Dy DD Mon') || '. / धन्यवाद!' end, 'report', 'Velite Hub'); n := n + 1;
    end loop;
  end if;
  return n;
end $$;
