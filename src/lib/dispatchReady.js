// Dispatch board, step 1: boxes PACKED against third-party orders, and what is still ready.
//   packed  = boxes on packing slips (dispatch_packed), slips dated up to the day
//   sent    = boxes on dispatched bills (dispatch_entry_orders lines of bills made after READY_FROM)
//   Ready (start of day)  = packed - sent before the day
//   Dispatched on the day = boxes on bills dispatched that day
//   Going today (to go)   = boxes on open bills ticked for the day (or an earlier day)
//   Balance               = Ready - Dispatched - Going today, so Ready = Dispatched + Going + Balance always holds.
// Old bills (made before READY_FROM) are ignored here: the board starts fresh. Payment and PI only warn, they never block.

import { advanceMaps } from "./dispatchAdvance.js";

export const READY_FROM = "2026-12-21T15:30:00Z";

const n = (v) => Number(v) || 0;
const key = (s) => String(s ?? "").trim().replace(/\s+/g, " ").toUpperCase();
export const orderOpen = (o) => !o.deleted_at && !["Closed", "Cancelled"].includes(o.order_status) && o.batch_status !== "Order Closed";

export const PI_LABEL = { none: "Not made", made: "Made", shared: "Shared" };

export function orderWarnings(r) {
  const w = [];
  if (r.pi !== "shared") w.push({ key: "pi", text: r.pi === "made" ? "Proforma made, not shared" : "Proforma not made" });
  // r.value = the invoice value typed by Head Office (the order value is only a hint: production never matches it exactly)
  if (!(r.value > 0)) w.push({ key: "inv", text: "Invoice value not entered" });
  else if (r.received + 0.5 < r.value) w.push({ key: "pay", text: r.received > 0 ? "Part payment received" : "Payment not received" });
  if (r.balance < 0) w.push({ key: "over", text: "More boxes on bills than packed" });
  return w;
}

// one row per order that has packed boxes (or bill activity) on the day
export function readyRows({ orders, packed, entries, lines, info, day, from = READY_FROM, advances = [] }) {
  const adv = advanceMaps(advances, "tp").byOrder;
  const entryOf = new Map(entries.map((e) => [e.id, e]));
  const infoOf = new Map(info.map((i) => [i.order_id, i]));
  const rows = [];
  for (const o of orders) {
    if (!orderOpen(o)) continue;
    const slips = packed.filter((p) => p.order_id === o.id && !p.cancelled_at && p.packed_on <= day);
    const packedBoxes = slips.reduce((s, p) => s + n(p.boxes), 0);
    let sentBefore = 0, dispatchedDay = 0, planned = 0, bills = 0;
    for (const l of lines) {
      if (l.order_id !== o.id) continue;
      const e = entryOf.get(l.entry_id);
      if (!e || e.cancelled_at || e.source !== "tp" || String(e.created_at || "") < from) continue;
      const c = n(l.cases);
      if (e.dispatched_on) { if (e.dispatched_on < day) sentBefore += c; else if (e.dispatched_on === day) dispatchedDay += c; }
      else if (e.plan_date && e.plan_date <= day) { planned += c; bills += 1; }
    }
    if (!packedBoxes && !sentBefore && !dispatchedDay && !planned) continue;
    const ready = packedBoxes - sentBefore;
    const i = infoOf.get(o.id);
    const r = { kind: "tp", order: o, id: o.id, party: o.company_name || "", partyId: o.party_id || null, product: [o.brand_name, o.pack_size].filter(Boolean).join(" "), orderBoxes: n(o.total_boxes) || null,
      packed: packedBoxes, slips, sentBefore, ready, dispatched: dispatchedDay, toGo: planned, balance: ready - dispatchedDay - planned, bills,
      ordered: n(o.order_value), value: n(i?.invoice_value), paid: n(i?.received), advance: adv.get(o.id) || 0, received: n(i?.received) + (adv.get(o.id) || 0), pi: i?.pi_state || "none" };
    r.warnings = orderWarnings(r);
    rows.push(r);
  }
  return rows;
}

// party rows with their orders, A to Z; a party with nothing left is listed last
export function byParty(rows) {
  const m = new Map();
  for (const r of rows) { const k = r.partyId || key(r.party); if (!m.has(k)) m.set(k, { key: k, party: r.party, orders: [] }); m.get(k).orders.push(r); }
  const out = [...m.values()].map((p) => ({ ...p, ...sumRows(p.orders), orders: p.orders.slice().sort((a, b) => a.product.localeCompare(b.product)) }));
  return out.sort((a, b) => (b.balance > 0) - (a.balance > 0) || a.party.localeCompare(b.party));
}

