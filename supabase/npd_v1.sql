-- NPD (new product development) in the Hub, stage 1: projects, briefs, ingredients, formulas, trials, stage gates, stability, notes.
-- Access: owners edit. Others get view access only through the npd_access tick (edit rights come later with npd_edit).
-- Third-party projects are confidential: visible to owners and to the people named in shared_with.
alter table public.hub_profiles add column if not exists npd_access boolean not null default false, add column if not exists npd_edit boolean not null default false;

create or replace function public.hub_can_npd() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.hub_profiles where id = auth.uid() and status = 'approved' and (role = 'owner' or npd_access or npd_edit)) $$;
create or replace function public.hub_can_npd_edit() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.hub_profiles where id = auth.uid() and status = 'approved' and (role = 'owner' or npd_edit)) $$;
create or replace function public.hub_admin_set_npd(p_user uuid, p_view boolean, p_edit boolean) returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.hub_is_owner() then raise exception 'Owners only'; end if;
  update public.hub_profiles set npd_access = p_view or p_edit, npd_edit = p_edit where id = p_user;
end $$;

create or replace function public.npd_stamp() returns trigger language plpgsql security definer set search_path = public as $$
declare me text := public.hub_my_name();
begin
  if tg_op = 'INSERT' then new.created_by := auth.uid(); new.created_by_name := coalesce(new.created_by_name, me); new.created_at := coalesce(new.created_at, now()); end if;
  new.updated_at := now(); new.updated_by_name := me;
  if auth.uid() is not null and tg_table_name <> 'npd_notes' then new.edited_in_hub := true; end if;   -- a person changed it here: later copies from the old app leave it alone
  return new;
end $$;

create table if not exists public.npd_projects (
  id uuid primary key default gen_random_uuid(), legacy_id text unique,
  code text, project_type text, client_name text, brand_name text, product_name text, product_category text, priority text default 'medium',
  requested_by text, proposed_by text, start_date date, target_launch_date date,
  stage text not null default 'idea', legacy_stage text, status text not null default 'active', remarks text,
  confidential boolean not null default false, shared_with uuid[] not null default '{}',
  edited_in_hub boolean not null default false, src_updated_at timestamptz,
  created_by uuid, created_by_name text, created_at timestamptz default now(), updated_by_name text, updated_at timestamptz default now(), deleted_at timestamptz);
create index if not exists npd_projects_stage on public.npd_projects (stage, status);

create or replace function public.npd_can_see(p_project uuid) returns boolean language sql stable security definer set search_path = public as $$
  select public.hub_can_npd() and exists (select 1 from public.npd_projects p where p.id = p_project and (not p.confidential or public.hub_is_owner() or auth.uid() = any (p.shared_with))) $$;

create table if not exists public.npd_briefs (
  project_id uuid primary key references public.npd_projects(id) on delete cascade, concept text, target_user text, key_claims text, texture_preference text, fragrance_preference text,
  pack_size_options text, target_mrp text, moq text, market text, client_notes text,
  edited_in_hub boolean not null default false, created_by uuid, created_by_name text, created_at timestamptz default now(), updated_by_name text, updated_at timestamptz default now());

create table if not exists public.npd_ingredients (
  id uuid primary key default gen_random_uuid(), legacy_id text unique, code text, inci_name text not null, trade_name text, common_name text, main_type text, availability_status text,
  supplier_name text, price_per_kg numeric, currency text default 'INR', usage_min numeric, usage_max numeric, tags jsonb not null default '[]', is_active boolean not null default true,
  reg_ingredient_id uuid, notes text, edited_in_hub boolean not null default false,
  created_by uuid, created_by_name text, created_at timestamptz default now(), updated_by_name text, updated_at timestamptz default now());
create index if not exists npd_ing_inci on public.npd_ingredients (lower(inci_name));

create table if not exists public.npd_formulas (
  id uuid primary key default gen_random_uuid(), legacy_id text unique, project_id uuid not null references public.npd_projects(id) on delete cascade,
  version_number int not null default 1, version_name text, version_date date, status text not null default 'draft', prepared_by text, reason_for_change text, notes text, total_percentage numeric,
  edited_in_hub boolean not null default false, created_by uuid, created_by_name text, created_at timestamptz default now(), updated_by_name text, updated_at timestamptz default now());
create index if not exists npd_formulas_project on public.npd_formulas (project_id, version_number);

create table if not exists public.npd_formula_items (
  id uuid primary key default gen_random_uuid(), legacy_id text unique, formula_id uuid not null references public.npd_formulas(id) on delete cascade, project_id uuid not null references public.npd_projects(id) on delete cascade,
  ingredient_id uuid references public.npd_ingredients(id) on delete set null, ingredient_name text, trade_name text, phase text, percentage numeric not null default 0, role_note text, remarks text, position int not null default 0,
  edited_in_hub boolean not null default false, created_by uuid, created_by_name text, created_at timestamptz default now(), updated_by_name text, updated_at timestamptz default now());
create index if not exists npd_items_formula on public.npd_formula_items (formula_id, position);

create table if not exists public.npd_trials (
  id uuid primary key default gen_random_uuid(), legacy_id text unique, project_id uuid not null references public.npd_projects(id) on delete cascade, formula_id uuid references public.npd_formulas(id) on delete set null,
  batch_no text, trial_date date, batch_size numeric, batch_size_unit text, prepared_by text, checked_by text, purpose text, trial_status text not null default 'open', decision text, next_action text, remarks text,
  edited_in_hub boolean not null default false, created_by uuid, created_by_name text, created_at timestamptz default now(), updated_by_name text, updated_at timestamptz default now());
create index if not exists npd_trials_project on public.npd_trials (project_id, trial_date);

