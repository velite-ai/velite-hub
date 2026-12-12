// Third-party orders: the analytics (same rules as the old Emergent order tracker). Pure functions over the loaded rows.
import { normName, qtyOf, isPlanning, addDays } from "./tpOrders.js";

const live = (orders) => orders.filter((o) => !o.deleted_at);
// filters: { type, classification, brand (text), from, to }  (from / to compare the actual order date, or the expected dispatch date where noted)
function pass(o, f, dateKey = "actual_order_date") {
  const d = o[dateKey] || "";
  return (!f.type || String(o.order_type ?? "").split(/\s*\+\s*/).includes(f.type)) && (!f.classification || o.classification === f.classification)
    && (!f.brand || String(o.brand_name || "").toLowerCase().includes(f.brand.toLowerCase()))
    && (!f.from || (d && d >= f.from)) && (!f.to || (d && d <= f.to));
}
const num = (v) => Number(v) || 0;

// Orders grouped by product category
export function categorySummary(orders, f, today) {
  const g = new Map();
  for (const o of live(orders)) {
    if (!o.classification || !pass(o, { ...f, classification: "" })) continue;
    const c = g.get(o.classification) || { classification: o.classification, total_orders: 0, open_orders: 0, total_order_value: 0, delayed_orders: 0, packing_shortage_orders: 0 };
    c.total_orders++; c.total_order_value += num(o.order_value);
    const open = isPlanning(o);
    if (open) c.open_orders++;
    if (open && o.order_status !== "Dispatched" && o.expected_dispatch_date && o.expected_dispatch_date < today) c.delayed_orders++;
    if (open && (o.packing_overall_status === "Not Available" || o.packing_overall_status === "Partial")) c.packing_shortage_orders++;
    g.set(o.classification, c);
  }
  return [...g.values()].sort((a, b) => b.total_orders - a.total_orders);
}
export const categoryOrders = (orders, classification, f) => live(orders).filter((o) => o.classification === classification && pass(o, { ...f, classification: "" })).sort((a, b) => (b.actual_order_date || "").localeCompare(a.actual_order_date || ""));

