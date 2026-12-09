// Raw material needed for pending third-party orders, worked out from the BOM app's formulas (no wastage).
// A formula is for one batch: ingredient qty = kg per batch, packing qty = pieces per batch, batch_pcs = pieces per batch.
export const keyOf = (brand, pack) => `${String(brand ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "")}|${String(pack ?? "").toUpperCase().replace(/(\d)\s*(GMS?|GRAMS?)\b/g, "$1G").replace(/[^A-Z0-9]/g, "")}`;

// "3100 + 1434" is 4534; "1,000" is 1000; empty is 0
export function parseQty(s) {
  return String(s ?? "").split("+").reduce((t, part) => { const d = part.replace(/[^0-9]/g, ""); return t + (d ? Number(d) : 0); }, 0);
}

const STOP = new Set(["NEW", "FORMULA", "OLD", "THE", "OF", "WITH", "AND", "FOR", "COPY", "PROPOSED", "SAMPLE"]);
const SIZE = /^\d+(\.\d+)?(ML|G|GM|GMS|GRAM|KG|L)?$/;
export function tokens(s) {
  return String(s ?? "").toUpperCase().replace(/®|™/g, "").replace(/FACEWASH/g, "FACE WASH").replace(/\bFW\b/g, "FACE WASH")
    .replace(/[^A-Z0-9.]+/g, " ").split(" ").filter((t) => t && !STOP.has(t) && !SIZE.test(t) && t !== "SPF");
}
// "UV PRIME" and "UVPRIME", "NANO GEL" and "NANOGEL": join neighbouring words of one side when the other side has them as one word
export function reconcile(a, b) {
  const bs = new Set(b), out = [];
  for (let i = 0; i < a.length; i++) {
    if (i + 1 < a.length && !bs.has(a[i]) && bs.has(a[i] + a[i + 1])) { out.push(a[i] + a[i + 1]); i++; } else out.push(a[i]);
  }
  return out;
}
// formulas whose name or code contains what was typed (spaces and punctuation ignored); used by the formula search box
export const squash = (s) => String(s ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
export function findFormulas(q, formulas, n = 30) {
  const w = String(q ?? "").toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean); if (!w.length) return [];
  return formulas.filter((f) => { const h = squash(f.name + f.code); return w.every((x) => h.includes(x)); }).slice(0, n);
}
export const sizeOf = (s) => { const m = String(s ?? "").toUpperCase().replace(/O/g, "0").match(/(\d+(?:\.\d+)?)\s*(ML|GMS?|G|GRAM)/); return m ? Number(m[1]) : null; };

// Formulas that look like this order's product, best first. score 0..1 (word overlap, plus a bonus when the pack size agrees)
export function suggest(brand, pack, formulas, n = 5) {
  const aRaw = tokens(brand); if (!aRaw.length) return [];
  const sz = sizeOf(pack) ?? sizeOf(brand);
  const out = [];
  for (const f of formulas) {
    const bRaw = tokens(f.name); if (!bRaw.length) continue;
    const a = new Set(reconcile(aRaw, bRaw)), b = new Set(reconcile(bRaw, aRaw));
    let inter = 0; a.forEach((t) => { if (b.has(t)) inter++; });
    if (!inter) continue;
    const jac = inter / (a.size + b.size - inter);
    const fs = Number(f.fill_ml) || sizeOf(f.name);
    const sizeOk = sz != null && fs != null && Math.abs(sz - fs) < 0.01;
    const sizeBad = sz != null && fs != null && !sizeOk;
    out.push({ code: f.code, name: f.name, score: Math.max(0, Math.min(1, jac * 0.8 + (sizeOk ? 0.2 : 0) - (sizeBad ? 0.15 : 0))), sizeOk, validated: !!f.validated_at });
  }
  return out.sort((x, y) => y.score - x.score || Number(y.validated) - Number(x.validated)).slice(0, n);
}
// one product's best guess is safe to pre-select only when it is clearly ahead
export const confident = (s) => s.length > 0 && s[0].score >= 0.8 && s[0].sizeOk && (s.length === 1 || s[0].score - s[1].score >= 0.1);

