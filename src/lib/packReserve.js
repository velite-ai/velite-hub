// Reserving packing material for orders, from the Packing go-ahead list. Pure functions.
import { purchaseByName } from "./tpReadiness.js";
import { isPlanning } from "./tpOrders.js";
const num = (v) => Math.round(Number(String(v ?? "").replace(/,/g, "")) || 0);
const nameKey = (x) => String(x ?? "").trim().toUpperCase();
// packed: ids of orders whose packing was already issued. Returns Map(order id -> { active, items: [...], extra: [...] }).
// item: { key, name, need, held, stock, free }: one per Purchase item of the order (an item listed twice is added up); free = stock not reserved for OTHER orders.
// extra: reserved for the order but no longer on its packing list.
export function reserveInfo(orders, lines, materials, reserves, packed) {
  const byName = purchaseByName(materials), byKey = new Map(materials.filter((m) => m.purchase_key).map((m) => [m.purchase_key, m]));
  const active = new Set(orders.filter((o) => !o.deleted_at && isPlanning(o) && !packed.has(o.id)).map((o) => o.id));
  const held = new Map(), total = new Map();
  for (const r of reserves) { const q = Number(r.qty) || 0; held.set(`${r.order_id}|${r.purchase_key}`, q); if (active.has(r.order_id)) total.set(r.purchase_key, (total.get(r.purchase_key) || 0) + q); }
  const linesOf = new Map(); for (const l of lines) (linesOf.get(l.order_id) || linesOf.set(l.order_id, []).get(l.order_id)).push(l);
  const resOf = new Map(); for (const r of reserves) (resOf.get(r.order_id) || resOf.set(r.order_id, []).get(r.order_id)).push(r);
  const out = new Map();
  for (const o of orders) {
    const on = active.has(o.id), items = new Map();
    for (const l of linesOf.get(o.id) || []) {
      const m = l.by_party ? null : byName.get(nameKey(l.item_type)); if (!m) continue;
      const it = items.get(m.purchase_key) || { key: m.purchase_key, name: m.material_name, need: 0, held: held.get(`${o.id}|${m.purchase_key}`) || 0, stock: Math.max(0, Number(m.stock_qty) || 0) };
      it.need += Math.max(0, num(l.required_qty)); items.set(m.purchase_key, it);
    }
    for (const it of items.values()) it.free = Math.max(0, it.stock - ((total.get(it.key) || 0) - (on ? it.held : 0)));
    const extra = (resOf.get(o.id) || []).filter((r) => !items.has(r.purchase_key)).map((r) => ({ key: r.purchase_key, name: byKey.get(r.purchase_key)?.material_name || r.purchase_key, held: Number(r.qty) || 0 }));
    out.set(o.id, { active: on, items: [...items.values()], extra });
  }
  return out;
}
export const toReserve = (info) => (info?.active ? info.items.filter((i) => i.need > 0 && !i.held) : []);
export const isShort = (i) => i.need > i.free;
// Admin ticks: "reserve" needs "packing"
export function toggleView(cur, k) {
  if (cur.includes(k)) return cur.filter((x) => x !== k && !(k === "packing" && x === "reserve"));
  return [...new Set([...cur, k, ...(k === "reserve" ? ["packing"] : [])])];
}
