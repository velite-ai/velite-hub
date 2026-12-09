-- New order: trademark questions + status fetched from the Trademarks app (hub_ipr_third_party). Applied as migration tpo_orders_trademark_v1.
alter table tpo_orders add column if not exists tm_registered text check (tm_registered in ('Yes','No'));
alter table tpo_orders add column if not exists tm_affidavit_received text check (tm_affidavit_received in ('Yes','No'));
alter table tpo_orders add column if not exists tm_party_informed text check (tm_party_informed in ('Yes','No'));
alter table tpo_orders add column if not exists tm_reason text;
alter table tpo_orders add column if not exists tm_status text;
alter table tpo_orders add column if not exists tm_app_no text;
alter table tpo_orders add column if not exists tm_source_id uuid;
