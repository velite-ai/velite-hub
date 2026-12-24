// "Part consignment" wording for the party: which part of an order a consignment is. Pure, no imports.
// supabase/functions/tpo-wa-send/partConsign.js is an exact copy (a test compares them): change both and deploy the function again.
const num = (v) => { const n = Number(String(v ?? "").replace(/,/g, "")); return Number.isFinite(n) ? n : 0; };
const pcs = (n) => `${Number(n).toLocaleString("en-IN")} pcs`;
const docket = (e) => String(e?.lr_no ?? "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");

// the consignments (not cancelled) of one order: [{ entry, units }]
export function partsOfOrder(orderId, entries, lines) {
  const byId = new Map(entries.map((e) => [e.id, e])), hasLines = new Set(lines.map((l) => l.entry_id)), out = [];
  for (const l of lines) if (l.order_id === orderId) { const e = byId.get(l.entry_id); if (e && !e.cancelled_at) out.push({ entry: e, units: num(l.units) }); }
  for (const e of entries) if (e.tpo_order_id === orderId && !e.cancelled_at && !hasLines.has(e.id)) out.push({ entry: e, units: num(e.units) });
  return out;
}
// null when the consignment is not a part of the order (or the pieces are not known).
// suggested: really looks like a part (well under the order, or another consignment went under another docket); a small shortage alone is not a part supply.
// balance: only when it is sure: the order is open, every other dispatched consignment has its pieces, and no supply was recorded the older way.
export function partOf(order, entry, entries, lines) {
  if (!order) return null;
  const all = partsOfOrder(order.id, entries, lines), units = all.filter((x) => x.entry.id === entry.id).reduce((t, x) => t + x.units, 0);
  const ordered = num(order.ordered_qty) || num(order.qty);
  if (!(ordered > 0) || !(units > 0) || units >= ordered) return null;
  const mine = docket(entry), others = all.filter((x) => x.entry.id !== entry.id && x.entry.dispatched_on && !(mine && docket(x.entry) === mine));
  const closed = ["Closed", "Cancelled"].includes(order.order_status) || order.batch_status === "Order Closed", older = num(order.ordered_qty) > 0 && num(order.ordered_qty) !== num(order.qty);
  const left = ordered - units - others.reduce((t, x) => t + x.units, 0);
  return { units, ordered, balance: !closed && !older && left > 0 && others.every((x) => x.units > 0) ? left : null, suggested: units < ordered * 0.9 || others.length > 0 };
}
export const partText = (p) => `${Number(p.units).toLocaleString("en-IN")} of ${pcs(p.ordered)}${p.balance ? `, balance ${pcs(p.balance)}` : ""}`;
// one text per product of the bill; parts[i] belongs to items[i] (null = not a part)
export const itemLine = (x, p) => `${x.name}${x.units > 0 ? ` – ${pcs(x.units)}` : ""}${p ? ` (part consignment of ${pcs(p.ordered)}${p.balance ? `, balance ${pcs(p.balance)}` : ""})` : ""}`;
export const productText = (items, parts = []) => items.length > 1 ? items.map((x, i) => itemLine(x, parts[i])).join(", ") : `${items[0]?.name || ""}${parts[0] ? ` (Part consignment: ${partText(parts[0])})` : ""}`;
// other consignments of the same order with the same docket number: probably entered twice
export function sameDocket(orderId, entry, entries, lines) {
  const d = docket(entry); if (!d) return [];
  return [...new Set(partsOfOrder(orderId, entries, lines).map((x) => x.entry))].filter((e) => e.id !== entry.id && docket(e) === d);
}
