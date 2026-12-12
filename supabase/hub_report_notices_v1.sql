-- Owners can see which daily-report notices were sent and whether they were opened (the bell itself is private to each person).
create or replace function public.hub_report_notices(p_from date)
returns table(id uuid, user_id uuid, full_name text, kind text, title text, actor_name text, created_at timestamptz, read_at timestamptz)
language sql stable security definer set search_path = public as $$
  select n.id, n.user_id, p.full_name, n.kind, n.title, n.actor_name, n.created_at, n.read_at
  from hub_notifications n join hub_profiles p on p.id = n.user_id
  where hub_is_owner() and n.kind in ('report_due','report_missed','report_thanks','thanks')
    and (n.created_at at time zone 'Asia/Kolkata')::date >= p_from
  order by n.created_at desc;
$$;
