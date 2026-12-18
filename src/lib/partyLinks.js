// Linking a master party to the same firm in the BOM app and the CRM. Matching only SUGGESTS; the team confirms every link.
export const APPS = [
  { app: "bom_client", col: "bom_client_ref", label: "BOM app client" },
  { app: "crm_client", col: "crm_client_ref", label: "CRM client" },
  { app: "crm_party", col: "crm_party_ref", label: "CRM ledger party" },
];
export const appInfo = (app) => APPS.find((a) => a.app === app);

const NOISE = new Set(["PVT", "PRIVATE", "LTD", "LIMITED", "LLP", "AND", "THE", "CO", "COMPANY", "M", "S", "MS"]);
// name without punctuation, spacing, "Pvt Ltd" style endings: "A.B. Pharma Pvt. Ltd." and "AB PHARMA PRIVATE LIMITED" read the same
export const normName = (s) => String(s ?? "").toUpperCase().replace(/&/g, " AND ").replace(/[^A-Z0-9]+/g, " ").trim().split(" ").filter((w) => w && !NOISE.has(w)).join("");
const gst = (s) => String(s ?? "").toUpperCase().replace(/\s/g, "");
const last10 = (s) => String(s ?? "").replace(/\D/g, "").slice(-10);

// how likely two records are the same firm: { score, why } or null. a, b: { name, gstin, city }
export function score(a, b) {
  const ga = gst(a.gstin), gb = gst(b.gstin);
  const na = normName(a.name), nb = normName(b.name);
  const sameCity = !!a.city && !!b.city && normName(a.city) === normName(b.city);
  if (ga.length === 15 && ga === gb) return { score: 100, why: "Same GSTIN" };
  if (na && na === nb) return { score: sameCity ? 90 : 80, why: sameCity ? "Same name and city" : "Same name" };
  if (na.length >= 6 && nb.length >= 6 && (na.includes(nb) || nb.includes(na))) return { score: sameCity ? 65 : 50, why: sameCity ? "Similar name, same city" : "Similar name" };
  return null;
}

// best candidates among app records for one master party; records already linked elsewhere are left out
export function suggestRecords(values, rows, taken = new Set(), limit = 4) {
  const me = { name: values.name, gstin: values.gstin, city: values.city };
  const out = [];
  for (const r of rows) { if (taken.has(r.ref)) continue; const m = score(me, r); if (m) out.push({ row: r, ...m }); }
  return out.sort((x, y) => y.score - x.score || x.row.name.localeCompare(y.row.name)).slice(0, limit);
}
// best master party for one app record. parties: [{ kind, key, values }]
export function suggestParties(rec, parties, limit = 3) {
  const me = { name: rec.name, gstin: rec.gstin, city: rec.city };
  const out = [];
  for (const p of parties) { const m = score(me, { name: p.values.name, gstin: p.values.gstin, city: p.values.city }); if (m) out.push({ party: p, ...m }); }
  return out.sort((x, y) => y.score - x.score).slice(0, limit);
}

// where the master and the app disagree about a linked firm (only fields both have)
export function mismatches(values, rec) {
  const out = [];
  const g1 = gst(values.gstin), g2 = gst(rec.gstin); if (g1 && g2 && g1 !== g2) out.push({ field: "GSTIN", master: g1, app: g2 });
  const p1 = last10(values.phone), p2 = last10(rec.phone); if (p1.length === 10 && p2.length === 10 && p1 !== p2) out.push({ field: "Phone", master: values.phone, app: rec.phone });
  const c1 = normName(values.city), c2 = normName(rec.city); if (c1 && c2 && c1 !== c2) out.push({ field: "City", master: values.city, app: rec.city });
  const e1 = String(values.email ?? "").trim().toLowerCase(), e2 = String(rec.email ?? "").trim().toLowerCase(); if (e1 && e2 && e1 !== e2) out.push({ field: "Email", master: values.email, app: rec.email });
  return out;
}
export const findRecords = (rows, q, limit = 8) => { const s = String(q ?? "").trim().toLowerCase(); if (s.length < 2) return []; return rows.filter((r) => [r.name, r.gstin, r.city, r.phone].join(" ").toLowerCase().includes(s)).slice(0, limit); };

// Safe to link in one go: the match is by GSTIN or by name AND city, it is the only such candidate for the record,
// the party has no link of this kind yet, and no other record wants the same party. Anything doubtful is left for a person.
export function exactMatches(recs, parties, linkedPartyKeys = new Set()) {
  const picked = [];
  for (const rec of recs) {
    const c = suggestParties(rec, parties, 3);
    const top = c[0];
    if (!top || top.score < 90 || (c[1] && c[1].score >= 90)) continue;
    if (linkedPartyKeys.has(`${top.party.kind}:${top.party.key}`)) continue;
    picked.push({ rec, party: top.party, why: top.why });
  }
  const count = new Map(); for (const p of picked) { const k = `${p.party.kind}:${p.party.key}`; count.set(k, (count.get(k) || 0) + 1); }
  return picked.filter((p) => count.get(`${p.party.kind}:${p.party.key}`) === 1);
}