// Packing materials short of what the open orders need, by brand and item
export function packingShortage(orders, materials, f) {
  const open = new Map(live(orders).filter((o) => isPlanning(o) && pass(o, { ...f, from: "", to: "" })).map((o) => [o.id, o]));
  const g = new Map();
  for (const m of materials) {
    const o = open.get(m.order_id); if (!o) continue;
    const brand = o.brand_name || "Unknown", item = m.item_type || "";
    const k = `${brand}||${item}`; const r = num(m.required_qty), a = num(m.available_qty), short = Math.max(r - a, 0);
    const x = g.get(k) || { brand_name: brand, item_type: item, total_required: 0, total_available: 0, total_short: 0, _orders: new Set() };
    x.total_required += r; x.total_available += a; x.total_short += short; if (short > 0) x._orders.add(m.order_id);
    g.set(k, x);
  }
  return [...g.values()].map(({ _orders, ...x }) => ({ ...x, impacted_orders_count: _orders.size })).sort((a, b) => b.total_short - a.total_short);
}
export function shortageDrilldown(orders, materials, brand, item, f) {
  const open = new Map(live(orders).filter((o) => isPlanning(o) && o.brand_name === brand && pass(o, { ...f, from: "", to: "", brand: "" })).map((o) => [o.id, o]));
  return materials.filter((m) => open.has(m.order_id) && (m.item_type || "") === item).map((m) => {
    const o = open.get(m.order_id), r = num(m.required_qty), a = num(m.available_qty);
    return { order: o, required_qty: r, available_qty: a, short_qty: Math.max(r - a, 0) };
  }).filter((x) => x.short_qty > 0).sort((a, b) => b.short_qty - a.short_qty);
}
// Open orders whose packing is Not Available / Partial, with the items that are short
export function ordersWithShortage(orders, materials, f) {
  const by = new Map(); materials.forEach((m) => { const l = by.get(m.order_id) || []; l.push(m); by.set(m.order_id, l); });
  return live(orders).filter((o) => isPlanning(o) && (o.packing_overall_status === "Not Available" || o.packing_overall_status === "Partial") && pass(o, f, "expected_dispatch_date"))
    .map((o) => ({ ...o, shortage_items: (by.get(o.id) || []).map((m) => ({ item_type: m.item_type, short_qty: Math.max(num(m.required_qty) - num(m.available_qty), 0) })).filter((i) => i.short_qty > 0) }))
    .sort((a, b) => (a.expected_dispatch_date || "9999").localeCompare(b.expected_dispatch_date || "9999"));
}
// Orders by approval number
export function retentionGrouping(orders, f) {
  const g = new Map();
  for (const o of live(orders)) {
    const r = String(o.retention_approval_number || "").trim(); if (!r || !pass(o, f)) continue;
    const x = g.get(r) || { retention_number: r, brands: new Set(), order_count: 0, total_qty: 0, total_value: 0 };
    x.brands.add(o.brand_name || ""); x.order_count++; x.total_qty += qtyOf(o.order_qty); x.total_value += num(o.order_value); g.set(r, x);
  }
  return [...g.values()].map((x) => ({ ...x, brands: [...x.brands] })).sort((a, b) => b.order_count - a.order_count);
}
// Orders by key ingredient (comma separated tags)
export function ingredientGrouping(orders, f) {
  const g = new Map();
  for (const o of live(orders)) {
    if (!o.key_ingredients || !pass(o, { ...f, from: "", to: "" })) continue;
    for (const ing of String(o.key_ingredients).split(",").map((s) => s.trim()).filter(Boolean)) {
      const x = g.get(ing) || { ingredient: ing, order_count: 0, orders: [] }; x.order_count++; x.orders.push(o); g.set(ing, x);
    }
  }
  return [...g.values()].sort((a, b) => b.order_count - a.order_count);
}
export const cutoffFor = (today, months) => { const d = new Date(`${today}T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() - months); return d.toISOString().slice(0, 10); };

// Active parties with no order since the cut-off (matched by link or by the company name)
export function dormantParties(parties, orders, months, today) {
  const cutoff = cutoffFor(today, months), os = live(orders);
  const recentIds = new Set(os.filter((o) => o.party_id && (o.actual_order_date || "") >= cutoff).map((o) => o.party_id));
  const recentNames = new Set(os.filter((o) => (o.actual_order_date || "") >= cutoff).map((o) => normName(o.company_name)));
  const last = new Map();
  for (const o of os) { const d = o.actual_order_date || o.order_date || ""; for (const k of [o.party_id, normName(o.company_name)]) if (k && d > (last.get(k) || "")) last.set(k, d); }
  const list = parties.filter((p) => p.is_active && !recentIds.has(p.id) && !recentNames.has(normName(p.name)))
    .map((p) => ({ ...p, last_order_date: [last.get(p.id), last.get(normName(p.name))].filter(Boolean).sort().pop() || null })).sort((a, b) => a.name.localeCompare(b.name));
  return { cutoff, months, total: parties.filter((p) => p.is_active).length, list };
}
// Agreed party + product pairs with no order since the cut-off
export function dormantProducts(commercials, parties, products, orders, months, today) {
  const cutoff = cutoffFor(today, months), os = live(orders);
  const pn = new Map(parties.map((p) => [p.id, p.name])), prn = new Map(products.map((p) => [p.id, p]));
  const key = (a, b) => `${a}|${b}`;
  const recent = new Set(), last = new Map();
  const partyByName = new Map(parties.map((p) => [normName(p.name), p.id]));
  const prodByBrand = new Map(); products.forEach((p) => { const k = normName(p.brand_name); (prodByBrand.get(k) || prodByBrand.set(k, []).get(k)).push(p.id); });
  for (const o of os) {
    const d = o.actual_order_date || o.order_date || "";
    const pid = o.party_id || partyByName.get(normName(o.company_name));
    const prods = o.product_id ? [o.product_id] : prodByBrand.get(normName(o.brand_name)) || [];
    for (const pr of prods) { if (!pid) continue; const k = key(pid, pr); if (d >= cutoff) recent.add(k); if (d > (last.get(k) || "")) last.set(k, d); }
  }
  const list = commercials.filter((c) => c.is_active && !recent.has(key(c.party_id, c.product_id))).map((c) => {
    const p = prn.get(c.product_id);
    return { id: c.id, party_name: pn.get(c.party_id) || "Unknown", product_name: p ? `${p.brand_name}${p.pack_size ? ` - ${p.pack_size}` : ""}` : "Unknown", source_list: c.source_list, rate: c.rate_per_unit_ex_gst, last_order_date: last.get(key(c.party_id, c.product_id)) || null };
  }).sort((a, b) => a.party_name.localeCompare(b.party_name) || a.product_name.localeCompare(b.product_name));
  return { cutoff, months, total: commercials.filter((c) => c.is_active).length, list };
}
export { addDays };