create table if not exists public.npd_trial_evals (
  id uuid primary key default gen_random_uuid(), legacy_id text unique, trial_id uuid not null references public.npd_trials(id) on delete cascade, project_id uuid not null references public.npd_projects(id) on delete cascade,
  parameter_name text, parameter_type text, rating_value numeric, text_value text, numeric_value numeric, unit text, remarks text,
  edited_in_hub boolean not null default false, created_by uuid, created_by_name text, created_at timestamptz default now(), updated_by_name text, updated_at timestamptz default now());

create table if not exists public.npd_gates (
  id uuid primary key default gen_random_uuid(), legacy_id text unique, project_id uuid not null references public.npd_projects(id) on delete cascade, stage_name text, status text, owner_name text, due_date date, approval_date date, notes text,
  edited_in_hub boolean not null default false, created_by uuid, created_by_name text, created_at timestamptz default now(), updated_by_name text, updated_at timestamptz default now());

create table if not exists public.npd_stability_plans (
  id uuid primary key default gen_random_uuid(), legacy_id text unique, project_id uuid not null references public.npd_projects(id) on delete cascade, formula_id uuid references public.npd_formulas(id) on delete set null,
  plan_code text, plan_type text, start_date date, duration_days int, status text, remarks text,
  edited_in_hub boolean not null default false, created_by uuid, created_by_name text, created_at timestamptz default now(), updated_by_name text, updated_at timestamptz default now());
create table if not exists public.npd_stability_checkpoints (
  id uuid primary key default gen_random_uuid(), legacy_id text unique, plan_id uuid not null references public.npd_stability_plans(id) on delete cascade, project_id uuid not null references public.npd_projects(id) on delete cascade,
  checkpoint_day int, condition_type text, result_status text, details jsonb not null default '{}',
  edited_in_hub boolean not null default false, created_by uuid, created_by_name text, created_at timestamptz default now(), updated_by_name text, updated_at timestamptz default now());

create table if not exists public.npd_notes (
  id uuid primary key default gen_random_uuid(), project_id uuid not null references public.npd_projects(id) on delete cascade, body text not null, kind text not null default 'note',
  created_by uuid, created_by_name text, created_at timestamptz default now(), updated_by_name text, updated_at timestamptz default now());
create index if not exists npd_notes_project on public.npd_notes (project_id, created_at desc);

-- lists copied from the old app and kept for later stages (templates, evaluation parameters, dropdown options)
create table if not exists public.npd_reference (
  id uuid primary key default gen_random_uuid(), kind text not null, legacy_id text, data jsonb not null default '{}', unique (kind, legacy_id),
  created_at timestamptz default now(), updated_at timestamptz default now(), updated_by_name text, created_by uuid, created_by_name text, edited_in_hub boolean not null default false);

do $$ declare t text; begin
  foreach t in array array['npd_projects','npd_briefs','npd_ingredients','npd_formulas','npd_formula_items','npd_trials','npd_trial_evals','npd_gates','npd_stability_plans','npd_stability_checkpoints','npd_notes','npd_reference'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create trigger %I before insert or update on public.%I for each row execute function public.npd_stamp()', t||'_stamp', t);
  end loop;
  -- projects: confidential ones only for owners and the people named in shared_with
  execute 'create policy npd_projects_read on public.npd_projects for select using (public.npd_can_see(id))';
  execute 'create policy npd_projects_ins on public.npd_projects for insert with check (public.hub_can_npd_edit())';
  execute 'create policy npd_projects_upd on public.npd_projects for update using (public.hub_can_npd_edit() and public.npd_can_see(id)) with check (public.hub_can_npd_edit())';
  execute 'create policy npd_projects_del on public.npd_projects for delete using (public.hub_is_owner())';
  -- everything that belongs to a project follows the project
  foreach t in array array['npd_formulas','npd_formula_items','npd_trials','npd_trial_evals','npd_gates','npd_stability_plans','npd_stability_checkpoints','npd_notes'] loop
    execute format('create policy %I on public.%I for select using (public.npd_can_see(project_id))', t||'_read', t);
    execute format('create policy %I on public.%I for insert with check (public.hub_can_npd_edit() and public.npd_can_see(project_id))', t||'_ins', t);
    execute format('create policy %I on public.%I for update using (public.hub_can_npd_edit() and public.npd_can_see(project_id)) with check (public.hub_can_npd_edit() and public.npd_can_see(project_id))', t||'_upd', t);
    execute format('create policy %I on public.%I for delete using (public.hub_can_npd_edit() and public.npd_can_see(project_id))', t||'_del', t);
  end loop;
  execute 'create policy npd_briefs_read on public.npd_briefs for select using (public.npd_can_see(project_id))';
  execute 'create policy npd_briefs_ins on public.npd_briefs for insert with check (public.hub_can_npd_edit() and public.npd_can_see(project_id))';
  execute 'create policy npd_briefs_upd on public.npd_briefs for update using (public.hub_can_npd_edit() and public.npd_can_see(project_id)) with check (public.hub_can_npd_edit() and public.npd_can_see(project_id))';
  foreach t in array array['npd_ingredients','npd_reference'] loop
    execute format('create policy %I on public.%I for select using (public.hub_can_npd())', t||'_read', t);
    execute format('create policy %I on public.%I for insert with check (public.hub_can_npd_edit())', t||'_ins', t);
    execute format('create policy %I on public.%I for update using (public.hub_can_npd_edit()) with check (public.hub_can_npd_edit())', t||'_upd', t);
  end loop;
end $$;
alter publication supabase_realtime add table public.npd_projects, public.npd_formulas, public.npd_formula_items, public.npd_trials, public.npd_notes, public.npd_ingredients, public.npd_briefs;
