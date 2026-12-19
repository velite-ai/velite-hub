-- Index every foreign key of the Hub tables that has none (61 at 18 Dec 2026).
-- Speeds up joins, deletes and updates on the referenced rows. Safe to run again; tables are small.
do $$
declare r record; ix text;
begin
  for r in
    select c.conrelid::regclass::text tbl,
           (select string_agg(quote_ident(a.attname), ', ' order by k.ord)
              from unnest(c.conkey) with ordinality k(attnum, ord)
              join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.attnum) cols
    from pg_constraint c join pg_namespace n on n.oid = c.connamespace
    where c.contype = 'f' and n.nspname = 'public'
      and c.conrelid::regclass::text ~ '^(hub_|tpo_|npd_|exp_|reg_|zq_|bom_)'
      and not exists (select 1 from pg_index i where i.indrelid = c.conrelid and i.indisvalid
                      and (i.indkey::int2[])[0:array_length(c.conkey, 1) - 1] = c.conkey)
  loop
    ix := left('ix_' || r.tbl || '_' || replace(replace(r.cols, ', ', '_'), '"', ''), 63);
    execute format('create index if not exists %I on public.%I (%s)', ix, r.tbl, r.cols);
  end loop;
end $$;
