-- NPD formula screen: target pH range per formula version; trial batch sheet: which lines are weighed (and the actual grams).
alter table public.npd_formulas add column if not exists ph_min numeric, add column if not exists ph_max numeric;
alter table public.npd_trials add column if not exists weighed jsonb not null default '{}'::jsonb;   -- { "<formula item id>": { "w": true, "actual": 12.3 } }
