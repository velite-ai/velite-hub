import { groupLines } from "./prodPhases.js";
import { runs } from "./prodSop.js";

// Production batch sheet rules (no database): ticks, final readings, the pH check and the printable batch record.

// "ok" inside the allowed pH range, "out" outside it, null when there is nothing to compare (no reading or no range).
export function phState(ph, min, max) {
  if (ph == null || ph === "" || min == null || max == null) return null;
  const v = Number(ph);
  if (!Number.isFinite(v)) return null;
  return v < Number(min) || v > Number(max) ? "out" : "ok";
}

// How many ingredient lines still lack the store's tick or the chemist's tick.
export function tickProgress(lines) {
  const list = lines || [];
  const dispensed = list.filter((l) => l.dispensed_at).length;
  const added = list.filter((l) => l.added_at).length;
  const missing = list.filter((l) => !l.dispensed_at || !l.added_at).length;
  return { total: list.length, dispensed, added, missing };
}

const num = (v) => (v === "" || v == null ? null : Number(v));

// Checks the Finish-batch form. Room temperature, humidity and final pH are needed; batch temperature and actual kg are optional (kg is needed for a bulk that brands are filled from).
// Returns { ok, error, values } where values are numbers ready for the database.
export function checkFinish(f, missing, needKg = false) {
  const room = num(f.room), hum = num(f.humidity), ph = num(f.ph), bt = num(f.batchTemp), kg = num(f.actualKg);
  if (room == null || !Number.isFinite(room) || room < -10 || room > 60) return { ok: false, error: "Enter the room temperature (°C)" };
  if (hum == null || !Number.isFinite(hum) || hum < 0 || hum > 100) return { ok: false, error: "Enter the humidity (0 to 100 %)" };
  if (ph == null || !Number.isFinite(ph) || ph < 0 || ph > 14) return { ok: false, error: "Enter the final pH (0 to 14)" };
  if (bt != null && (!Number.isFinite(bt) || bt < -10 || bt > 150)) return { ok: false, error: "Check the batch temperature" };
  if (kg != null && (!Number.isFinite(kg) || kg <= 0)) return { ok: false, error: "Check the actual kg" };
  if (needKg && kg == null) return { ok: false, error: "Enter the actual quantity made (kg): the brands are filled from it" };
  if (missing > 0 && !String(f.reason || "").trim()) return { ok: false, error: `${missing} ingredient(s) are not ticked. Tick them, or write the reason` };
  return { ok: true, values: { room, humidity: hum, ph, batchTemp: bt, actualKg: kg, reason: String(f.reason || "").trim() || null } };
}

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const when = (t) => (t ? new Date(t).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", hour12: false }) : "");

// The printable batch record (owners only): checklists, readings and notes. Every value is escaped.
export function recordHtml(b) {
  const ph = phState(b.final_ph, b.ph_min, b.ph_max);
  const tp = tickProgress(b.lines);
  const row = (l) => `<tr><td>${esc(l.sr)}</td><td>${esc(l.ingredient)}${l.portion ? `<br><span class="small">part of ${esc(l.total)} kg in all</span>` : ""}</td><td>${esc(l.rm_id || "")}</td><td class="r">${esc(l.qty)}</td>`
    + `<td>${l.dispensed_at ? `${esc(l.dispensed_by)}<br>${esc(when(l.dispensed_at))}${l.dispensed_kg != null ? `<br>${esc(l.dispensed_kg)} kg` : ""}${l.lot ? `<br>Lot ${esc(l.lot)}` : ""}` : "—"}</td>`
    + `<td>${l.added_at ? `${esc(l.added_by)}<br>${esc(when(l.added_at))}` : "—"}</td></tr>`;
  const rows = groupLines(b.lines, b.phases).map((g) => (g.name != null ? `<tr><th colspan="6" style="background:#eee">${g.id ? "Phase " + esc(g.id) + " — " : ""}${esc(g.name)}${g.note ? " · " + esc(g.note) : ""}</th></tr>` : "") + g.lines.map(row).join("")).join("");
  const notes = (b.entries || []).filter((e) => e.entry?.type === "note").map((e) => `<li>${esc(when(e.at))} · ${esc(e.by_name)} · ${esc(e.entry.text)}</li>`).join("");
  const reading = (label, v, unit) => `<tr><th>${label}</th><td>${v == null ? "—" : esc(v) + (unit || "")}</td></tr>`;
  return `<!doctype html><html><head><meta charset="utf-8"><title>Batch record ${esc(b.batch_no || b.name)}</title>
<style>body{font:12px Arial,sans-serif;margin:18mm 14mm}h1{font-size:18px;margin:0 0 4px}table{border-collapse:collapse;width:100%;margin:8px 0}td,th{border:1px solid #888;padding:4px 6px;text-align:left;vertical-align:top}td.r{text-align:right}.warn{color:#b45309;font-weight:bold}.small{color:#555}</style></head><body>
<h1>Batch record — ${esc(b.name)}${b.kind === "third_party" && b.party_name ? " (" + esc(b.party_name) + ")" : ""}</h1>
<div class="small">${b.batch_no ? "Batch no. " + esc(b.batch_no) + " · " : ""}${esc(b.batch_kg)} kg · formula v${esc(b.version)} · planned ${esc(b.plan_date)} · status ${esc(String(b.status).replace("_", " "))}<br>Chemist: ${esc(b.operator_name || "—")} · started ${esc(when(b.started_at) || "—")} · finished ${esc(when(b.finished_at) || "—")}${b.done_by_name ? " by " + esc(b.done_by_name) : ""}</div>
<table><thead><tr><th>#</th><th>Ingredient</th><th>BOM</th><th>Required (kg)</th><th>Dispensed (store)</th><th>Added to batch</th></tr></thead><tbody>${rows}</tbody></table>
<div class="small">Dispensed ${tp.dispensed} of ${tp.total} · added ${tp.added} of ${tp.total}</div>
${b.done_exceptions ? `<p class="warn">Finished with ingredients not ticked: ${esc(b.done_exceptions)}</p>` : ""}
<table style="width:auto"><tbody>${reading("Final pH", b.final_ph)}${b.ph_min != null ? reading("Allowed pH range", `${b.ph_min} – ${b.ph_max}`) : ""}${reading("Batch temperature", b.batch_temp, " °C")}${reading("Room temperature", b.room_temp, " °C")}${reading("Humidity", b.humidity, " %")}${reading("Actual quantity made", b.actual_kg, " kg")}</tbody></table>
${ph === "out" ? `<p class="warn">Final pH is outside the allowed range.</p>` : ""}
${b.sop ? `<h3>SOP (revision ${esc(b.sop.revision)}${b.sop.approved_by ? ", approved by " + esc(b.sop.approved_by) : ""})</h3>` + runs(b.sop.steps, b.phases).map((r) => `<p><b>${r.phase ? "Phase " + esc(r.phase) + " — " + esc(r.name) : "General"}</b></p><ol start="${esc(r.steps[0].n)}">` + r.steps.map((s) => `<li>${esc(s.text)}${s.done_at ? ` <span class="small">✓ ${esc(s.done_by)}</span>` : ""}</li>`).join("") + `</ol>`).join("") : ""}
<h3>Notes / observations</h3>${notes ? `<ul>${notes}</ul>` : `<p class="small">None.</p>`}
</body></html>`;
}