export function sumRows(rows) {
  const s = rows.reduce((t, r) => ({ ready: t.ready + r.ready, dispatched: t.dispatched + r.dispatched, toGo: t.toGo + r.toGo, balance: t.balance + r.balance, value: t.value + r.value, received: t.received + r.received, pending: t.pending + (r.value > 0 ? Math.max(0, r.value - r.received) : 0) }), { ready: 0, dispatched: 0, toGo: 0, balance: 0, value: 0, received: 0, pending: 0 });
  s.warnings = rows.reduce((c, r) => c + (r.warnings.length ? 1 : 0), 0);
  return s;
}

// the four cards: Ready = Dispatched + Going today + Balance
export function readyStats(rows) {
  const s = sumRows(rows);
  return { ready: s.ready, dispatched: s.dispatched, toGo: s.toGo, balance: s.balance, parties: new Set(rows.filter((r) => r.balance > 0 || r.toGo > 0).map((r) => r.partyId || key(r.party))).size };
}

// a packing slip typed by Head Office: boxes must be a whole number above 0
export function parseSlip(v) {
  const boxes = Math.round(Number(String(v.boxes ?? "").replace(/,/g, "")));
  if (!Number.isFinite(boxes) || boxes <= 0) return { error: "Type the number of boxes on the slip (1 or more)." };
  if (boxes > 5000) return { error: "That is a lot of boxes for one slip. Please check the number." };
  const day = String(v.packed_on || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return { error: "Choose the date of the slip." };
  return { row: { boxes, packed_on: day, slip_no: String(v.slip_no || "").trim() || null, note: String(v.note || "").trim() || null } };
}

// Editing a packing slip: things worth a second look (reminders only, the change still saves).
// row = the order the slip is on now; used = its boxes already sent or on a lorry
export function slipEditNotes({ slip, row, form, today }) {
  const out = [], moved = form.order_id !== row.id, boxes = Math.round(Number(String(form.boxes ?? "").replace(/,/g, ""))) || 0;
  const used = n(row.packed) - n(row.balance), left = n(row.packed) - n(slip.boxes) + (moved ? 0 : boxes);
  if (used > left) out.push(`${used} box${used === 1 ? " is" : "es are"} already sent or on a lorry for this order, but only ${left} would be packed.`);
  if (moved) out.push("The slip moves to another order. The invoice value and payment typed on the old order stay there.");
  if (form.packed_on && form.packed_on > today) out.push("The date is after today: the boxes will not show until that day.");
  return out;
}
export const lastEdit = (slip) => { const e = (slip?.edits || []).at(-1); return e ? { by: e.by, at: e.at, boxes: n(e.was?.boxes) } : null; };

// ---- Phase 2: tick boxes for today's lorry, and group the day's bills by how they are sent ----

// A tick for one party: quantities per order become ONE bill with one line per order (the party's single invoice / builty).
// Quantities above the balance are allowed (a warning shows afterwards); only non-numbers, zero and fractions are refused.
export function buildTick({ party, orders, qty, how, names, day, by }) {
  const lines = [];
  for (const r of orders) {
    const raw = String(qty[r.id] ?? "").replace(/,/g, "").trim();
    if (raw === "") continue;
    const v = Number(raw);
    if (!Number.isInteger(v) || v <= 0) return { error: `Boxes for “${r.product || r.party}” must be a whole number above 0.` };
    lines.push({ order_id: r.id, cases: v, over: v > r.balance });
  }
  if (!lines.length) return { error: "Type the boxes going today against at least one order." };
  const cases = lines.reduce((s, l) => s + l.cases, 0);
  const h = String(how || "").trim().replace(/\s+/g, " ");
  const hk = h.toLowerCase();
  const carrier = (names || []).find((n) => String(n).trim().toLowerCase() === hk);
  const picked = orders.filter((r) => lines.some((l) => l.order_id === r.id));
  const full = picked.filter((r) => lines.find((l) => l.order_id === r.id).cases >= r.balance && r.value > 0);
  const allFull = full.length === picked.length;
  const row = { source: "tp", party_name: party, tpo_party_id: picked[0].partyId || null, tpo_order_id: picked[0].id, amount: allFull ? full.reduce((t, r) => t + r.value, 0) : null, received: allFull ? (full.reduce((t, r) => t + r.received, 0) || null) : null, product: picked.map((r) => r.order.brand_name).filter(Boolean).join(", ") || null, cases,
    pi_shared: picked.every((r) => r.pi === "shared"), instruction: carrier ? null : (h || null), transporter: carrier || null, plan_date: day, planned_by_name: by || null };
  return { row, lines: lines.map(({ order_id, cases: c }) => ({ order_id, cases: c })), over: lines.some((l) => l.over) };
}

// the day's bills grouped by how they are sent (transporter, or what was written: BY HAND, DELHIVERY ...)
export const howOf = (e) => [...new Set([e.transporter, e.instruction].map((x) => String(x || "").trim()).filter(Boolean))].join(" · ");
export function lorryGroups(bills) {
  const m = new Map();
  for (const e of bills) {
    const label = howOf(e) || "How to send not written";
    const k = label.toUpperCase();
    if (!m.has(k)) m.set(k, { label, bills: 0, boxes: 0, parties: new Set() });
    const g = m.get(k); g.bills += 1; g.boxes += Number(e.cases) || 0; g.parties.add(String(e.party_name || "").trim());
  }
  return [...m.values()].map((g) => ({ ...g, parties: [...g.parties].sort() })).sort((a, b) => (a.label.startsWith("How to send not") - b.label.startsWith("How to send not")) || a.label.localeCompare(b.label));
}

// ---- Phase 3: franchisee orders (read from the console into fr_orders; the console only supplies the list of orders) ----
// Every order the console does not show as dispatched can be picked; Head Office decides by typing a packing slip.
const FR_GONE = /cancel|reject|deliver|transit|dispatch/i;
export const frDispatched = (f) => !!f.dispatched_at || !!String(f.builty_no || "").trim() || FR_GONE.test(String(f.status || ""));
export const frOpen = (f) => !frDispatched(f);
const frPiDefault = (f) => (/proforma (sent|accepted)|payment received|processing/i.test(String(f.status || "")) ? "shared" : String(f.proforma_no || "").trim() ? "made" : "none");

// the amount the console gives for an order: the invoice total once the invoice is attached there, else the proforma total, else the order's payable amount
export function frConsoleValue(f) {
  for (const [v, from] of [[f.invoice_amount, "invoice"], [f.proforma_amount, "proforma"], [f.net_payable, "order"]]) if (n(v) > 0) return { value: n(v), from };
  return { value: 0, from: null };
}

export function frReadyRows({ frOrders, packed, entries, info, day, from = READY_FROM, advances = [] }) {
  const adv = advanceMaps(advances, "fr").byOrder;
  const infoOf = new Map(info.filter((i) => i.fr_order_id).map((i) => [i.fr_order_id, i]));
  const rows = [];
  for (const f of frOrders) {
    const slips = packed.filter((p) => p.fr_order_id === f.id && !p.cancelled_at && p.packed_on <= day);
    const packedBoxes = slips.reduce((t, p) => t + n(p.boxes), 0);
    let sentBefore = 0, dispatchedDay = 0, planned = 0, bills = 0;
    for (const e of entries) {
      if (e.source !== "fr" || e.fr_order_id !== f.id || e.cancelled_at || String(e.created_at || "") < from) continue;
      const c = n(e.cases);
      if (e.dispatched_on) { if (e.dispatched_on < day) sentBefore += c; else if (e.dispatched_on === day) dispatchedDay += c; }
      else if (e.plan_date && e.plan_date <= day) { planned += c; bills += 1; }
    }
    // the console says it has gone and no bill of ours is active today: nothing is left to plan
    if (frDispatched(f) && !dispatchedDay && !planned) continue;
    if (!packedBoxes && !sentBefore && !dispatchedDay && !planned) continue;
    const ready = packedBoxes - sentBefore;
    const i = infoOf.get(f.id);
    const paid = i && i.received != null ? n(i.received) : n(f.payment_amount); // received apart from any advance adjusted
    const cv = frConsoleValue(f), typed = i?.invoice_value != null; // a figure typed in the Hub wins over the console's
    const r = { kind: "fr", order: f, id: f.id, party: f.party_name || "", partyId: f.party_code || null, product: `Order ${f.id}${String(f.proforma_no || "").trim() ? ` · PI ${f.proforma_no}` : ""}`, orderBoxes: n(f.cases) || null,
      packed: packedBoxes, slips, sentBefore, ready, dispatched: dispatchedDay, toGo: planned, balance: ready - dispatchedDay - planned, bills,
      ordered: n(f.net_payable), value: typed ? n(i.invoice_value) : cv.value, valueFrom: typed ? "typed" : cv.from, consoleValue: cv.value, consoleReceived: n(f.payment_amount), paid, advance: adv.get(f.id) || 0, received: paid + (adv.get(f.id) || 0), pi: i?.pi_state || frPiDefault(f) };
    r.warnings = orderWarnings(r);
    rows.push(r);
  }
  return rows;
}

// franchisee: the console dispatches a whole order as one bill, so a tick makes ONE bill per order (and an order that already has an open bill is refused)
export function buildFrTicks({ orders, qty, how, names, day, by, openBills = [] }) {
  const out = []; let over = false;
  for (const r of orders) {
    const raw = String(qty[r.id] ?? "").replace(/,/g, "").trim();
    if (raw === "") continue;
    const v = Number(raw);
    if (!Number.isInteger(v) || v <= 0) return { error: `Boxes for ${r.product} must be a whole number above 0.` };
    if (openBills.some((e) => e.fr_order_id === r.id)) return { error: `${r.product} already has a bill waiting to be dispatched. Open it in the Today tab (Edit) instead of making another.` };
    if (v > r.balance) over = true;
    const h = String(how || "").trim().replace(/\s+/g, " ");
    const carrier = (names || []).find((x) => String(x).trim().toLowerCase() === h.toLowerCase());
    const f = r.order;
    out.push({ source: "fr", party_name: r.party, fr_order_id: r.id, ref_no: String(f.invoice_no || f.proforma_no || "").trim() || null, product: null, cases: v, amount: v >= r.balance && r.value > 0 ? r.value : null, received: v >= r.balance && r.value > 0 ? (r.received || null) : null,
      pi_shared: r.pi === "shared", instruction: carrier ? null : (h || null), transporter: carrier || null, plan_date: day, planned_by_name: by || null });
  }
  if (!out.length) return { error: "Type the boxes going today against at least one order." };
  return { rows: out, over };
}

// ---- Phase 4: the Balance tab (party-wise boxes not yet sent, and why) and the "waiting too long" reminder ----
const dayNo = (iso) => Math.round(Date.parse(`${iso}T00:00:00Z`) / 86400000);
export const daysBetween = (from, to) => Math.max(0, dayNo(to) - dayNo(from));
// 0-2 days: fine, 3-6: amber, 7 or more: red
export const waitLevel = (d) => (d >= 7 ? "red" : d >= 3 ? "amber" : "ok");

// the reasons boxes are still waiting for one order (plain words; none = ready to go)
export function reasonsOf(r) {
  const w = [];
  const inv = r.warnings.find((x) => x.key === "inv"); if (inv) w.push(inv.text);
  const pay = r.warnings.find((x) => x.key === "pay"); if (pay) w.push(pay.text);
  const pi = r.warnings.find((x) => x.key === "pi"); if (pi) w.push(pi.text);
  if (r.orderBoxes && r.packed < r.orderBoxes) w.push(`Rest of the order not packed yet (${r.packed} of ${r.orderBoxes} boxes)`);
  return w;
}

// one row per party and type with boxes still to send (balance above 0), oldest waiting first
export function balanceRows(rows, day) {
  const m = new Map();
  for (const r of rows) {
    if (!(r.balance > 0)) continue;
    const k = `${r.kind}|${r.partyId || String(r.party).trim().toUpperCase()}`;
    if (!m.has(k)) m.set(k, { key: k, kind: r.kind, party: r.party, orders: 0, boxes: 0, value: 0, pending: 0, since: null, reasons: new Set() });
    const g = m.get(k); g.orders += 1; g.boxes += r.balance; g.value += r.value; if (r.value > 0) g.pending += Math.max(0, r.value - r.received);
    for (const s of r.slips) if (!g.since || s.packed_on < g.since) g.since = s.packed_on;
    reasonsOf(r).forEach((x) => g.reasons.add(x));
  }
  return [...m.values()].map((g) => { const days = g.since ? daysBetween(g.since, day) : 0; return { ...g, reasons: [...g.reasons], days, level: waitLevel(days) }; })
    .sort((a, b) => b.days - a.days || b.boxes - a.boxes || a.party.localeCompare(b.party));
}
