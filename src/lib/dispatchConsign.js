// One order, several consignments: progress against the order and the ship-to choices.
const num = (v) => { const n = Number(String(v ?? "").replace(/,/g, "")); return Number.isFinite(n) ? n : 0; };
const clean = (s) => String(s ?? "").trim();

// "5000 tubes" -> "tubes" (the order's own unit; empty when the text is only a number)
export const unitOf = (orderQty) => clean(String(orderQty ?? "").replace(/^[\s\d.,]+/, ""));

// the pieces of one order that are on bills: from the bills' order lines, and older single-order bills that have no lines
export function orderParts(orderId, entries, lines = []) {
  const byId = new Map(entries.map((e) => [e.id, e]));
  const hasLines = new Set(lines.map((l) => l.entry_id));
  const parts = [];
  for (const l of lines) if (l.order_id === orderId) { const e = byId.get(l.entry_id); if (e && !e.cancelled_at) parts.push({ entry: e, cases: num(l.cases), units: num(l.units) }); }
  for (const e of entries) if (e.tpo_order_id === orderId && !e.cancelled_at && !hasLines.has(e.id)) parts.push({ entry: e, cases: num(e.cases), units: num(e.units) });
  return parts;
}

// where an order stands: pieces and boxes sent (dispatched), on the way (ticked / waiting), and what is left
export function orderProgress(order, entries, lines = []) {
  if (!order) return null;
  const parts = orderParts(order.id, entries, lines);
  const ordered = num(order.ordered_qty) || num(order.qty);
  const totalBoxes = num(order.total_boxes);
  const sent = parts.filter((x) => x.entry.dispatched_on), waiting = parts.filter((x) => !x.entry.dispatched_on);
  const sum = (rows, k) => rows.reduce((t, x) => t + x[k], 0);
  const sentUnits = sum(sent, "units"), waitUnits = sum(waiting, "units");
  const sentBoxes = sum(sent, "cases"), waitBoxes = sum(waiting, "cases");
  const byUnits = parts.some((x) => x.units > 0);
  const balanceUnits = ordered > 0 ? Math.max(0, ordered - sentUnits - waitUnits) : null;
  const balanceBoxes = totalBoxes > 0 ? Math.max(0, totalBoxes - sentBoxes - waitBoxes) : null;
  const over = (ordered > 0 && sentUnits + waitUnits > ordered) || (totalBoxes > 0 && sentBoxes + waitBoxes > totalBoxes);
  const closesWhen = byUnits ? "pieces" : totalBoxes > 0 ? "boxes" : "";
  const fullySent = byUnits ? ordered > 0 && sentUnits >= ordered : totalBoxes > 0 && sentBoxes >= totalBoxes;
  return { count: parts.length, parts, consignments: parts.map((x) => x.entry), ordered, unit: unitOf(order.order_qty), totalBoxes, sentUnits, waitUnits, sentBoxes, waitBoxes, balanceUnits, balanceBoxes, over, closesWhen, fullySent, state: !parts.length ? "none" : fullySent ? "all sent" : sent.length ? "part sent" : "waiting" };
}

export function progressText(p) {
  if (!p) return "";
  const u = p.unit ? ` ${p.unit}` : " pcs";
  const bits = [];
  if (p.ordered > 0) bits.push(`${p.sentUnits} of ${p.ordered}${u} sent${p.waitUnits ? `, ${p.waitUnits} ready` : ""}`);
  if (p.totalBoxes > 0) bits.push(`${p.sentBoxes} of ${p.totalBoxes} boxes sent${p.waitBoxes ? `, ${p.waitBoxes} ready` : ""}`);
  return bits.join(" · ");
}

// ship-to choices: the party's main delivery address from the master first, then the saved ones
export function addressOptions(mainAddress, saved) {
  const out = []; const seen = new Set();
  const add = (key, label, address) => { const a = clean(address); const k = a.toLowerCase().replace(/\s+/g, " "); if (!a || seen.has(k)) return; seen.add(k); out.push({ key, label, address: a }); };
  add("main", "Main delivery address (Party master)", mainAddress);
  for (const s of saved) add(s.id, s.label, s.address);
  return out;
}

// the order lines of one bill, as "Gel: 3 box · 60 pcs"
export function itemsText(entry, lines, orders) {
  const mine = lines.filter((l) => l.entry_id === entry.id);
  return mine.map((l) => { const o = orders.find((x) => x.id === l.order_id); return `${o?.brand_name || "Item"}: ${l.cases} box${l.cases === 1 ? "" : "es"}${l.units ? ` · ${l.units} pcs` : ""}`; });
}
export const linesUnits = (entry, lines) => lines.filter((l) => l.entry_id === entry.id).reduce((t, l) => t + num(l.units), 0) || num(entry.units) || 0;
