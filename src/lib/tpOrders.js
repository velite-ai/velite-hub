// Third-party orders: statuses, the dashboard counts and small rules. Pure functions, no database access.
export const ORDER_STATUSES = ["New", "On Hold", "Dispatched", "Closed", "Cancelled"];
export const BATCH_STATUSES = [
  ["No Status", "#94a3b8"], ["On Hold", "#dc2626"], ["Under Designing", "#2563eb"], ["Under Printing", "#ca8a04"],
  ["Can be processed", "#16a34a"], ["Under Production", "#db2777"], ["Urgently Required", "#7c3aed"], ["Order Closed", "#475569"],
];
export const BATCH_COLOR = Object.fromEntries(BATCH_STATUSES);
export const PACK_COLOR = { Available: "#16a34a", Partial: "#ca8a04", "Not Available": "#dc2626", "Not Added": "#94a3b8" };
export const ORDER_TYPES = ["Cosmetics", "Drugs", "Export Orders"];
export const PACK_ITEMS = ["Labels", "Cartons", "Tubes", "Bottles", "Pumps/Droppers", "Inserts"];

export const normName = (s) => String(s ?? "").toUpperCase().replace(/(\d)\s*(GMS?|GRAMS?)\b/g, "$1G").replace(/[^A-Z0-9]/g, "");
export const qtyOf = (s) => { const d = String(s ?? "").replace(/[^0-9]/g, ""); return d ? Number(d) : 0; };
export const addDays = (iso, n) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

// "Actual order date" = the day the advance came in; without an advance, the order date
export const actualOrderDate = (order_date, advance) => advance || order_date || null;

// An order is finished when it is closed or cancelled, or its batch status says "Order Closed"
export const isFinished = (o) => !!o.deleted_at || o.order_status === "Closed" || o.order_status === "Cancelled" || o.batch_status === "Order Closed";
export const isOpen = (o) => !isFinished(o);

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

// The dashboard: open orders, due in the next 7 days, delayed, packing problems, under production
export function dashboardOf(orders, today) {
  const week = addDays(today, 7);
  const open = orders.filter(isOpen);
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
