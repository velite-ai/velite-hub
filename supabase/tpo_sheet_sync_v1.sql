-- Third-party orders: advance state, packing notes, expected date per packing line; Materials: printed / unprinted sub-head and proof stage.
alter table tpo_orders add column if not exists advance_state text check (advance_state in ('received','awaited','hold','na'));
alter table tpo_orders add column if not exists packing_notes text;
alter table tpo_packing add column if not exists expected_date date;
alter table hub_materials add column if not exists sub_head text check (sub_head in ('printed','unprinted'));
alter table hub_materials add column if not exists mat_type text;
alter table hub_materials add column if not exists proof_stage text check (proof_stage in ('checking','corrections'));
alter table hub_materials add column if not exists source text;
alter table hub_materials add column if not exists tpo_order_id uuid references tpo_orders(id) on delete set null;
update tpo_orders set advance_state='received' where advance_state is null and advance_received_date is not null;
create index if not exists hub_materials_sub_head_idx on hub_materials(list_type, sub_head);
