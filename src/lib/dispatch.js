// Dispatch board rules (Beta). One entry = one invoice. All counting is here so it can be tested.
// Entry fields used: source ('fr'|'tp'), party_name, cases, plan_date ('YYYY-MM-DD'|null), dispatched_on, cancelled_at, amount, received, pi_shared.

export const SRC = { fr: "Franchisee", tp: "Third-party" };

// today in India, as YYYY-MM-DD (the team works on Indian dates whatever the computer's clock says)
export const istDate = (d = new Date()) => new Date(d.getTime() + 330 * 60000).toISOString().slice(0, 10);
export const addDays = (iso, n) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

export const live = (e) => !e.cancelled_at;
export const isOpen = (e) => live(e) && !e.dispatched_on;
// going out on day D: ticked for D (or an earlier day and still not dispatched: the tick carries forward), or dispatched on D
export const isGoing = (e, day) => isOpen(e) ? !!e.plan_date && e.plan_date <= day : live(e) && e.dispatched_on === day;
export const isCarried = (e, day) => isOpen(e) && !!e.plan_date && e.plan_date < day;
// ready but not ticked for the day: the balance
export const isBalance = (e, day) => isOpen(e) && !(e.plan_date && e.plan_date <= day);

const sum = (rows) => rows.reduce((s, e) => s + (Number(e.cases) || 0), 0);
const distinct = (rows) => new Set(rows.map((e) => String(e.party_name || "").trim().toUpperCase().replace(/\s+/g, " "))).size;

function part(rows, day) {
  const going = rows.filter((e) => isGoing(e, day));
  const gone = going.filter((e) => e.dispatched_on === day);
  const toGo = going.filter((e) => !e.dispatched_on);
  const bal = rows.filter((e) => isBalance(e, day));
  return { going: sum(going), bills: going.length, parties: distinct(going), gone: sum(gone), goneBills: gone.length, toGo: sum(toGo), toGoBills: toGo.length, balance: sum(bal), balanceBills: bal.length, ready: sum(rows.filter(isOpen)) };
}
// the numbers at the top of the board, for each source and for both together
export function dayStats(entries, day) {
  const rows = entries.filter(live);
  return { all: part(rows, day), fr: part(rows.filter((e) => e.source === "fr"), day), tp: part(rows.filter((e) => e.source === "tp"), day) };
}

// things worth a look before the lorry leaves: warnings only, never a block
export function warnings(e) {
  const w = [];
  if (!e.pi_shared) w.push({ key: "pi", text: "Proforma not shared" });
  const amt = Number(e.amount) || 0;
  if (amt > 0) { const rec = Number(e.received) || 0; if (rec + 0.5 < amt) w.push({ key: "pay", text: rec > 0 ? "Part payment received" : "Payment not received" }); }
  if (!String(e.instruction || "").trim() && !String(e.transporter || "").trim()) w.push({ key: "how", text: "How to send is not written" });
  return w;
}

// finished days, newest first: boxes, bills and parties dispatched per day
export function history(entries, fromDay, toDay) {
  const by = {};
  entries.filter((e) => live(e) && e.dispatched_on && e.dispatched_on >= fromDay && e.dispatched_on <= toDay).forEach((e) => { (by[e.dispatched_on] = by[e.dispatched_on] || []).push(e); });
  return Object.keys(by).sort().reverse().map((d) => { const r = by[d]; return { day: d, boxes: sum(r), bills: r.length, parties: distinct(r), fr: sum(r.filter((e) => e.source === "fr")), tp: sum(r.filter((e) => e.source === "tp")), frBills: r.filter((e) => e.source === "fr").length, tpBills: r.filter((e) => e.source === "tp").length }; });
}

export const sortRows = (rows) => rows.slice().sort((a, b) => String(a.party_name || "").localeCompare(String(b.party_name || "")) || String(a.ref_no || "").localeCompare(String(b.ref_no || "")));

// Console statuses (franchisee app) that mean "the party has accepted the proforma and goods may be planned"
export const FR_READY_STATUS = ["Proforma Accepted", "Payment Received", "Processing"];
export const frStatusNote = (s) => (FR_READY_STATUS.includes(s) ? "" : s ? `Console status: ${s}` : "");

// Details that come with a dispatch (transporter, LR no., LR date, vehicle, e-way bill).
// A franchisee bill linked to a console order is dispatched in the console; the board only follows it.
export const isConsoleLinked = (e) => e.source === "fr" && !!e.fr_order_id;
const key = (v) => String(v ?? "").trim().replace(/\s+/g, " ").toLowerCase();
export const isByHand = (name) => /^(by hand|hand delivery|self|client will pick up|pick ?up)/.test(key(name));
// dispatched with a carrier but no LR / builty number written yet (not for "by hand")
export const needsLr = (e) => !!e.dispatched_on && !!key(e.transporter) && !isByHand(e.transporter) && !key(e.lr_no);

// One list of carriers: a typed name is matched to the list (case and spacing ignored; "VRL" finds "VRL LOGISTICS" when only one starts that way).
// kind: "none" (empty), "match" (use name), "ambiguous" (several start that way), "new" (not in the list: add it, in capitals like the rest)
export function matchTransporter(input, names) {
  const k = key(input); if (!k) return { kind: "none" };
  const list = (names || []).map((n) => ({ n, k: key(n) }));
  const exact = list.find((x) => x.k === k); if (exact) return { kind: "match", name: exact.n };
  const starts = list.filter((x) => x.k.startsWith(`${k} `));
  if (starts.length === 1) return { kind: "match", name: starts[0].n };
  if (starts.length > 1) return { kind: "ambiguous", options: starts.map((x) => x.n) };
  return { kind: "new", name: String(input).trim().replace(/\s+/g, " ").toUpperCase() };
}
