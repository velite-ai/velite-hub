-- Production v9: what was filled / packed on one day (for the daily report to fill in by itself).
create or replace function public.prod_pack_day(p_date date) returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not (public.prod_has_access() or public.prod_planner()) then raise exception 'No production access'; end if;
  return jsonb_build_object(
    'done', coalesce((select jsonb_agg(jsonb_build_object('product', j.product_name, 'pack', j.pack_text, 'filled', s.filled, 'packed', s.packed) order by j.product_name)
      from public.prod_pack_jobs j join lateral (select coalesce(sum(qty) filter (where kind = 'filled'), 0) filled, coalesce(sum(qty) filter (where kind = 'packed'), 0) packed
        from public.prod_pack_entries e where e.job_id = j.id and (e.at at time zone 'Asia/Kolkata')::date = p_date) s on true
      where j.status <> 'cancelled' and (s.filled > 0 or s.packed > 0)), '[]'::jsonb),
    'inproc', coalesce((select jsonb_agg(jsonb_build_object('product', j.product_name, 'pack', j.pack_text, 'target', j.target_pcs, 'filled', s.filled, 'packed', s.packed) order by j.product_name)
      from public.prod_pack_jobs j join lateral (select coalesce(sum(qty) filter (where kind = 'filled'), 0) filled, coalesce(sum(qty) filter (where kind = 'packed'), 0) packed
        from public.prod_pack_entries e where e.job_id = j.id and (e.at at time zone 'Asia/Kolkata')::date <= p_date) s on true
      where j.status <> 'cancelled' and j.started_at is not null and (j.started_at at time zone 'Asia/Kolkata')::date <= p_date
        and (j.finished_at is null or (j.finished_at at time zone 'Asia/Kolkata')::date > p_date)), '[]'::jsonb));
end $$;
revoke execute on function public.prod_pack_day(date) from public, anon;
grant execute on function public.prod_pack_day(date) to authenticated;

-- The packing report template (Dinesh, Shiv): the three product-line sections are filled from prod_pack_day (applied live)
update public.hub_report_templates t set spec = jsonb_set(t.spec, '{sections}', (select jsonb_agg(case s->>'id' when 'filled' then s || '{"auto":"pack_filled"}'::jsonb when 'packed' then s || '{"auto":"pack_packed"}'::jsonb when 'inproc' then s || '{"auto":"pack_inproc"}'::jsonb else s end order by ord) from jsonb_array_elements(t.spec->'sections') with ordinality as x(s, ord))) where t.key = 'packing';
