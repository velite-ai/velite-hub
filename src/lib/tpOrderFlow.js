// New-order flow helpers: order types (one or two), packing lines (printed / unprinted) and "same as last order of this product".
import { normName, qtyOf } from "./tpOrders.js";

// An order can be of two types at once (an Export order may be Drugs or Cosmetics): stored as "Export Orders + Drugs"
export const splitTypes = (s) => String(s ?? "").split(/\s*\+\s*/).map((x) => x.trim()).filter(Boolean);
export const joinTypes = (arr, order = ["Cosmetics", "Drugs", "Export Orders"]) => order.filter((t) => arr.includes(t)).concat(arr.filter((t) => !order.includes(t))).join(" + ");
export const hasType = (orderType, t) => !t || splitTypes(orderType).includes(t);

const PRINTED = /\b(cartons?|mono|labels?|tubes?|inserts?|holograms?|leaflets?|sleeves?|boxe?s?|shippers?)\b/i;
// printed (carton, label, tube, insert, hologram…) or unprinted (bottle, jar, cap, pump…); old lines have no kind saved
export const kindOf = (name, saved) => (saved === "printed" || saved === "unprinted" ? saved : PRINTED.test(String(name ?? "")) ? "printed" : "unprinted");

// the most recent earlier order of the same product (same product record, else same brand + pack size)
export function lastOrderFor(orders, { product_id, brand_name, pack_size, exceptId, alike }) {
  const b = normName(brand_name), p = normName(pack_size);
  const same = (o) => !o.deleted_at && o.id !== exceptId && ((product_id && o.product_id === product_id) || (b && normName(o.brand_name) === b && normName(o.pack_size) === p) || (alike && alike(o)));   // alike: the same BOM product under another name
  return orders.filter(same).sort((x, y) => String(y.actual_order_date || y.order_date || y.created_at || "").localeCompare(String(x.actual_order_date || x.order_date || x.created_at || "")))[0] || null;
}

// approval number to suggest when an order has none: taken from the newest earlier order of the same product (id, or brand + pack, or brand alone) that has one
export function suggestApproval(orders, { product_id, brand_name, pack_size, exceptId }) {
  const b = normName(brand_name), p = normName(pack_size);
  const has = (o) => !o.deleted_at && o.id !== exceptId && String(o.retention_approval_number || "").trim();
  const newest = (list) => list.sort((x, y) => String(y.actual_order_date || y.order_date || y.created_at || "").localeCompare(String(x.actual_order_date || x.order_date || x.created_at || "")))[0] || null;
  const hit = newest(orders.filter((o) => has(o) && ((product_id && o.product_id === product_id) || (b && normName(o.brand_name) === b && normName(o.pack_size) === p))))
    || (b ? newest(orders.filter((o) => has(o) && normName(o.brand_name) === b)) : null);
  return hit ? { number: String(hit.retention_approval_number).trim(), date: hit.actual_order_date || hit.order_date || null, party: hit.company_name } : null;
}

// second option: approvals from the BOM app (bom_approvals). Each approval lists several product names, often with a date in front ("11.9.2024 CLEARSCURF AD SERUM").
// A product matches when its name equals one of them, or one contains the other as whole words (the shorter having at least two words). Several matches are all returned.
const bomWords = (t) => String(t || "").toUpperCase().replace(/[®™©]/g, " ").replace(/\b\d+(\.\d+)?\s*(ML|GM|G|KG|L|MG)\b/g, " ").replace(/[^A-Z0-9]+/g, " ").trim();
const bomNames = (txt) => String(txt || "").split(/[\n,;]+/).map((x) => bomWords(x.replace(/^\s*\d{1,2}\.\d{1,2}\.\d{2,4}\s*/, ""))).filter(Boolean);
const inWords = (long, short) => ` ${long} `.includes(` ${short} `);
export function suggestBomApprovals(approvals, brand_name) {
  const b = bomWords(brand_name);
  if (!b) return [];
  const out = [];
  for (const a of approvals || []) {
    const hit = bomNames(a.product_name).some((n) => n === b || (n.split(" ").length >= 2 && inWords(b, n)) || (b.split(" ").length >= 2 && inWords(n, b)));
    if (hit && a.approval_no) out.push({ number: String(a.approval_no).trim(), cosmetic: a.cosmetic_name || "" });
  }
  return out.slice(0, 5);
}

// Quantity holds a number only. Text typed or imported there is turned into a number plus a remark:
// "3100 + 1434" -> 4534 with the original as the remark; other text -> no quantity, the text goes to the remark
export function splitQty(text) {
  const t = String(text ?? "").trim();
  if (!t) return { qty: "", note: "" };
  if (/^\d[\d,\s]*$/.test(t)) return { qty: t.replace(/[^0-9]/g, ""), note: "" };
  if (/^\d[\d,]*(\s*\+\s*\d[\d,]*)+$/.test(t)) return { qty: String(t.split("+").reduce((a, x) => a + Number(x.replace(/[^0-9]/g, "")), 0)), note: `Quantity: ${t.replace(/\s+/g, " ")}` };
  return { qty: "", note: `Quantity: ${t.replace(/\s+/g, " ")}` };
}

// that order's packing lines as ratios (pieces of packing per piece of product), so the next order scales with its own quantity
export function linesFromOrder(order, packRows) {
  const q = qtyOf(order.order_qty) || Number(order.qty) || 0;
  return packRows.filter((m) => m.order_id === order.id && String(m.item_type || "").trim())
    .map((m) => ({ item_type: m.item_type.trim(), kind: kindOf(m.item_type, m.kind), by_party: !!m.by_party, ratio: q > 0 && m.required_qty > 0 ? m.required_qty / q : null, required_qty: q > 0 && m.required_qty > 0 ? "" : String(m.required_qty || "") }));
}
// fill the quantities of lines that follow a ratio
export const scaleLines = (lines, orderQty) => { const q = qtyOf(orderQty) || 0; return lines.map((l) => (l.ratio != null && l.auto !== false ? { ...l, required_qty: q > 0 ? String(Math.round(l.ratio * q)) : "" } : l)); };
