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
