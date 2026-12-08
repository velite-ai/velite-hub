// NPD (new product development): stages, the formula rules and the "stuck" rule. Pure functions, no database access.
export const STAGES = [
  { k: "idea", label: "Idea", hint: "Idea intake and feasibility" },
  { k: "formulating", label: "Formulating", hint: "Formula development" },
  { k: "trials", label: "Trials", hint: "Lab trials and results" },
  { k: "checks", label: "Checks", hint: "Validation, stability, packaging" },
  { k: "launch", label: "Launch ready", hint: "Approved and ready" },
];
export const STAGE_LABEL = Object.fromEntries(STAGES.map((s) => [s.k, s.label]));
export const STAGE_FROM_OLD = { idea_intake: "idea", feasibility: "idea", formulation: "formulating", formula_development: "formulating", validation: "checks", packaging_development: "checks", launch_readiness: "launch" };
export const stageOfOld = (s) => STAGE_FROM_OLD[s] || "idea";
export const OPEN_STATUSES = ["active", "proposed", "on_hold", ""];
export const isLive = (p) => !p.deleted_at && OPEN_STATUSES.includes(p.status || "");
export const TYPE_LABEL = { third_party: "Third-party", internal: "Internal", new_product: "New product" };

const days = (a, b) => Math.round((Date.parse(b.slice(0, 10)) - Date.parse(a.slice(0, 10))) / 86400000);
// The last day anything happened on a project: the project itself, its formulas, trials or notes
export function lastTouched(project, extra = []) {
  return [project.updated_at, ...extra].filter(Boolean).map((x) => String(x).slice(0, 10)).sort().pop() || null;
}
export const STUCK_DAYS = 30;
export function idleDays(project, extra, today) { const t = lastTouched(project, extra); return t ? Math.max(0, days(t, today)) : null; }
export const isStuck = (project, extra, today, limit = STUCK_DAYS) => isLive(project) && project.status !== "on_hold" && (idleDays(project, extra, today) ?? 0) > limit;

// Formula: the total must be 100%
export const r2 = (n) => Math.round((Number(n) || 0) * 100 + 1e-9) / 100;
export function formulaTotal(lines) { return r2(lines.reduce((s, l) => s + (Number(l.percentage) || 0), 0)); }
export function totalState(total) { const d = r2(total - 100); return d === 0 ? "ok" : d > 0 ? "high" : "low"; }
export const totalText = (total) => { const s = totalState(total); return s === "ok" ? "Total 100.00%" : s === "high" ? `Total ${total.toFixed(2)}%: ${(total - 100).toFixed(2)}% too much` : `Total ${total.toFixed(2)}%: ${(100 - total).toFixed(2)}% short`; };
// Ingredient used outside its usual range (when the library knows the range)
export function usageWarning(line, ing) {
  const p = Number(line.percentage); if (!ing || !(p > 0)) return null;
  if (ing.usage_max != null && p > Number(ing.usage_max)) return `${line.ingredient_name || ing.inci_name}: ${p}% is above the usual maximum of ${ing.usage_max}%`;
  if (ing.usage_min != null && p < Number(ing.usage_min) && Number(ing.usage_min) > 0) return `${line.ingredient_name || ing.inci_name}: ${p}% is below the usual minimum of ${ing.usage_min}%`;
  return null;
}
// Batch sheet: grams (or ml) of each line for a batch of `size` kg (1 kg = 1000 g)
export function batchSheet(lines, sizeKg) { const kg = Number(sizeKg) || 0; return lines.map((l) => ({ ...l, grams: Math.round(((Number(l.percentage) || 0) / 100) * kg * 1000 * 100) / 100 })); }
export const nextVersion = (formulas) => (formulas.reduce((m, f) => Math.max(m, Number(f.version_number) || 0), 0) || 0) + 1;
export const latestFormula = (formulas) => formulas.slice().sort((a, b) => (Number(b.version_number) || 0) - (Number(a.version_number) || 0))[0] || null;
// A trial's state in plain words
export function trialState(t) {
  const d = String(t.decision || t.trial_status || "").toLowerCase();
  if (d.includes("reject")) return { key: "rejected", label: "Rejected" };
  if (d.includes("pass") || d.includes("approv") || d === "approved") return { key: "pass", label: "Passed" };
  if (d.includes("modif") || d.includes("change") || d.includes("revise")) return { key: "change", label: "Change formula" };
  return { key: "open", label: "Waiting for result" };
}
