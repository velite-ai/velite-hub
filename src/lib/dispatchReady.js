// Dispatch board, step 1: boxes PACKED against third-party orders, and what is still ready.
//   packed  = boxes on packing slips (dispatch_packed), slips dated up to the day
//   sent    = boxes on dispatched bills (dispatch_entry_orders lines of bills made after READY_FROM)
//   Ready (start of day)  = packed - sent before the day
//   Dispatched on the day = boxes on bills dispatched that day
//   Going today (to go)   = boxes on open bills ticked for the day (or an earlier day)
//   Balance               = Ready - Dispatched - Going today, so Ready = Dispatched + Going + Balance always holds.
// Old bills (made before READY_FROM) are ignored here: the board starts fresh. Payment and PI only warn, they never block.

export const READY_FROM = "2026-12-21T15:30:00Z";

const n = (v) => Number(v) || 0;
const key = (s) => String(s ?? "").trim().replace(/\s+/g, " ").toUpperCase();
export const orderOpen = (o) => !o.deleted_at && !["Closed", "Cancelled"].includes(o.order_status) && o.batch_status !== "Order Closed";

export const PI_LABEL = { none: "Not made", made: "Made", shared: "Shared" };

export function orderWarnings(r) {
  const w = [];
  if (r.pi !== "shared") w.push({ key: "pi", text: r.pi === "made" ? "Proforma made, not shared" : "Proforma not made" });
  if (r.value > 0) { if (r.received + 0.5 < r.value) w.push({ key: "pay", text: r.received > 0 ? "Part payment received" : "Payment not received" }); }
  if (r.balance < 0) w.push({ key: "over", text: "More boxes on bills than packed" });
  return w;
}

// one row per order that has packed boxes (or bill activity) on the day
export function readyRows({ orders, packed, entries, lines, info, day, from = READY_FROM }) {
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
    const r = { order: o, id: o.id, party: o.company_name || "", partyId: o.party_id || null, product: [o.brand_name, o.pack_size].filter(Boolean).join(" "), orderBoxes: n(o.total_boxes) || null,
      packed: packedBoxes, slips, sentBefore, ready, dispatched: dispatchedDay, toGo: planned, balance: ready - dispatchedDay - planned, bills,
      value: n(o.order_value), received: n(i?.received), pi: i?.pi_state || "none" };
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
  const s = rows.reduce((t, r) => ({ ready: t.ready + r.ready, dispatched: t.dispatched + r.dispatched, toGo: t.toGo + r.toGo, balance: t.balance + r.balance, value: t.value + r.value, received: t.received + r.received }), { ready: 0, dispatched: 0, toGo: 0, balance: 0, value: 0, received: 0 });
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
  const row = { source: "tp", party_name: party, tpo_party_id: picked[0].partyId || null, tpo_order_id: picked[0].id, product: picked.map((r) => r.order.brand_name).filter(Boolean).join(", ") || null, cases,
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
