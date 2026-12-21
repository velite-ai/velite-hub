-- Production v14: correct the BOM links of a saved formula (becomes a new version; quantities and ingredient names do not change),
-- and never link an ingredient to a stray BOM item whose name has no letters (e.g. RM290 "4").
create or replace function public.prod_versions_check_links() returns trigger language plpgsql security definer set search_path = public as $f$
declare e jsonb; nm text;
begin
  for e in select * from jsonb_array_elements(new.lines) loop
    select name into nm from public.bom_raw_materials where id = e->>'rm_id';
    if nm is not null and length(regexp_replace(nm, '[^A-Za-z]', '', 'g')) < 2 then
      raise exception 'Ingredient % (%) is linked to “%”, which is not a real raw material. Choose another BOM item.', e->>'sr', e->>'ingredient', nm; end if;
  end loop;
  return new;
end $f$;
drop trigger if exists prod_versions_links on public.prod_formula_versions;
create trigger prod_versions_links before insert on public.prod_formula_versions for each row execute function public.prod_versions_check_links();

-- remembered choices that point at a stray item are dropped
delete from public.prod_rm_alias where rm_id in (select id from public.bom_raw_materials where length(regexp_replace(name, '[^A-Za-z]', '', 'g')) < 2);

create or replace function public.prod_formula_relink(p_formula uuid, p_links jsonb, p_note text default null) returns jsonb language plpgsql security definer set search_path = public as $f$
declare f record; v record; nl jsonb; el jsonb; rid text; rname text; oldid text; ing text; sr int; changed text := ''; who text; ver int;
begin
  if not public.hub_is_owner() then raise exception 'Only an owner can change a formula'; end if;
  select * into f from public.prod_formulas where id = p_formula; if f.id is null then raise exception 'Formula not found'; end if;
  select * into v from public.prod_formula_versions where formula_id = p_formula order by version desc limit 1;
  if jsonb_typeof(p_links) <> 'array' or jsonb_array_length(p_links) < 1 then raise exception 'Nothing to change'; end if;
  nl := v.lines;
  for el in select * from jsonb_array_elements(p_links) loop
    sr := (el->>'sr')::int;
    select e->>'rm_id', e->>'ingredient' into oldid, ing from jsonb_array_elements(nl) e where (e->>'sr')::int = sr;
    if ing is null then raise exception 'Line % not found', sr; end if;
    rid := coalesce((select canonical_id from public.prod_rm_same where rm_id = el->>'rm_id'), el->>'rm_id');
    select name into rname from public.bom_raw_materials where id = rid;
    if rname is null then raise exception 'Line % (%): choose a raw material from the BOM list', sr, ing; end if;
    if oldid is distinct from rid then
      nl := (select jsonb_agg(case when (e->>'sr')::int = sr then e || jsonb_build_object('rm_id', rid, 'rm_name', rname) else e end order by (e->>'sr')::int) from jsonb_array_elements(nl) e);
      changed := changed || sr || ': ' || coalesce(oldid, '-') || ' -> ' || rid || '; ';
      insert into public.prod_rm_alias (key, rm_id, ingredient, created_by) values (lower(regexp_replace(ing, '[^A-Za-z0-9]', '', 'g')), rid, ing, auth.uid())
        on conflict (key) do update set rm_id = excluded.rm_id, ingredient = excluded.ingredient, created_by = excluded.created_by;
    end if;
  end loop;
  if changed = '' then return jsonb_build_object('formula_id', f.id, 'version', v.version, 'status', 'unchanged'); end if;
  select full_name into who from public.hub_profiles where id = auth.uid();
  ver := v.version + 1;
  insert into public.prod_formula_versions (formula_id, version, lines, total, note, created_by, created_by_name)
    values (f.id, ver, nl, v.total, coalesce(nullif(btrim(coalesce(p_note, '')), ''), 'Raw material links corrected'), auth.uid(), who);
  perform public.prod_log('formula_relink', f.id, null, f.name || ' v' || ver || ' links: ' || changed);
  return jsonb_build_object('formula_id', f.id, 'version', ver, 'status', 'new_version');
end $f$;

revoke execute on function public.prod_formula_relink(uuid, jsonb, text) from public, anon;
grant execute on function public.prod_formula_relink(uuid, jsonb, text) to authenticated;
