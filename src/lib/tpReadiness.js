// Material readiness of open third-party orders.
// Packing: the order's own packing list is what counts. Each item is an item of the Purchase app, whose live stock is compared with the quantity needed; the BOM does not decide it.
// When two orders need the same item, stock goes to manual reservations first, then to the oldest order first.
// Raw material: the need comes from the formula (estimate, no wastage) and is only shown; its stock is not entered yet, so it never makes an order ready or short.
import { keyOf } from "./bomNeed.js";
import { qtyOf } from "./tpOrders.js";
import { kindOf } from "./tpOrderFlow.js";

export const orderQty = (o) => qtyOf(o.order_qty) || Number(o.qty) || 0;
const r3 = (x) => Math.round(x * 1000) / 1000;
const dateOf = (o) => o.actual_order_date || o.order_date || "9999-12-31";
const byAge = (a, b) => (dateOf(a) < dateOf(b) ? -1 : dateOf(a) > dateOf(b) ? 1 : String(a.created_at || "").localeCompare(String(b.created_at || "")) || String(a.id).localeCompare(String(b.id)));

const nameKey = (x) => String(x ?? "").trim().toUpperCase();
// the active Purchase items by name
export function purchaseByName(materials) { const m = new Map(); for (const x of materials || []) if (x.purchase_key && x.is_active !== false) m.set(nameKey(x.material_name), x); return m; }
const printKind = (m) => (String(m.print_kind || "").toLowerCase() === "printed" ? "printed" : String(m.print_kind || "").toLowerCase() === "unprinted" ? "unprinted" : kindOf(m.material_name));

// Packing lines plus the items that are reserved for an order but are missing from its list (they were taken off the list although the order needs them).
// Such a line has no id, _reserved: true, and asks for the order's quantity (the reserved quantity when the order has none).
export function withReserved(packing, reserves, materials, orders) {
  const has = new Set((packing || []).map((p) => `${p.order_id}|${nameKey(p.item_type)}`));
  const M = new Map((materials || []).filter((m) => m.purchase_key).map((m) => [m.purchase_key, m])), O = new Map((orders || []).map((o) => [o.id, o])), add = [];
  for (const r of reserves || []) {
    const m = M.get(r.purchase_key), o = O.get(r.order_id); if (!m || !o || has.has(`${r.order_id}|${nameKey(m.material_name)}`)) continue;
    add.push({ id: null, key: `r|${r.order_id}|${r.purchase_key}`, order_id: r.order_id, item_type: m.material_name, kind: printKind(m), by_party: false, required_qty: orderQty(o) || Number(r.qty) || 0, available_qty: 0, remarks: null, expected_date: null, _reserved: true });
  }
  return add.length ? [...(packing || []), ...add] : packing || [];
}

