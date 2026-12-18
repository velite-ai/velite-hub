// Dispatch board <-> Party master: picking a master party, and what its profile fills in.
import { view, norm } from "./partyMaster.js";

const clean = (s) => String(s ?? "").trim();

// master parties for the picker: third-party or franchisee, active ones, sorted by name
export function partyOptions(source, tpoParties, frPartners) {
  const rows = source === "fr"
    ? frPartners.filter((p) => p.is_active !== false).map((p) => ({ key: p.code, name: p.name, sub: [p.code, p.city].filter(Boolean).join(" · ") }))
    : tpoParties.filter((p) => p.is_active !== false).map((p) => ({ key: p.id, name: p.name, sub: [p.location, p.state].filter(Boolean).join(", ") }));
  return rows.filter((r) => clean(r.name)).sort((a, b) => a.name.localeCompare(b.name));
}

// the master party an entry is linked to (or null)
export function linkedParty(entry, tpoParties, frPartners) {
  if (!entry) return null;
  if (entry.source === "fr") return entry.fr_partner_code ? frPartners.find((p) => p.code === entry.fr_partner_code) || null : null;
  return entry.tpo_party_id ? tpoParties.find((p) => p.id === entry.tpo_party_id) || null : null;
}

// typed name -> master party when exactly one has that name (ignoring case, spacing, punctuation)
export function matchByName(name, source, tpoParties, frPartners) {
  const n = norm(name); if (!n) return null;
  const list = source === "fr" ? frPartners : tpoParties;
  const hit = list.filter((p) => norm(p.name) === n);
  return hit.length === 1 ? hit[0] : null;
}

// first of "TCI, VRL; Gati" style lists
export const firstCarrier = (s) => clean(String(s ?? "").split(/[,;\n/]+/)[0]);

// what the master profile suggests for a dispatch entry. Only values the master actually holds.
export function dispatchPrefill(source, base, profile) {
  const v = view(source === "fr" ? "franchisee" : "third_party", base, profile);
  const out = {};
  if (clean(v.dispatch_through)) out.instruction = clean(v.dispatch_through);
  const t = firstCarrier(v.usual_transporters); if (t) out.transporter = t;
  const note = [clean(v.destination_station) && `Station: ${clean(v.destination_station)}`, clean(v.special_instructions)].filter(Boolean).join(" · ");
  if (note) out.note = note;
  return out;
}

// apply a prefill without overwriting what someone already typed
export const applyPrefill = (form, pre) => { const next = { ...form }; for (const k of Object.keys(pre)) if (!clean(next[k])) next[k] = pre[k]; return next; };

export const unlinkedCount = (entries, tpoParties, frPartners) => entries.filter((e) => !e.cancelled_at && !e.dispatched_on && !linkedParty(e, tpoParties, frPartners)).length;

// products to suggest for a third-party party: first what is on its open orders, then (on request) its whole agreed range
export function partyProducts(partyId, orders, commercials, products) {
  if (!partyId) return { ordered: [], range: [] };
  const byId = new Map(products.map((p) => [p.id, p]));
  const label = (p) => [p.brand_name, p.pack_size].filter(Boolean).join(" · ");
  const seen = new Set(); const ordered = [];
  for (const o of orders) {
    if (o.party_id !== partyId || o.deleted_at || o.order_status === "Closed") continue;
    const p = o.product_id ? byId.get(o.product_id) : null;
    const name = clean(o.brand_name) || (p ? p.brand_name : ""); if (!name) continue;
    const key = o.product_id || name.toLowerCase(); if (seen.has(key)) continue; seen.add(key);
    ordered.push({ key, name, label: p ? label(p) : name, orderId: o.id, qty: o.order_qty ?? null });
  }
  const range = []; const rs = new Set();
  for (const c of commercials) {
    if (c.party_id !== partyId || !c.is_active || rs.has(c.product_id)) continue;
    const p = byId.get(c.product_id); if (!p || p.is_active === false) continue; rs.add(c.product_id);
    range.push({ key: p.id, name: p.brand_name, label: label(p), ordered: seen.has(p.id) });
  }
  range.sort((a, b) => a.name.localeCompare(b.name));
  return { ordered, range };
}
