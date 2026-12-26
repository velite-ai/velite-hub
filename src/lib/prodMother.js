// Mother and child batches (Production): the bulk of a generic formula, and the brands filled from it. No database here.
import { parsePack } from "./batchCalc.js";

const n = (v) => (v === "" || v == null || !Number.isFinite(Number(v)) ? 0 : Number(v));
export const r3 = (v) => Math.round(v * 1000) / 1000;

// kg in one piece: "50G" = 0.05; "100ML" = 0.1 x density (1 when the density is not known, as in Batch Detail); null when the pack size cannot be read
export function kgPerPiece(pack, density) {
  const m = String(pack || "").match(/(\d+(?:\.\d+)?)\s*(kg|ltr|litre|liter|l)\b/i);
  const p = m ? { num: Number(m[1]) * 1000, unit: /kg/i.test(m[2]) ? "g" : "ml" } : parsePack(pack);
  if (!p || !(Number(p.num) > 0) || !p.unit) return null;
  return (Number(p.num) / 1000) * (p.unit === "ml" ? n(density) || 1 : 1);
}
export function piecesFromKg(kg, pack, density) { const k = kgPerPiece(pack, density); return k && n(kg) > 0 ? Math.floor(n(kg) / k + 1e-6) : null; }
export function kgFromPieces(pieces, pack, density) { const k = kgPerPiece(pack, density); return k && n(pieces) > 0 ? r3(n(pieces) * k) : null; }

// how the planned bulk is divided
export function division(batchKg, children) {
  const used = r3((children || []).filter((c) => c.status !== "cancelled").reduce((s, c) => s + n(c.kg), 0)), left = r3(n(batchKg) - used);
  return { used, left, over: left < 0 };
}

// bulk made = filled + samples + loss + balance; null until the bulk is finished
export function yieldOf(m) {
  if (m.actual_kg == null) return null;
  const made = n(m.actual_kg), filled = r3((m.children || []).filter((c) => c.status === "filled").reduce((s, c) => s + n(c.bulk_kg), 0));
  const balance = r3(made - filled - n(m.samples_kg) - n(m.loss_kg));
  return { made, filled, samples: n(m.samples_kg), loss: n(m.loss_kg), balance, pct: made > 0 ? Math.round((filled / made) * 1000) / 10 : null };
}

const DAY = 86400000;
// Warnings only: nothing here stops anybody. bulkState = the QC state of the bulk ("released", "awaiting_qc", ... or null)
export function motherWarnings(m, bulkState, now = Date.now()) {
  const out = [], kids = (m.children || []).filter((c) => c.status !== "cancelled"), waiting = kids.filter((c) => c.status === "planned"), d = division(m.batch_kg, kids);
  const cap = n(m.machine?.capacity_kg);
  if (cap && m.status !== "done" && n(m.batch_kg) > cap) out.push(`${n(m.batch_kg)} kg is more than the capacity of ${m.machine.name} (${cap} kg)`);
  if (d.over && m.status !== "done") out.push(`The brands need ${d.used} kg, but the bulk is ${n(m.batch_kg)} kg`);
  if (m.firm_id === "VP" && m.mfg && m.series_year && +m.mfg.slice(0, 4) !== +m.series_year) out.push(`Number ${m.batch_no} belongs to ${m.series_year}, but the bulk is now made in ${m.mfg.slice(0, 4)}. VP numbers start again every year: cancel it and plan it again to get a ${m.mfg.slice(0, 4)} number`);
  const y = yieldOf(m);
  if (m.status === "done" && !m.closed_at) {
    if (y && y.balance < 0) out.push(`More bulk is recorded as used than was made (${r3(-y.balance)} kg too much): check the weights`);
    if (m.hold_days && m.finished_at && (waiting.length || (y && y.balance > 0))) {
      const age = Math.floor((now - new Date(m.finished_at).getTime()) / DAY);
      if (age > m.hold_days) out.push(`The bulk is ${age} days old; its holding time is ${m.hold_days} days`);
      else if (m.hold_days - age <= 2) out.push(`The holding time of the bulk ends in ${m.hold_days - age} day${m.hold_days - age === 1 ? "" : "s"}`);
    }
    if (bulkState === "rejected") out.push("QC has not approved this bulk");
    else if (bulkState === "hold") out.push("QC has put this bulk on hold");
    else if (bulkState !== "released" && kids.some((c) => c.status === "filled")) out.push("Brands are filled, but QC has not released the bulk yet");
  }
  return out;
}
