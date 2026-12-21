// A packing line whose quantity differs from the order quantity: a yellow note on the order form (never blocks saving;
// extra for wastage, a minimum lot, or only part printed can all be right). Material supplied by the party is not checked.
const num = (v) => { const n = Number(String(v ?? "").replace(/,/g, "")); return Number.isFinite(n) ? n : null; };
export function lineNote(line, orderQty) {
  const order = num(orderQty), req = line?.required_qty === "" || line?.required_qty == null ? null : num(line.required_qty);
  if (line?.by_party || !String(line?.item_type || "").trim() || order == null || !(order > 0) || req == null) return "";
  const d = Math.round(req - order);
  if (d === 0) return "";
  return d < 0 ? `${Math.abs(d).toLocaleString("en-IN")} fewer than the order (${order.toLocaleString("en-IN")}). Is that right?` : `${d.toLocaleString("en-IN")} more than the order (${order.toLocaleString("en-IN")}). Is that right?`;
}
