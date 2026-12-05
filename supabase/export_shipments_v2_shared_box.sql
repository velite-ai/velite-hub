-- Export shipments: a line can be packed in the same box as the line above (e.g. two batches of one product filling one carton).
alter table public.exp_shipment_lines add column if not exists shares_box boolean not null default false;
