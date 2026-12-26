import { stateOf, STATE_LABEL, fmtD } from "./qc.js";
import { likeness } from "./prodLog.js";
// Traceability: what is missing in the chain of a batch, the lots offered while dispensing, and the Excel rows of a recall list.
const key = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "").replace(/^([a-z]*)0+(?=[0-9])/, "$1");   // same rule as hub_norm_batch
const parts = (s) => [String(s ?? ""), ...String(s ?? "").split(/[,;&+\n]/)].map(key).filter(Boolean);
export const qcState = (q, stage) => (q ? stateOf({ ...q, stage: q.stage || stage }) : null);
export const releasedOn = (q) => q?.final_release_date || [q?.qc_release_date, q?.micro_release_date].filter(Boolean).sort().pop() || null;

// [{level: "bad" | "warn" | "info", text}]
export function gaps(t) {
  const out = [], add = (level, text) => out.push({ level, text }), m = t.made;
  if (!m) add("warn", "This batch was not planned in Production, so its raw material lots are not recorded.");
  else {
    if (m.status === "done" && m.dispensed < m.ingredients) add("warn", `${m.ingredients - m.dispensed} of ${m.ingredients} raw materials were never ticked as dispensed.`);
    if (m.no_lot > 0) add("warn", `${m.no_lot} raw material${m.no_lot > 1 ? "s have" : " has"} no lot number (water is not counted).`);
    for (const r of t.raw || []) for (const q of r.qc || []) { const s = qcState(q, "raw"); if (s !== "released") add(s === "rejected" ? "bad" : "warn", `${r.ingredient}, lot ${r.lot}: ${STATE_LABEL[s]} in QC Release.`); }
    if (m.is_bulk && m.status === "done") { const s = qcState(t.bulk_qc, "bulk"); if (s !== "released") add(s === "rejected" ? "bad" : "warn", `Bulk ${m.bulk_no}: ${s ? STATE_LABEL[s] : "no QC entry"}.`); }
  }
  for (const b of t.batches || []) {
    if (b.status !== "made") continue;
    const s = qcState(b.qc, "fp"), rel = s === "released" ? releasedOn(b.qc) : null, sent = (t.orders || []).filter((o) => o.batch_id === b.id).flatMap((o) => o.sent.map((x) => x.date)).filter(Boolean).sort();
    if (sent.length && s !== "released") add("bad", `${b.batch_no}: sent on ${fmtD(sent[0])}, but the finished pack is not released (${s ? STATE_LABEL[s] : "no QC entry"}).`);
    else if (sent.length && rel && sent[0] < rel) add("bad", `${b.batch_no}: sent on ${fmtD(sent[0])}, before its release on ${fmtD(rel)}.`);
    if (!(t.orders || []).some((o) => o.batch_id === b.id) && !(t.exports || []).some((e) => e.batch_no === b.batch_no)) add("warn", `${b.batch_no}: no order or export shipment is linked, so where it went is not recorded.`);
  }
  return out;
}

const plain = (s) => key(String(s ?? "").replace(/\b(IP|BP|USP|EP|IH|NF)\b\.?\s*\d*/gi, ""));
// lots of QC Release that belong to this raw material, newest first
export function lotsFor(name, lots, n = 8) {
  const k = plain(name); if (k.length < 3) return [];
  return lots.filter((l) => { const x = plain(l.item); return x.length >= 3 && (x === k || (Math.min(x.length, k.length) >= 5 && (x.includes(k) || k.includes(x))) || likeness(x, k) >= 0.75); }).slice(0, n);
}
// a lot that QC has not released: a warning, never a stop
export function lotWarning(text, name, lots) {
  const want = new Set(parts(text)); if (!want.size) return "";
  const mine = lotsFor(name, lots, 50).filter((l) => want.has(key(l.lot))); if (!mine.length) return "";
  const bad = mine.map((l) => [l, qcState(l, "raw")]).filter(([, s]) => s !== "released");
  return bad.length && !mine.some((l) => qcState(l, "raw") === "released") ? `Lot ${bad[0][0].lot}: ${STATE_LABEL[bad[0][1]]} in QC Release` : "";
}
const mon = (d) => (d ? `${d.slice(5, 7)}/${d.slice(0, 4)}` : "");
export function recallCsv(r) {
  const head = ["Certain or possible", "Company", "Batch no.", "Bulk no.", "Product", "Mfg", "Stage", "Raw material", "Pieces made", "Party", "Order", "Order date", "Sent on", "Cases", "Units", "Transporter", "LR no."]; const out = [head];
  for (const b of r.batches) {
    const a = [b.certain ? "Lot recorded" : "Possible: no lot was written", b.firm, b.batch_no, b.bulk_no, b.product, mon(b.mfg), b.status === "made" ? "Made" : "Planned", b.ingredient, b.pieces];
    if (!b.orders?.length) out.push([...a, "", "No order linked", "", "", "", "", "", ""]);
    for (const o of b.orders || []) for (const s of o.sent.length ? o.sent : [{}]) out.push([...a, o.party, `${o.brand} ${o.pack || ""}`.trim(), fmtD(o.order_date), s.date ? fmtD(s.date) : "Not sent yet", s.cases, s.units, s.transporter, s.lr]);
  }
  return out;
}
const r3 = (n) => Math.round(n * 1000) / 1000;
export function bulkYield(b) { const made = Number(b.made) || 0, bal = r3(made - b.filled - b.samples - b.loss); return { balance: bal, pct: made > 0 ? Math.round((1000 * b.filled) / made) / 10 : null, lossPct: made > 0 ? Math.round((1000 * b.loss) / made) / 10 : null }; }
export function yieldTotals(list) { const s = { made: 0, filled: 0, samples: 0, loss: 0 }; for (const b of list) for (const k of Object.keys(s)) s[k] = r3(s[k] + (Number(b[k]) || 0)); return { ...s, ...bulkYield(s) }; }
