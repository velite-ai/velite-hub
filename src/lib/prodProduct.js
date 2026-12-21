// Product names for Production formulas: a formula is one per product, named after Batch Detail without the pack size.
// The pack-size rule is the same as prod_base_product in supabase/production_v13.sql.
const SIZE = /\s*[-+]?\s*\d+(?:[.,]\d+)?\s*(?:ml|gm|gms|gram|grams|g|kg|ltr|l)\.?\s*$/i;
export const baseProduct = (s) => String(s ?? "").trim().replace(SIZE, "").replace(/[\s+-]+$/, "");
export const productKey = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
// batchRows: [{name, n}] from Batch Detail (with pack size), tpo: brand names. Returns [{name, n, key}] sorted, one per product (most used spelling is shown).
export function buildProducts(batchRows = [], tpo = [], withTpo = false) {
  const by = new Map();
  for (const r of batchRows) {
    const base = baseProduct(r.name); const k = productKey(base); if (!k) continue;
    const g = by.get(k) || { key: k, n: 0, spell: new Map() };
    g.n += Number(r.n) || 0; g.spell.set(base, (g.spell.get(base) || 0) + (Number(r.n) || 0)); by.set(k, g);
  }
  const out = [...by.values()].map((g) => ({ key: g.key, n: g.n, name: [...g.spell.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0] }));
  if (withTpo) for (const b of tpo) { const k = productKey(b); if (k && !by.has(k)) { by.set(k, 1); out.push({ key: k, n: 0, name: String(b).trim(), tpo: true }); } }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}
export const findProduct = (name, list) => { const k = productKey(name); return k ? list.find((p) => p.key === k) || null : null; };
