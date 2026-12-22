// Third-party orders: statuses, the dashboard counts and small rules. Pure functions, no database access.
export const ORDER_STATUSES = ["New", "On Hold", "Dispatched", "Closed", "Cancelled"];
export const BATCH_STATUSES = [
  ["No Status", "#94a3b8"], ["On Hold", "#ea580c"], ["Under Designing", "#2563eb"], ["Under Printing", "#ca8a04"],
  ["Can be processed", "#16a34a"], ["Under Production", "#db2777"], ["Production Done", "#0d9488"], ["Order Closed", "#475569"],
];
// Urgent is a mark on the order (tpo_orders.urgent), not a stage: the order keeps its real batch status. It is still picked from the batch status list, under this name.
export const URGENT = "Urgently Required";
export const BATCH_COLOR = Object.fromEntries(BATCH_STATUSES);
// The row colours of the Third-Party sheet (VH-NEW ORDER TRACKER): yellow = packing being printed, light green = packing all in, pink = batch running, blue = artwork / material not ready, white = not yet triaged.
// [row background, text colour]. On Hold and Order Closed have no colour in the sheet, so they keep a soft tint of their own.
export const SHEET_ROW = {
  "No Status": ["#ffffff", "#1e293b"], "Under Printing": ["#ffff00", "#1e293b"], "Can be processed": ["#b6d7a8", "#1e293b"], "Under Production": ["#f4cccc", "#1e293b"],
  "Under Designing": ["#4a86e8", "#ffffff"], "On Hold": ["#fdba74", "#431407"], "Order Closed": ["#e2e8f0", "#64748b"], "Production Done": ["#ccfbf1", "#115e59"],
};
export const ADVANCE_STATES = [["received", "Received", "#16a34a"], ["awaited", "Awaited", "#d97706"], ["hold", "On hold", "#dc2626"], ["na", "Not applicable", "#94a3b8"]];
// What the sheet writes in the advance column -> our advance state. A date means received.
export function advanceFromSheet(v) {
  const t = String(v ?? "").trim().toUpperCase();
  if (!t) return null;
  if (t === "NA" || t === "N/A" || t === "NOT APPLICABLE") return "na";
  if (t.startsWith("HOLD")) return "hold";
  if (t.startsWith("ADVANCE AWA") || t.startsWith("AWAIT")) return "awaited";
  return /\d/.test(t) ? "received" : null;
}
export const PACK_COLOR = { Available: "#16a34a", Partial: "#ca8a04", "Not Available": "#dc2626", "Not Added": "#94a3b8" };
export const ORDER_TYPES = ["Cosmetics", "Drugs", "Export Orders"];
export const PACK_ITEMS = ["Labels", "Cartons", "Tubes", "Bottles", "Pumps/Droppers", "Inserts"];

export const normName = (s) => String(s ?? "").toUpperCase().replace(/(\d)\s*(GMS?|GRAMS?)\b/g, "$1G").replace(/[^A-Z0-9]/g, "");
// "3100 + 1434" is 4534 (the old version glued the digits together)
export const qtyOf = (s) => String(s ?? "").split("+").reduce((t, part) => { const d = part.replace(/[^0-9]/g, ""); return t + (d ? Number(d) : 0); }, 0);
export const addDays = (iso, n) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

// "Actual order date" = the day the advance came in; without an advance, the order date
export const actualOrderDate = (order_date, advance) => advance || order_date || null;

// An order is finished when it is closed or cancelled, or its batch status says "Order Closed"
export const isFinished = (o) => !!o.deleted_at || o.order_status === "Closed" || o.order_status === "Cancelled" || o.batch_status === "Order Closed";
export const isOpen = (o) => !isFinished(o);
// Production Done = the batch is made. The order leaves the main list and every raw material / packing calculation,
// but stays open (in "Awaiting dispatch") until the dispatch details are entered and it is closed.
export const isProdDone = (o) => o.batch_status === "Production Done";
export const isPlanning = (o) => isOpen(o) && !isProdDone(o);
export const isAwaitingDispatch = (o) => isOpen(o) && isProdDone(o);

