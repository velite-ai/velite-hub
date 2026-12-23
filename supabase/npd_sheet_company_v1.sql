-- NPD: the company name printed on a project's Formula Sheet and Trial Batch Sheet (chosen beside the PDF buttons, remembered for the project).
alter table public.npd_projects add column if not exists sheet_company text not null default 'Velite Healthcare';
alter table public.npd_projects drop constraint if exists npd_projects_sheet_company_ck;
alter table public.npd_projects add constraint npd_projects_sheet_company_ck check (sheet_company in ('Velite Healthcare', 'Velite Pharmaceuticals'));
