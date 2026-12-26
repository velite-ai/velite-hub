import { baseProduct, productKey } from "./prodProduct.js";
// Batch log: BOM products that look like a Batch Detail product (a person confirms the link), and the rows of the Excel download.
const grams = (s) => { const m = new Map(); for (let i = 0; i < s.length - 1; i++) { const g = s.slice(i, i + 2); m.set(g, (m.get(g) || 0) + 1); } return m; };
export function likeness(a, b) {
  if (!a || !b) return 0; if (a === b) return 1; if (a.length < 2 || b.length < 2) return 0;
  const x = grams(a), y = grams(b); let hit = 0; x.forEach((n, g) => { hit += Math.min(n, y.get(g) || 0); });
  return (2 * hit) / (a.length + b.length - 2);
}
const brand = (s) => productKey(baseProduct(s).split(/[\s-]+/)[0]);
// the brand word counts most: "PHOTOCROSS ..." is never offered for "ACNECAV ..."
export function suggestBom(product, firm, bom, n = 3) {
  const k = productKey(baseProduct(product)), b = brand(product); if (!k) return [];
  return bom.filter((x) => (firm === "VP" ? x.vp || !x.vh : x.vh || !x.vp))
    .map((x) => { const first = likeness(b, brand(x.name)), all = likeness(k, productKey(baseProduct(x.name))); return { ...x, first, score: first * 0.4 + all * 0.6 }; })
    .filter((x) => x.score >= 0.6 && x.first >= 0.6).sort((p, q) => q.score - p.score || p.name.localeCompare(q.name)).slice(0, n);
}
export const monthEnd = (m) => { if (!/^\d{4}-\d{2}$/.test(m || "")) return ""; const [y, k] = m.split("-").map(Number); return `${m}-${String(new Date(Date.UTC(y, k, 0)).getUTCDate()).padStart(2, "0")}`; };
export const toQuery = (f) => ({ q: f.q.trim(), in: f.in, ing: f.rm ? "" : f.ing.trim(), rm: f.rm?.id || "", firm: f.firm, from: f.from ? `${f.from}-01` : "", to: monthEnd(f.to), stage: f.stage, src: f.made ? "made" : "", party: f.party.trim(), view: f.view });
export const SOURCE = { made: "Formula used in Production", bom: "BOM app (indication only)" };
const mon = (d) => (d ? `${d.slice(5, 7)}/${d.slice(0, 4)}` : "");
export function logCsv(res, view) {
  const ing = res.ingredients || res.unknown != null;
  if (view === "products") return [["Company", "Product", "Generic name", "Approval no.", "Party", "Batches", "First made", "Last made", "Last batch no.", ...(ing ? ["Ingredients known from"] : [])],
    ...(res.products || []).map((r) => [r.firm, r.product, r.generic, r.approval, r.party, r.batches, mon(r.first), mon(r.last), r.last_no, ...(ing ? [SOURCE[r.ing_src] || ""] : [])])];
  return [["Company", "Batch no.", "Bulk no.", "Product", "Generic name", "Approval no.", "Party", "Mfg", "Exp", "Pieces", "Batch size", "Unit", "Stage", ...(ing ? ["Ingredients known from"] : [])],
    ...(res.rows || []).map((r) => [r.firm, r.batch_no, r.src === "bulk" ? "(bulk)" : r.bulk_no, r.product, r.generic, r.approval, r.party, mon(r.mfg), mon(r.exp), r.pieces, r.kg, r.unit, r.stage === "made" ? "Made" : "Planned", ...(ing ? [SOURCE[r.ing_src] || ""] : [])])];
}
