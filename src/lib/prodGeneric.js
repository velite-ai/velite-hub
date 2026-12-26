// Generic formulas (Production): one actual production formula per approval number, with the brands made from it.
// The small rules here are the same as prod_apn_key / prod_apn_firm in supabase/production_v19.sql.
export const FIRMS = { VP: "Velite Pharmaceuticals (VP)", VH: "Velite Healthcare (VH)" };
export const apnKey = (t) => String(t ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
// VP... = Velite Pharmaceuticals, RVH-... / VH... = Velite Healthcare; anything else: "" (a person chooses)
export const apnFirm = (t) => { const k = apnKey(t); return /^VP\d/.test(k) ? "VP" : /^R?VH\d/.test(k) ? "VH" : ""; };
// an approval number written anywhere in the sheet ("Approval No: RVH-15"); "" when there is none, or more than one different number
export function findApproval(rows) {
  const by = new Map();
  for (const r of rows || []) for (const c of r || []) for (const m of String(c ?? "").matchAll(/\b(?:VP|R?VH)\s*-?\s*\d+\b/gi)) by.set(apnKey(m[0]), m[0].toUpperCase().replace(/\s+/g, ""));
  return by.size === 1 ? [...by.values()][0] : "";
}
export const findListed = (no, approvals) => { const k = apnKey(no); return k ? (approvals || []).find((a) => apnKey(a.no) === k) || null : null; };
// density: kg per litre, optional. Returns { value, error }
export function readDensity(t) {
  const s = String(t ?? "").trim(); if (!s) return { value: null, error: "" };
  const v = Number(s); return Number.isFinite(v) && v >= 0.5 && v <= 2 ? { value: v, error: "" } : { value: null, error: "Density must be between 0.5 and 2 kg per litre" };
}
export const litres = (kg, density) => (Number(kg) > 0 && Number(density) > 0 ? Math.round((Number(kg) / Number(density)) * 100) / 100 : null);
// what still stops a generic formula from being saved (besides the ingredient checks)
export function headBlockers({ approval, firm, name, density }, existing) {
  const out = [], f = apnFirm(approval);
  if (!/\d/.test(apnKey(approval))) out.push("Give the approval number");
  if (!firm) out.push("Choose the company: VP or VH");
  else if (f && f !== firm) out.push(`Approval number ${approval} belongs to ${f}, not ${firm}`);
  if (!existing && String(name ?? "").trim().length < 2) out.push("Give the generic name");
  const d = readDensity(density); if (d.error) out.push(d.error);
  return out;
}
// list search: generic name, approval number or any brand under it
export function matches(x, q) {
  const s = String(q ?? "").trim().toLowerCase(); if (!s) return true;
  if (`${x.name} ${x.approval_no || ""} ${(x.brands || []).join(" ")}`.toLowerCase().includes(s)) return true;
  const k = apnKey(s); return /\d/.test(k) && apnKey(x.approval_no).includes(k);
}
export const byApproval = (a, b) => String(a.approval_no || "").localeCompare(String(b.approval_no || ""), undefined, { numeric: true });
// how a formula is written in a list of formulas to choose from
export const formulaLabel = (x) => (x.kind === "third_party" ? `${x.name} (${x.party_name})` : x.kind === "generic" ? `${x.name} · generic · ${x.approval_no}` : x.name);
