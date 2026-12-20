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

// Packing: bulk used compared with what the filled pieces should hold (ml is taken as 1 g; an estimate).
export function packReconcile(job, entries) {
  const sum = (k) => (entries || []).filter((e) => e.kind === k).reduce((a, e) => a + Number(e.qty || 0), 0);
  const leftoverE = (entries || []).filter((e) => e.kind === "leftover_kg");
  const filled = sum("filled"), packed = sum("packed"), rejected = sum("rejected");
  const leftover = leftoverE.length ? Number(leftoverE[leftoverE.length - 1].qty) : null;
  const bulk = job.bulk_kg != null ? Number(job.bulk_kg) : null;
  const used = bulk != null && leftover != null ? r1(bulk - leftover) : null;
  const expected = job.unit_size ? r1(filled * Number(job.unit_size) / 1000) : null;
  const loss = used != null && expected != null ? r1(used - expected) : null;
  return { filled, packed, rejected, leftover, used, expected, loss, lossPct: loss != null && used > 0 ? r1(100 * loss / used) : null, pctTarget: job.target_pcs ? Math.round(100 * packed / job.target_pcs) : null };
}

// Packing plan vs actual (cancelled jobs are counted apart and left out of the target).
export function summarisePack(rows) {
  const s = { jobs: 0, done: 0, cancelled: 0, target: 0, filled: 0, packed: 0, rejected: 0 };
  for (const r of rows || []) { if (r.status === "cancelled") { s.cancelled++; continue; } s.jobs++; if (r.status === "done") s.done++; s.target += Number(r.target_pcs) || 0; s.filled += Number(r.filled) || 0; s.packed += Number(r.packed) || 0; s.rejected += Number(r.rejected) || 0; }
  s.packedPct = s.target ? Math.round(100 * s.packed / s.target) : null; s.rejectPct = s.filled ? r1(100 * s.rejected / s.filled) : null;
  return s;
}
