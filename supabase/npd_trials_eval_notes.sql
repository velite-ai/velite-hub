-- NPD trials: evaluation notes (general observations, test conditions, additional remarks)
alter table public.npd_trials add column if not exists eval_observations text, add column if not exists eval_conditions text, add column if not exists eval_remarks text;
