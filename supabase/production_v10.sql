-- Production v10: every ingredient of a formula is linked to a raw material of the BOM app (read from bom_raw_materials).
-- A formula with an ingredient that is not linked cannot be saved (Velite and Third-Party alike).
create table if not exists public.prod_rm_alias (
  key text primary key, rm_id text not null, ingredient text not null, created_by uuid, created_at timestamptz not null default now());
alter table public.prod_rm_alias enable row level security;
revoke all on public.prod_rm_alias from anon, authenticated;

create or replace function public.prod_rm_list() returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.hub_is_owner() then raise exception 'Only an owner can upload formulas'; end if;
  return jsonb_build_object(
    'rms', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'inci', inci, 'fn', fn) order by id) from public.bom_raw_materials), '[]'::jsonb),
    'aliases', coalesce((select jsonb_agg(jsonb_build_object('key', key, 'rm_id', rm_id)) from public.prod_rm_alias), '[]'::jsonb),
    'synced', (select max(synced_at) from public.bom_raw_materials));
end $$;

create or replace function public.prod_formula_save(p_kind text, p_party text, p_name text, p_lines jsonb, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare nm text := regexp_replace(btrim(coalesce(p_name,'')), '\s+', ' ', 'g'); pk text := nullif(lower(btrim(coalesce(p_party,''))), '');
  fid uuid; ver int; norm jsonb; tot numeric; last_lines jsonb; who text; i int := 0; el jsonb; q numeric; ing text; u text; rid text; rname text;
begin
  if not public.hub_is_owner() then raise exception 'Only an owner can save formulas'; end if;
  if p_kind not in ('velite','third_party') then raise exception 'Choose Velite or Third-party'; end if;
  if p_kind = 'third_party' and pk is null then raise exception 'Third-party formulas need the party name'; end if;
  if p_kind = 'velite' then pk := null; end if;
  if length(nm) < 2 or length(nm) > 120 then raise exception 'Product name must be 2 to 120 letters'; end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) < 1 or jsonb_array_length(p_lines) > 80 then raise exception 'A formula needs 1 to 80 ingredients'; end if;
  norm := '[]'::jsonb; tot := 0;
  for el in select * from jsonb_array_elements(p_lines) loop
    i := i + 1; ing := btrim(coalesce(el->>'ingredient','')); u := upper(btrim(coalesce(el->>'unit','KG'))); rid := btrim(coalesce(el->>'rm_id',''));
    begin q := (el->>'qty')::numeric; exception when others then q := null; end;
    if ing = '' or length(ing) > 120 then raise exception 'Ingredient % has no name', i; end if;
    if q is null or q <= 0 then raise exception 'Ingredient % (%) needs a quantity above zero', i, ing; end if;
    if u not in ('KG') then raise exception 'Ingredient % (%): quantities must be in KG', i, ing; end if;
    select name into rname from public.bom_raw_materials where id = rid;
    if rid = '' or rname is null then raise exception 'Ingredient % (%) is not linked to a raw material of the BOM app', i, ing; end if;
    norm := norm || jsonb_build_array(jsonb_build_object('sr', i, 'ingredient', ing, 'unit', 'KG', 'qty', round(q, 4), 'rm_id', rid, 'rm_name', rname));
    tot := tot + round(q, 4);
  end loop;
  select id into fid from public.prod_formulas where kind = p_kind and name_key = lower(nm) and coalesce(lower(party_name),'') = coalesce(pk,'');
  select full_name into who from public.hub_profiles where id = auth.uid();
  if fid is null then
    insert into public.prod_formulas (kind, party_name, name, name_key, created_by, created_by_name)
      values (p_kind, case when p_kind = 'third_party' then btrim(p_party) end, nm, lower(nm), auth.uid(), who) returning id into fid;
  end if;
  -- remember the choices so the same ingredient name is linked by itself next time
  for el in select * from jsonb_array_elements(norm) loop
    insert into public.prod_rm_alias (key, rm_id, ingredient, created_by) values (lower(regexp_replace(el->>'ingredient', '[^A-Za-z0-9]', '', 'g')), el->>'rm_id', el->>'ingredient', auth.uid())
      on conflict (key) do update set rm_id = excluded.rm_id, ingredient = excluded.ingredient, created_by = excluded.created_by;
  end loop;
  select version, lines into ver, last_lines from public.prod_formula_versions where formula_id = fid order by version desc limit 1;
  if last_lines is not null and (select jsonb_agg(jsonb_build_object('i', e->>'ingredient', 'q', (e->>'qty')::numeric, 'r', e->>'rm_id') order by (e->>'sr')::int) from jsonb_array_elements(last_lines) e)
       = (select jsonb_agg(jsonb_build_object('i', e->>'ingredient', 'q', (e->>'qty')::numeric, 'r', e->>'rm_id') order by (e->>'sr')::int) from jsonb_array_elements(norm) e) then
    return jsonb_build_object('formula_id', fid, 'version', ver, 'status', 'unchanged'); end if;
  ver := coalesce(ver, 0) + 1;
  insert into public.prod_formula_versions (formula_id, version, lines, total, note, created_by, created_by_name) values (fid, ver, norm, tot, nullif(btrim(coalesce(p_note,'')),''), auth.uid(), who);
  perform public.prod_log('formula_save', fid, null, nm || ' v' || ver || ' total ' || tot);
  return jsonb_build_object('formula_id', fid, 'version', ver, 'status', case when ver = 1 then 'created' else 'new_version' end);
end $$;

revoke execute on function public.prod_rm_list(), public.prod_formula_save(text,text,text,jsonb,text) from public, anon;
grant execute on function public.prod_rm_list(), public.prod_formula_save(text,text,text,jsonb,text) to authenticated;
