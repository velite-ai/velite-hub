-- Batch Detail: everyone who can edit batches gets the same Batch Detail as an owner
-- (Products tab + Delete). Before, adding products and deleting a batch needed IPR edit rights.
-- Delete is still a soft delete (deleted_at). Other IPR tables are unchanged.
drop policy if exists hub_products_add on public.hub_products;
create policy hub_products_add on public.hub_products for insert to authenticated
  with check (public.hub_can_edit_ipr() or public.hub_can_batch_edit());
drop policy if exists hub_products_edit on public.hub_products;
create policy hub_products_edit on public.hub_products for update to authenticated
  using (public.hub_can_edit_ipr() or public.hub_can_batch_edit())
  with check (public.hub_can_edit_ipr() or public.hub_can_batch_edit());
drop policy if exists hub_batches_edit on public.hub_batches;
create policy hub_batches_edit on public.hub_batches for update to authenticated
  using (public.hub_can_batch_edit())
  with check (public.hub_can_batch_edit());
