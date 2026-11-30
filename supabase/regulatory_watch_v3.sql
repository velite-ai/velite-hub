-- Regulatory watch, phase C: DGFT foreign-trade sources and the other tax / labour / environment sources listed as "check manually". Already applied.
-- (see the migrations regulatory_watch_v3_sources and regulatory_watch_v3_ai_switch)
alter table public.hub_reg_settings add column if not exists ai_enabled boolean not null default false;   -- AI draft button is hidden unless an owner switches this on
-- sources added: dgft_notifications, dgft_public_notices, dgft_circulars, dgft_trade_notices (readable) and gst, income_tax, epfo, esic, labour, meity, cpcb (not readable, inactive, with the reason)
