// Choosing a product from the common master (the BOM products, plus the other names already linked to them) in orders, quotes and batches.
// master = { formulas: [{ code, name, fill, unit, approval, approved }], names: [{ n, p, c }] } as sent by product_master_list().
import { keyOf, sizeOf, squash } from "./bomNeed.js";

const TAIL = /[\s\-–(]*(\d+(?:\.\d+)?)\s*(ml|gms?|grams?|g|kg|ltr|l)\.?\s*\)?\s*$/i, INSIDE = /\s(\d+(?:\.\d+)?)\s*(ml|gms?|grams?|g)\b\.?/i;
// "CLIMBAC ADVANCE SHAMPOO 100ML" -> name and pack size; "AZCYT SERUM 10ML (SAMPLE)" -> "AZCYT SERUM (SAMPLE)" and 10ML
export function splitName(text) {
  const s = String(text ?? "").trim().replace(/\s+/g, " "), m = [s.match(TAIL), s.match(INSIDE)].find((x) => x && s.slice(0, x.index).trim());
  return m ? { name: `${s.slice(0, m.index).trim()} ${s.slice(m.index + m[0].length).trim()}`.trim(), pack: `${m[1]}${/^g/i.test(m[2]) ? "G" : m[2].toUpperCase()}` } : { name: s, pack: "" };
}
const bareKey = (name, pack) => { const s = splitName(name), size = sizeOf(pack) ?? sizeOf(s.pack); return `${squash(s.name)}|${size ?? ""}`; };
// one approval number, or "" when the BOM has none or several in the field (a person must choose then)
export const oneApproval = (f) => { const t = String(f?.approval ?? "").trim(); return (t.match(/\d+/g) || []).length === 1 ? t : ""; };

export function makeIndex(master) {
  const all = (master?.formulas || []).map((f) => {
    const s = splitName(f.name), fill = Number(f.fill) || null, pack = s.pack || (fill ? `${fill}${/^g/i.test(f.unit || "") ? "G" : "ML"}` : "");
    return { ...f, base: s.name, pack, full: s.pack || !pack ? f.name : `${f.name} ${pack}`, hay: squash(f.name) };
  });
  const byCode = new Map(all.map((f) => [f.code, f]));
  // the same product entered twice in the BOM is offered once: the approved entry with an approval number wins
  const rank = (f) => (f.approved ? 2 : 0) + (f.approval ? 1 : 0), same = new Map();
  for (const f of all) { const k = bareKey(f.base, f.pack), had = same.get(k); if (!had || rank(f) > rank(had)) same.set(k, f); }
  const exact = new Map(), loose = new Map(), alias = [];
  for (const x of master?.names || []) {
    const f = byCode.get(x.c); if (!f) continue;
    exact.set(keyOf(x.n, x.p), f);
    const k = bareKey(x.n, x.p); loose.set(k, loose.has(k) && loose.get(k) !== f ? null : f);   // null: one name, two products
    if (squash(splitName(x.n).name) !== squash(f.base)) alias.push({ f, name: String(x.n).replace(/\s+/g, " ").trim(), hay: squash(`${x.n}${x.p || ""}`) });
  }
  const bare = new Set([...same.values()].map((f) => squash(f.base))); for (const a of alias) bare.add(squash(splitName(a.name).name));
  return { list: [...same.values()], byCode, same, exact, loose, alias, bare };
}
// Which BOM product is this name and pack size? { f, how }: how = "linked" (confirmed in Product Master) or "same" (written as in the BOM); null = not linked
export function productOf(ix, name, pack) {
  if (!ix || !String(name ?? "").trim()) return null;
  const k = bareKey(name, pack), linked = ix.exact.get(keyOf(name, pack)) || ix.loose.get(k); if (linked) return { f: linked, how: "linked" };
  const f = ix.same.get(k); return f ? { f, how: "same" } : null;
}
// BOM products for the words typed; `also` is the other name through which it was found (an earlier name, another spelling)
// mine = BOM products of the chosen party: shown before anything is typed, and first afterwards
export function searchProducts(ix, q, mine = [], n = 12) {
  const own = new Set(mine.map((f) => f.code));
  const w = String(q ?? "").toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean); if (!ix) return [];
  if (!w.length) return [...own].map((c) => ix.byCode.get(c)).filter(Boolean).sort((a, b) => a.name.localeCompare(b.name)).slice(0, 40).map((f) => ({ f, also: "" }));
  const has = (h) => w.every((x) => h.includes(x)), start = (h) => (h.startsWith(w[0]) ? 0 : 1), out = new Map();
  for (const f of ix.list) if (has(f.hay + squash(f.approval))) out.set(f.code, { f, also: "", s: start(f.hay) });
  for (const a of ix.alias) if (!out.has(a.f.code) && has(a.hay)) out.set(a.f.code, { f: a.f, also: a.name, s: start(a.hay) });
  return [...out.values()].sort((a, b) => Number(own.has(b.f.code)) - Number(own.has(a.f.code)) || a.s - b.s || Number(!!b.f.approved) - Number(!!a.f.approved) || a.f.name.localeCompare(b.f.name)).slice(0, n);
}
// names from the older lists that are not in the master yet
export function otherNames(ix, names, q, n = 8) {
  const w = String(q ?? "").toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean);
  return names.filter((x) => { const h = squash(x); return w.every((y) => h.includes(y)) && !productOf(ix, x, "") && !(ix && !splitName(x).pack && ix.bare.has(h)); }).slice(0, n);
}
// A product was chosen and its name was touched up afterwards ("... SERUM JAIN" -> "... SERUM"): still the same product while the first word and the pack size stay
export function stillPicked(f, name, pack) {
  if (!f) return false; const first = (s) => squash(String(s ?? "").trim().split(/[\s-]+/)[0]), s = splitName(name), size = sizeOf(pack) ?? sizeOf(s.pack), was = sizeOf(f.pack);
  return first(s.name) !== "" && first(s.name) === first(f.base) && (size == null || was == null || size === was);
}