// One packing material line: available >= required (and something required) = Available; some but not enough = Partial; otherwise Not Available
export function availability(required, available) {
  const r = Number(required) || 0, a = Number(available) || 0;
  if (r > 0 && a >= r) return "Available";
  if (a > 0 && a < r) return "Partial";
  return "Not Available";
}
// The overall packing status of an order follows its materials: any Not Available -> Not Available, else any Partial -> Partial, else Available; none -> Not Added
export function packingRoll(materials) {
  if (!materials || !materials.length) return "Not Added";
  const s = materials.map((m) => m.availability_status || availability(m.required_qty, m.available_qty));
  return s.includes("Not Available") ? "Not Available" : s.includes("Partial") ? "Partial" : "Available";
}

// Live packing status of one order: each line that names an item of the Purchase list is compared with that item's CURRENT stock (not the figure typed when the order was saved);
// "supplied by the party" lines count as available; other lines keep their saved status. Rolled up like packingRoll.
export function livePacking(lines, materials) {
  if (!lines || !lines.length) return null;
  const byName = new Map(); for (const m of materials || []) if (m.is_active !== false && m.material_name) byName.set(String(m.material_name).trim().toUpperCase(), m);
  const parts = lines.map((l) => {
    const name = String(l.item_type || "").trim(), req = Number(l.required_qty) || 0;
    if (l.by_party) return { name, status: "Available", note: "supplied by the party" };
    const m = byName.get(name.toUpperCase());
    if (m) { const stock = Math.max(0, Number(m.stock_qty) || 0); return { name, status: availability(req, stock), note: `stock ${stock.toLocaleString("en-IN")} of ${req.toLocaleString("en-IN")} needed` }; }
    return { name, status: l.availability_status || availability(l.required_qty, l.available_qty), note: "not in the Purchase list, as saved" };
  });
  const st = parts.map((x) => x.status);
  return { status: st.includes("Not Available") ? "Not Available" : st.includes("Partial") ? "Partial" : "Available", parts };
}

// Orders with packing_overall_status replaced by the live status (see livePacking); orders with no packing lines keep the saved one.
export function withLivePacking(orders, packingRows, materials) {
  const by = {}; (packingRows || []).forEach((l) => (by[l.order_id] ||= []).push(l));
  return orders.map((o) => { const r = by[o.id] ? livePacking(by[o.id], materials) : null; return r && r.status !== o.packing_overall_status ? { ...o, packing_overall_status: r.status } : o; });
}

// The dashboard: open orders, due in the next 7 days, delayed, packing problems, under production
export function dashboardOf(orders, today) {
  const week = addDays(today, 7);
  const open = orders.filter(isPlanning);
  const live = open.filter((o) => o.order_status !== "Dispatched");
  const byDispatch = (a, b) => (a.expected_dispatch_date || "").localeCompare(b.expected_dispatch_date || "");
  return {
    open,
    due: live.filter((o) => o.expected_dispatch_date && o.expected_dispatch_date >= today && o.expected_dispatch_date <= week).sort(byDispatch),
    delayed: live.filter((o) => o.expected_dispatch_date && o.expected_dispatch_date < today).sort(byDispatch),
    packingIssues: open.filter((o) => o.packing_overall_status === "Not Available" || o.packing_overall_status === "Partial"),
    underProduction: open.filter((o) => o.batch_status === "Under Production"),
  };
}

// The same party, brand, quantity and order date entered twice is almost always a copied order
export function repeatedOrder(orders, o) {
  const k = (x) => `${normName(x.company_name)}|${normName(x.brand_name)}|${qtyOf(x.order_qty)}|${x.order_date || x.actual_order_date || ""}`;
  const mine = k(o);
  return orders.find((x) => x.id !== o.id && !x.deleted_at && k(x) === mine) || null;
}

