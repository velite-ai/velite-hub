// Advance payments: 'advance' lines add to the party's balance, 'adjust' lines use it against an order.
const n = (v) => Number(v) || 0;
const r2 = (v) => Math.round(v * 100) / 100;
const live = (a) => !a.cancelled_at;

// what is adjusted against each order, and what is still left per party
export function advanceMaps(list, source) {
  const byOrder = new Map(), left = new Map();
  for (const a of list || []) {
    if (!live(a) || a.source !== source) continue;
    left.set(a.party_key, r2((left.get(a.party_key) || 0) + (a.kind === "advance" ? n(a.amount) : -n(a.amount))));
    const o = source === "fr" ? a.fr_order_id : a.order_id;
    if (a.kind === "adjust" && o) byOrder.set(o, r2((byOrder.get(o) || 0) + n(a.amount)));
  }
  return { byOrder, left };
}

// parties with any advance, the ones with money left first
export function advanceParties(list, source) {
  const m = new Map();
  for (const a of (list || []).filter((x) => x.source === source)) {
    if (!m.has(a.party_key)) m.set(a.party_key, { key: a.party_key, party: a.party_name, got: 0, used: 0, lines: [] });
    const p = m.get(a.party_key); p.lines.push(a);
    if (live(a)) { if (a.kind === "advance") p.got += n(a.amount); else p.used += n(a.amount); }
  }
  return [...m.values()].map((p) => ({ ...p, left: r2(p.got - p.used), lines: p.lines.slice().sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))) }))
    .sort((a, b) => (b.left > 0) - (a.left > 0) || a.party.localeCompare(b.party));
}

// the amount offered when adjusting: what is pending on the order, but never more than the advance left
export const adjustOffer = (r, left) => r2(Math.max(0, Math.min(n(left), n(r.value) - n(r.received))));

export function parseAmount(v) {
  const t = String(v ?? "").replace(/[,₹\s]/g, ""), x = Number(t);
  return t && Number.isFinite(x) && x > 0 ? r2(x) : null;
}

// correcting an advance: the party's other lines stay, this one and the named adjustments change. lines = the party's lines, adj = { id: amount as typed }
export function editPlan(lines, id, amount, adj = {}) {
  const on = lines.filter(live), uses = on.filter((a) => a.kind === "adjust"), bad = uses.some((a) => a.id in adj && !parseAmount(adj[a.id]));
  const got = r2(on.filter((a) => a.kind === "advance").reduce((s, a) => s + (a.id === id ? n(amount) : n(a.amount)), 0));
  const used = r2(uses.reduce((s, a) => s + (a.id in adj ? n(parseAmount(adj[a.id])) : n(a.amount)), 0));
  const change = {}; for (const a of uses) if (a.id in adj && parseAmount(adj[a.id]) && parseAmount(adj[a.id]) !== n(a.amount)) change[a.id] = parseAmount(adj[a.id]);
  return { got, used, left: r2(got - used), change, bad };
}