// "RVH- 117", "RVH-117" and "rvh 117" are the same approval
export const normAp = (s) => String(s ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
// a formula's name without its pack size, so the same product in another size can be found
const baseKey = (name) => tokens(name).sort().join(" ");

// What the order's approval number says about the formula: the approval's linked formula, or its pack-size sibling.
// group.approvals = approval numbers on the group's orders; approvals = BOM approvals [{approval_no, formula_code, product_name}]
export function approvalHint(group, approvals, formulas) {
  const byNo = new Map(approvals.map((a) => [normAp(a.approval_no), a])), F = new Map(formulas.map((f) => [f.code, f]));
  const sz = sizeOf(group.pack) ?? sizeOf(group.brand);
  let first = null;
  for (const no of group.approvals || []) {
    const a = byNo.get(normAp(no)); if (!a) continue;
    const names = String(a.product_name ?? "").replace(/\s+/g, " ").trim();
    first = first || { approvalNo: a.approval_no, names, code: null };
    const linked = a.formula_code && F.get(a.formula_code); if (!linked) continue;
    const fs = (f) => Number(f.fill_ml) || sizeOf(f.name);
    if (sz != null && fs(linked) != null && Math.abs(fs(linked) - sz) < 0.01) return { approvalNo: a.approval_no, names, code: linked.code, name: linked.name, sizeOk: true };
    const sib = sz == null ? null : formulas.find((f) => baseKey(f.name) === baseKey(linked.name) && fs(f) != null && Math.abs(fs(f) - sz) < 0.01);
    if (sib) return { approvalNo: a.approval_no, names, code: sib.code, name: sib.name, sizeOk: true, via: linked.code };
    return { approvalNo: a.approval_no, names, code: linked.code, name: linked.name, sizeOk: sz == null };
  }
  return first;
}
// The chosen formula disagrees with what the approval says (a different product, or the right product in the wrong size)
export function disagrees(hint, chosenCode, formulas) {
  if (!hint?.code || !chosenCode || hint.code === chosenCode) return false;
  const c = formulas.find((f) => f.code === chosenCode), h = formulas.find((f) => f.code === hint.code);
  if (!c || !h) return false;
  return hint.sizeOk || baseKey(c.name) !== baseKey(h.name);
}

const r3 = (x) => Math.round(x * 1000) / 1000;

// lines: [{ key, brand, pack, qty, orders:[order ids] }] already grouped by product; map: product_key -> formula code
export function computeNeed(lines, map, formulas, rms, pms) {
  const F = new Map(formulas.map((f) => [f.code, f])), R = new Map(rms.map((x) => [x.id, x])), P = new Map(pms.map((x) => [x.id, x]));
  const products = [], skipped = [], rmT = new Map(), pmT = new Map();
  const add = (T, id, base, qty, full, line, f) => {
    const t = T.get(id) || { id, name: base?.name || id, unit: base?.unit, rate: Number(base?.current_rate) || 0, prorated: 0, full: 0, used: [], unvalidated: false };
    t.prorated += qty; t.full += full; t.used.push({ product: line.label, qty: r3(qty), full: r3(full), validated: !!f.validated_at });
    if (!f.validated_at) t.unvalidated = true; T.set(id, t);
  };
  for (const l of lines) {
    const f = F.get(map[l.key]);
    if (!f) { skipped.push({ ...l, reason: map[l.key] ? "Formula not found in the BOM copy" : "No formula chosen" }); continue; }
    if (!l.qty) { skipped.push({ ...l, reason: "No quantity on the order" }); continue; }
    const pcs = Number(f.batch_pcs) || 0;
    if (!pcs) { skipped.push({ ...l, reason: "The formula has no batch size in pieces" }); continue; }
    const share = l.qty / pcs, batches = Math.ceil(l.qty / pcs - 1e-9);
    products.push({ ...l, code: f.code, formulaName: f.name, validated: !!f.validated_at, batchPcs: pcs, batchKg: Number(f.batch_kg) || 100, share: r3(share), batches });
    (f.ingredients || []).forEach((i) => add(rmT, i.id, R.get(i.id) && { ...R.get(i.id), unit: "kg" }, Number(i.qty) * share, Number(i.qty) * batches, l, f));
    (f.packing || []).forEach((i) => { if (i.pmId) add(pmT, i.pmId, P.get(i.pmId), Number(i.qty) * share, Number(i.qty) * batches, l, f); });
  }
  const fin = (T) => [...T.values()].map((t) => ({ ...t, prorated: r3(t.prorated), full: r3(t.full), cost: Math.round(t.prorated * t.rate), fullCost: Math.round(t.full * t.rate) })).sort((a, b) => a.name.localeCompare(b.name));
  const rm = fin(rmT), pm = fin(pmT);
  return { products, skipped, rm, pm, rmCost: rm.reduce((s, x) => s + x.cost, 0), pmCost: pm.reduce((s, x) => s + x.cost, 0), rmFullCost: rm.reduce((s, x) => s + x.fullCost, 0), pmFullCost: pm.reduce((s, x) => s + x.fullCost, 0), unvalidated: products.filter((p) => !p.validated).length };
}

// Group open orders by product (brand + pack size); "label" is how the product is shown
export function groupOrders(orders) {
  const m = new Map();
  for (const o of orders) {
    const key = keyOf(o.brand_name, o.pack_size);
    const g = m.get(key) || { key, brand: String(o.brand_name ?? "").trim(), pack: o.pack_size || "", label: `${String(o.brand_name ?? "").trim()}${o.pack_size ? " · " + o.pack_size : ""}`, qty: 0, orders: [], noQty: 0, approvals: [] };
    const ap = String(o.retention_approval_number ?? "").trim(); if (ap && !g.approvals.includes(ap)) g.approvals.push(ap);
    const q = parseQty(o.order_qty); g.qty += q; if (!q) g.noQty++; g.orders.push(o.id); m.set(key, g);
  }
  return [...m.values()].sort((a, b) => a.label.localeCompare(b.label));
}
