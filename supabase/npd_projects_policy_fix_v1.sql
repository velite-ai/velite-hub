-- New NPD projects could not be created: the insert asks for the new row back (.select()), and the read policy
-- looked the row up through a function (npd_can_see) that cannot see a row added in the same statement.
-- The policies now test the row's own columns. Applied 16 Dec 2026.
drop policy if exists npd_projects_read on npd_projects;
create policy npd_projects_read on npd_projects for select using (hub_can_npd() and (not confidential or hub_is_owner() or auth.uid() = any (shared_with)));
drop policy if exists npd_projects_upd on npd_projects;
create policy npd_projects_upd on npd_projects for update using (hub_can_npd_edit() and hub_can_npd() and (not confidential or hub_is_owner() or auth.uid() = any (shared_with))) with check (hub_can_npd_edit());
