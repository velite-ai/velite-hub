-- Formulas (ingredient lists) and raw-material prices are readable only by people listed in formula_access.
create table if not exists formula_access (
  user_id uuid primary key references hub_profiles(id) on delete cascade,
  granted_by_name text,
  created_at timestamptz not null default now()
);
alter table formula_access enable row level security;
drop policy if exists formula_access_read on formula_access;
create policy formula_access_read on formula_access for select using (hub_is_owner() or user_id = auth.uid());
drop policy if exists formula_access_ins on formula_access;
create policy formula_access_ins on formula_access for insert with check (hub_is_owner());
drop policy if exists formula_access_del on formula_access;
create policy formula_access_del on formula_access for delete using (hub_is_owner());

create or replace function hub_can_formulas() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from formula_access fa join hub_profiles p on p.id = fa.user_id where fa.user_id = auth.uid() and p.status = 'approved');
$$;

create table if not exists bom_formula_ingredients (
  code text primary key,
  ingredients jsonb not null default '[]',
  synced_at timestamptz not null default now()
);
alter table bom_formula_ingredients enable row level security;
drop policy if exists bfi_all on bom_formula_ingredients;
create policy bfi_all on bom_formula_ingredients for all using (hub_can_formulas()) with check (hub_can_formulas());

insert into bom_formula_ingredients (code, ingredients)
select code, ingredients from bom_formulas where jsonb_typeof(ingredients) = 'array' and jsonb_array_length(ingredients) > 0
on conflict (code) do update set ingredients = excluded.ingredients, synced_at = now();

create or replace function bom_formulas_split_ingredients() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.ingredients is not null and jsonb_typeof(new.ingredients) = 'array' and jsonb_array_length(new.ingredients) > 0 then
    insert into bom_formula_ingredients (code, ingredients) values (new.code, new.ingredients)
    on conflict (code) do update set ingredients = excluded.ingredients, synced_at = now();
    new.ingredients := '[]'::jsonb;
  end if;
  return new;
end $$;
drop trigger if exists bom_formulas_split on bom_formulas;
create trigger bom_formulas_split before insert or update on bom_formulas for each row execute function bom_formulas_split_ingredients();

update bom_formulas set ingredients = '[]'::jsonb where jsonb_typeof(ingredients) = 'array' and jsonb_array_length(ingredients) > 0;

-- Raw material prices follow the same rule.
drop policy if exists bom_raw_materials_read on bom_raw_materials;
create policy bom_raw_materials_read on bom_raw_materials for select using (hub_can_formulas());

insert into formula_access (user_id, granted_by_name) values ('86cbe5b5-c4a7-4a35-abf1-c7b8133bbc41', 'Sanjiv') on conflict do nothing;
