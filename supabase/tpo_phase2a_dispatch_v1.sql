-- Third-party orders, phase 2a (Dec 2026): how the goods went (transporter, LR number, tracking link) and proof of delivery.
alter table public.tpo_orders add column if not exists transporter text;
alter table public.tpo_orders add column if not exists lr_no text;
alter table public.tpo_orders add column if not exists tracking_url text;
alter table public.tpo_orders add column if not exists delivered_date date;
alter table public.tpo_orders add column if not exists proof_path text;   -- object path inside the private tpo-proofs bucket: <order id>/<file>

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('tpo-proofs', 'tpo-proofs', false, 8388608, array['image/jpeg','image/png','image/webp','application/pdf'])
on conflict (id) do nothing;
create policy tpo_proofs_read on storage.objects for select using (bucket_id = 'tpo-proofs' and public.hub_can_tpo());
create policy tpo_proofs_write on storage.objects for insert with check (bucket_id = 'tpo-proofs' and public.hub_can_tpo());
create policy tpo_proofs_delete on storage.objects for delete using (bucket_id = 'tpo-proofs' and public.hub_is_owner());
