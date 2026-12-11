// Material readiness of open third-party orders (estimates: pieces per batch x ordered pieces / batch size, no wastage).
// Packing: each formula packing item is linked (bom_pm_link) to an item of the Purchase app, whose live stock is compared with the need.
// When two orders need the same item, stock goes to manual reservations first, then to the oldest order first.
// Raw material: the need is shown; stock is not entered yet, so raw is never reported as ready.
import { keyOf } from "./bomNeed";
import { qtyOf } from "./tpOrders";

export const orderQty = (o) => qtyOf(o.order_qty) || Number(o.qty) || 0;
const r3 = (x) => Math.round(x * 1000) / 1000;
const dateOf = (o) => o.actual_order_date || o.order_date || "9999-12-31";
const byAge = (a, b) => (dateOf(a) < dateOf(b) ? -1 : dateOf(a) > dateOf(b) ? 1 : String(a.created_at || "").localeCompare(String(b.created_at || "")) || String(a.id).localeCompare(String(b.id)));

// ctx: { formulas, map (product_key -> formula code), links (bom_pm_link), materials (tpo_packing_materials), reserves (tpo_pm_reserve), stages (tpo_order_stages), pms (bom_packing_items), rms (bom_raw_materials) }
// returns Map(orderId -> { status: "ready"|"short"|"cannot", qty, lines, reasons, raw, packingDone })
export function computeReadiness(orders, ctx) {
  const F = new Map((ctx.formulas || []).map((f) => [f.code, f]));
  const L = new Map((ctx.links || []).map((l) => [l.bom_pm_id, l]));
  const M = new Map((ctx.materials || []).filter((m) => m.purchase_key).map((m) => [m.purchase_key, m]));
  const PN = new Map((ctx.pms || []).map((p) => [p.id, p.name]));
  const RN = new Map((ctx.rms || []).map((r) => [r.id, r.name]));
  const packDone = new Set((ctx.stages || []).filter((s) => s.stage === "packing" && s.done_date).map((s) => s.order_id));
  const out = new Map(), byKey = new Map();
  for (const o of orders) {
    const res = { status: "ready", qty: orderQty(o), lines: [], reasons: [], raw: [], packingDone: packDone.has(o.id) };
    out.set(o.id, res);
    const f = F.get((ctx.map || {})[keyOf(o.brand_name, o.pack_size)]);
    if (!f) { res.status = "cannot"; res.reasons.push((ctx.map || {})[keyOf(o.brand_name, o.pack_size)] ? "Formula not found in the BOM copy" : "No formula chosen (Raw material needed > Match products)"); continue; }
    const pcs = Number(f.batch_pcs) || 0;
    if (!res.qty) { res.status = "cannot"; res.reasons.push("No quantity on the order"); continue; }
    if (!pcs) { res.status = "cannot"; res.reasons.push("The formula has no batch size in pieces"); continue; }
    res.formula = f.code;
    (f.ingredients || []).forEach((i) => res.raw.push({ id: i.id, name: RN.get(i.id) || i.id, kg: r3((Number(i.qty) * res.qty) / pcs) }));
    if (res.packingDone) continue; // the packing material has been issued for this order: nothing more to compare
    const pack = (f.packing || []).filter((i) => i.pmId);
    if (!pack.length) { res.status = "cannot"; res.reasons.push("The formula lists no packing items"); continue; }
    for (const i of pack) {
      const need = Math.ceil((Number(i.qty) * res.qty) / pcs - 1e-9), l = L.get(i.pmId), name = PN.get(i.pmId) || i.pmId;
      if (l?.status === "not_stocked") continue;
      const m = l?.status === "linked" ? M.get(l.purchase_key) : null;
      if (!m) { res.lines.push({ pmId: i.pmId, name, need, state: "nolink" }); continue; }
      const line = { pmId: i.pmId, name, key: m.purchase_key, material: m.material_name, unit: m.unit || "", need, stock: Math.max(0, Number(m.stock_qty) || 0), reserved: 0, allocated: 0, short: need, state: "ok" };
      res.lines.push(line);
      (byKey.get(m.purchase_key) || byKey.set(m.purchase_key, []).get(m.purchase_key)).push({ o, line });
    }
  }
  // share each item's stock between the orders that need it
  const active = new Map((ctx.reserves || []).filter((r) => out.has(r.order_id) && !packDone.has(r.order_id)).map((r) => [`${r.order_id}|${r.purchase_key}`, Number(r.qty) || 0]));
  for (const [key, list] of byKey) {
    list.sort((a, b) => byAge(a.o, b.o));
    let left = list[0].line.stock;
    for (const x of list) { const r = active.get(`${x.o.id}|${key}`) || 0; x.line.reserved = r; const give = Math.min(r, x.line.need, left); x.line.allocated = give; left -= give; }
    for (const x of list) { const give = Math.min(x.line.need - x.line.allocated, left); x.line.allocated += give; left -= give; x.line.short = x.line.need - x.line.allocated; }
  }
  for (const [id, res] of out) {
    if (res.status === "cannot") continue;
    const checked = res.lines.filter((l) => l.state === "ok"), unlinked = res.lines.filter((l) => l.state === "nolink");
    if (checked.some((l) => l.short > 0)) res.status = "short";
    else if (unlinked.length) { res.status = "cannot"; res.reasons.push(`${unlinked.length} packing ${unlinked.length === 1 ? "item is" : "items are"} not linked to the Purchase app yet`); }
    else if (!res.packingDone && !checked.length) { res.status = "cannot"; res.reasons.push("No stocked packing item to check"); }
    if (res.status === "short" && unlinked.length) res.reasons.push(`${unlinked.length} more ${unlinked.length === 1 ? "item" : "items"} could not be checked`);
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
  if (!f) return { lines: [], unlinked: [], formula: null, why: "No formula is chosen for this product (Raw material needed > Match products)." };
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
