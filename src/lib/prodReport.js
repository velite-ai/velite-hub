// Plan versus actual for production. Cancelled batches are counted apart and left out of the plan total.
export const REASONS = { breakdown: "Machine breakdown", power_cut: "Power cut", waiting_material: "Waiting for material", waiting_qc: "Waiting for QC", cleaning: "Cleaning / changeover", no_manpower: "No manpower", other: "Other" };
const r1 = (n) => Math.round(n * 10) / 10;
export function summarise(rows) {
  const keys = ["ground", "first", "second"]; const out = {};
  for (const k of [...keys, "all"]) out[k] = { batches: 0, done: 0, running: 0, notStarted: 0, cancelled: 0, plannedKg: 0, doneKg: 0, outputKg: 0, downtime: 0 };
  for (const r of rows || []) for (const k of [r.floor, "all"]) {
    const s = out[k]; if (!s) continue;
    if (r.status === "cancelled") { s.cancelled++; continue; }
    s.batches++; s.plannedKg += Number(r.planned_kg) || 0; s.downtime += Number(r.downtime_min) || 0;
    if (r.status === "done") { s.done++; s.doneKg += Number(r.planned_kg) || 0; s.outputKg += Number(r.output_kg) || 0; }
    else if (r.status === "in_progress") s.running++; else s.notStarted++;
  }
  for (const s of Object.values(out)) { s.plannedKg = r1(s.plannedKg); s.outputKg = r1(s.outputKg); s.doneKg = r1(s.doneKg); s.donePct = s.batches ? Math.round(100 * s.done / s.batches) : null; s.yieldPct = s.doneKg > 0 && s.outputKg > 0 ? r1(100 * s.outputKg / s.doneKg) : null; }
  return out;
}
export const rowVariance = (r) => (r.status === "done" && r.output_kg != null ? r1(Number(r.output_kg) - Number(r.planned_kg)) : null);
export function downtimeByReason(list) { const m = {}; for (const d of list || []) m[d.reason] = (m[d.reason] || 0) + d.minutes; return Object.entries(m).sort((a, b) => b[1] - a[1]); }
export const hm = (min) => (min >= 60 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${min} min`);