// What the agreed commercial row says for an order: per-piece rate ex GST, and what it makes for the quantity
export function agreed(order, c) {
  if (!c || c.rate_per_unit_ex_gst == null) return null;
  const q = qtyOf(order.order_qty), rate = Number(c.rate_per_unit_ex_gst), gst = Number(c.gst_percent ?? 18);
  return { rate, gst, valueExGst: q ? Math.round(q * rate * 100) / 100 : null, valueInclGst: q ? Math.round(q * rate * (1 + gst / 100) * 100) / 100 : null };
}
// order value compared with the agreed rate: "ok" when it equals the agreed value (with or without GST) within 1%, "differs" otherwise, "unknown" when there is nothing to compare
export function rateCheck(order, c) {
  const a = agreed(order, c), v = Number(order.order_value) || 0;
  if (!a || !a.valueExGst || !v) return { state: "unknown", agreed: a };
  const near = (x) => Math.abs(v - x) <= Math.abs(x) * 0.01;
  return { state: near(a.valueExGst) || near(a.valueInclGst) ? "ok" : "differs", agreed: a };
}

// ---- insights for the dashboard ----
export const daysBetween = (a, b) => Math.round((Date.parse(`${String(b).slice(0, 10)}T00:00:00Z`) - Date.parse(`${String(a).slice(0, 10)}T00:00:00Z`)) / 86400000);
// age of an order in days since the day it counts from (advance received, else order date)
export const ageDays = (o, today) => { const d = o.actual_order_date || o.order_date; return d ? Math.max(0, daysBetween(d, today)) : null; };
export const AGE_BUCKETS = [["0-30 days", 0, 30, "#16a34a"], ["31-60 days", 31, 60, "#ca8a04"], ["61-90 days", 61, 90, "#ea580c"], ["Over 90 days", 91, 99999, "#dc2626"]];
const blank = (v) => v == null || String(v).trim() === "";
// what is missing on an open order (the things that make the dashboard and follow-up unreliable)
export const MISSING = {
  dispatch: ["No dispatch date", (o) => blank(o.expected_dispatch_date)],
  value: ["No order value", (o) => !(Number(o.order_value) > 0)],
  advance: ["No advance date", (o) => blank(o.advance_received_date)],
  approval: ["No approval number", (o) => blank(o.retention_approval_number)],
  eq: ["No equivalent product", (o) => blank(o.equivalent_product_id)],
  noLr: ["Dispatched, no LR number", (o) => !blank(o.dispatch_date) && blank(o.lr_no)],
  notDelivered: ["Dispatched over 7 days ago, not marked delivered", (o) => !blank(o.dispatch_date) && blank(o.delivered_date) && daysBetween(o.dispatch_date, new Date().toISOString().slice(0, 10)) > 7],
  advDispatch: ["Advance received, no dispatch date", (o) => (!blank(o.advance_received_date) || o.advance_state === "received") && blank(o.expected_dispatch_date)],
};
export function insightsOf(orders, today) {
  const open = orders.filter(isPlanning);
  const sum = (a) => a.reduce((s, o) => s + (Number(o.order_value) || 0), 0);
  const byBatch = BATCH_STATUSES.map(([k, c]) => ({ k, c, n: open.filter((o) => o.batch_status === k).length })).filter((x) => x.k !== "Order Closed");
  const ageing = AGE_BUCKETS.map(([label, lo, hi, color]) => ({ label, color, lo, n: open.filter((o) => { const a = ageDays(o, today); return a != null && a >= lo && a <= hi; }).length }));
  const parties = {};
  open.forEach((o) => { const k = o.company_name || "—"; (parties[k] ||= { name: k, n: 0, value: 0 }); parties[k].n += 1; parties[k].value += Number(o.order_value) || 0; });
  const topParties = Object.values(parties).sort((a, b) => b.value - a.value || b.n - a.n).slice(0, 6);
  const missing = Object.fromEntries(Object.entries(MISSING).map(([k, [label, fn]]) => [k, { label, rows: open.filter(fn) }]));
  const oldest = open.filter((o) => ageDays(o, today) != null).sort((a, b) => ageDays(b, today) - ageDays(a, today)).slice(0, 8);
  return { open, value: sum(open), byBatch, ageing, topParties, missing, oldest, over60: open.filter((o) => (ageDays(o, today) ?? 0) > 60) };
}