// ctx: { formulas, map (product_key -> formula code), packing (packing lines, see withReserved), materials (tpo_packing_materials), reserves (tpo_pm_reserve), stages (tpo_order_stages), rms (bom_raw_materials) }
// returns Map(orderId -> { status: "ready"|"short"|"cannot", qty, lines, reasons, raw, rawWhy, packingDone })
// a line: { ref, name, material, key (Purchase), need, stock, reserved, allocated, short, state: "ok" | "party" | "nolink" (not a Purchase item) | "noqty" }
export function computeReadiness(orders, ctx) {
  const F = new Map((ctx.formulas || []).map((f) => [f.code, f])), byName = purchaseByName(ctx.materials);
  const RN = new Map((ctx.rms || []).map((r) => [r.id, r.name]));
  const packDone = new Set((ctx.stages || []).filter((s) => s.stage === "packing" && s.done_date).map((s) => s.order_id));
  const linesOf = new Map(); for (const p of ctx.packing || []) if (nameKey(p.item_type)) (linesOf.get(p.order_id) || linesOf.set(p.order_id, []).get(p.order_id)).push(p);
  const out = new Map(), byKey = new Map();
  for (const o of orders) {
    const res = { status: "ready", qty: orderQty(o), lines: [], reasons: [], raw: [], rawWhy: "", packingDone: packDone.has(o.id) };
    out.set(o.id, res);
    const code = (ctx.map || {})[keyOf(o.brand_name, o.pack_size)], f = F.get(code), pcs = Number(f?.batch_pcs) || 0;
    if (!f) res.rawWhy = code ? "Formula not found in the BOM copy" : "No formula chosen (Product Master)";
    else if (!res.qty) res.rawWhy = "No quantity on the order";
    else if (!pcs) res.rawWhy = "The formula has no batch size in pieces";
    else { res.formula = f.code; (f.ingredients || []).forEach((i) => res.raw.push({ id: i.id, name: RN.get(i.id) || i.id, kg: r3((Number(i.qty) * res.qty) / pcs) })); }
    if (res.packingDone) continue; // the packing material has been issued for this order: nothing more to compare
    (linesOf.get(o.id) || []).forEach((p, i) => {
      const name = String(p.item_type).trim(), need = Math.round(Number(String(p.required_qty ?? "").replace(/,/g, "")) || 0), m = byName.get(nameKey(name));
      const line = { ref: p.id || p.key || `${o.id}|${i}`, name, material: m?.material_name || name, key: m?.purchase_key || null, unit: m?.unit || "", need, stock: m ? Math.max(0, Number(m.stock_qty) || 0) : 0, reserved: 0, allocated: 0, short: 0, state: "ok" };
      res.lines.push(line);
      if (p.by_party) { line.state = "party"; line.key = null; return; }
      if (!m) { line.state = "nolink"; return; }
      if (!(need > 0)) { line.state = "noqty"; return; }
      line.short = need;
      (byKey.get(m.purchase_key) || byKey.set(m.purchase_key, []).get(m.purchase_key)).push({ o, line });
    });
  }
  // share each item's stock between the orders that need it
  const active = new Map((ctx.reserves || []).filter((r) => out.has(r.order_id) && !packDone.has(r.order_id)).map((r) => [`${r.order_id}|${r.purchase_key}`, Number(r.qty) || 0]));
  for (const [key, list] of byKey) {
    list.sort((a, b) => byAge(a.o, b.o));
    let left = list[0].line.stock; const used = new Map(); // an item listed twice on one order shares one reservation
    for (const x of list) {
      const k = `${x.o.id}|${key}`, r = active.get(k) || 0, rest = r - (used.get(k) || 0), give = Math.min(rest, x.line.need, left);
      x.line.reserved = r; x.line.allocated = give; left -= give; used.set(k, (used.get(k) || 0) + give);
    }
    for (const x of list) { const give = Math.min(x.line.need - x.line.allocated, left); x.line.allocated += give; left -= give; x.line.short = x.line.need - x.line.allocated; }
  }
  for (const res of out.values()) {
    if (res.packingDone) continue;
    const n = (st) => res.lines.filter((l) => l.state === st).length, nolink = n("nolink"), noqty = n("noqty"), short = res.lines.some((l) => l.state === "ok" && l.short > 0);
    if (!res.lines.length) res.reasons.push("No packing items on the order yet");
    if (nolink) res.reasons.push(`${nolink} ${nolink === 1 ? "item is" : "items are"} not chosen from the Purchase list`);
    if (noqty) res.reasons.push(`${noqty} ${noqty === 1 ? "item has" : "items have"} no quantity`);
    res.status = short ? "short" : res.reasons.length ? "cannot" : "ready";
  }
  return out;
}
export const STATUS_LABEL = { ready: "Ready", short: "Short", cannot: "Cannot check" };
export const STATUS_COLOR = { ready: "#16a34a", short: "#dc2626", cannot: "#94a3b8" };
export const shortLines = (r) => (r?.lines || []).filter((l) => l.state === "ok" && l.short > 0);
export function countStatus(map, ids) { const c = { ready: 0, short: 0, cannot: 0 }; for (const id of ids) { const r = map.get(id); if (r) c[r.status]++; } return c; }

// Packing lines the formula asks for, for the order form: { lines: [{item_type, kind, required_qty, ratio}], unlinked: [names], formula }
export function formulaPackingLines(brand, pack, qty, ctx) {
  const f = (ctx.formulas || []).find((x) => x.code === (ctx.map || {})[keyOf(brand, pack)]);
  if (!f) return { lines: [], unlinked: [], formula: null, why: "No formula is chosen for this product (Product Master)." };
  const pcs = Number(f.batch_pcs) || 0;
  if (!pcs) return { lines: [], unlinked: [], formula: f.code, why: "The formula has no batch size in pieces." };
  const L = new Map((ctx.links || []).map((l) => [l.bom_pm_id, l]));
  const M = new Map((ctx.materials || []).filter((m) => m.purchase_key).map((m) => [m.purchase_key, m]));
  const PN = new Map((ctx.pms || []).map((p) => [p.id, p.name]));
  const lines = [], unlinked = [];
  for (const i of (f.packing || []).filter((x) => x.pmId)) {
    const l = L.get(i.pmId); if (l?.status === "not_stocked") continue;
    const m = l?.status === "linked" ? M.get(l.purchase_key) : null;
    if (!m) { unlinked.push(PN.get(i.pmId) || i.pmId); continue; }
    const per = Number(i.qty) / pcs, q = Number(qty) || 0;
    lines.push({ item_type: m.material_name, kind: String(m.print_kind || "").toLowerCase() === "printed" ? "printed" : "unprinted", ratio: per, required_qty: q > 0 ? String(Math.ceil(per * q - 1e-9)) : "" });
  }
  return { lines, unlinked, formula: f.code };
}
