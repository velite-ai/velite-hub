-- Store report (Gurmeet Kaur, Digvijay): "Received" becomes lines (kind, material, quantity, unit) in place of number boxes; more ticks under "Done".
-- Only the form changes. Reports already sent keep their answers. Safe to run again.
update public.hub_report_templates t set updated_at = now(), spec = jsonb_set(t.spec, '{sections}', (
  select jsonb_agg(x.s order by x.n, x.k) from (
    select e.n, 0 k, case
      when e.s->>'id' = 'counts' then $j${"id": "received", "type": "lines", "label": "Received", "hint": "(one line for each material)", "source": "items", "placeholder": "Material name (pick or type)", "opt": {"label": "What was received?", "options": ["Packing material received", "Raw material received & tallied"]}, "optFirst": true, "byOpt": true, "remind": true, "units": ["pcs", "kg", "gm", "ltr", "roll"], "optUnit": {"Raw material received & tallied": "kg"}, "max": 30}$j$::jsonb
      when e.s->>'id' = 'checks' then jsonb_set(e.s, '{options}', (e.s->'options') || $j$["Purchase app entries completed", "Dispensing and sampling booth log sheets", "Temperature and humidity log", "Weighing balance log", "Differential pressure log", "BPR printed"]$j$::jsonb)
      else e.s end s
    from jsonb_array_elements(t.spec->'sections') with ordinality e(s, n)
    union all
    select e.n, 1, '{"id":"hubwork","type":"counts","label":"Hub work","items":[{"key":"tasks","label":"Hub tasks completed","auto":"tasks_done"}]}'::jsonb
    from jsonb_array_elements(t.spec->'sections') with ordinality e(s, n) where e.s->>'id' = 'checks'
  ) x))
where t.key = 'store' and not exists (select 1 from jsonb_array_elements(t.spec->'sections') e where e->>'id' = 'received');
