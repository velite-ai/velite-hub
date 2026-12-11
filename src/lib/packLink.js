// Suggest which Purchase-app packing item a BOM packing item is. Names are only used to SUGGEST; the person confirms every link.
const UNIT = { G: "G", GM: "G", GMS: "G", GRAM: "G", GRAMS: "G", ML: "ML", KG: "KG", L: "L" };
export const squashName = (s) => String(s ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
// "15 G", "15GM", "15 gms" -> "15G"; "100 ML" -> "100ML"
export function sizesOf(s) {
  const out = new Set(); const t = String(s ?? "").toUpperCase().replace(/O(?=\d)/g, "0");
  for (const m of t.matchAll(/(\d+(?:\.\d+)?)\s*(GRAMS?|GMS?|G|ML|KG|L)\b/g)) out.add(`${Number(m[1])}${UNIT[m[2]]}`);
  return out;
}
const words = (s) => String(s ?? "").toUpperCase().replace(/\d+(?:\.\d+)?\s*(GRAMS?|GMS?|G|ML|KG|L)\b/g, " ").replace(/[^A-Z0-9]+/g, " ").split(" ").filter((w) => w && !/^\d+$/.test(w));
const TYPES = ["CARTON", "TUBE", "LABEL", "BOTTLE", "JAR", "CAP", "PUMP", "DROPPER", "INSERT", "HOLOGRAM", "STICKER", "BOX", "LEAFLET", "SLEEVE", "TRAY", "PLUG", "LID", "BRUSH", "TAPE"];
export const typeOf = (s) => { const w = words(s); return w.find((x) => TYPES.includes(x)) || null; };

// materials: [{ purchase_key, material_name, stock_qty, unit }] -> the best n candidates for one BOM item name, with a score 0..1
export function suggestPurchase(bomName, materials, n = 4) {
  const sq = squashName(bomName), A = new Set(words(bomName)), sa = sizesOf(bomName), ta = typeOf(bomName);
  if (!A.size) return [];
  const out = [];
  for (const m of materials) {
    const sm = squashName(m.material_name);
    if (sm === sq) { out.push({ m, score: 1, exact: true }); continue; }
    const B = new Set(words(m.material_name)); let inter = 0; A.forEach((w) => { if (B.has(w)) inter++; });
    if (!inter) continue;
    const jac = inter / (A.size + B.size - inter), sb = sizesOf(m.material_name);
    const sizeOk = sa.size && sb.size && [...sa].some((x) => sb.has(x)), sizeBad = sa.size && sb.size && !sizeOk;
    const typeOk = ta && typeOf(m.material_name) === ta, typeBad = ta && typeOf(m.material_name) && !typeOk;
    out.push({ m, score: Math.max(0, Math.min(0.99, jac * 0.7 + (sizeOk ? 0.2 : 0) + (typeOk ? 0.1 : 0) - (sizeBad ? 0.25 : 0) - (typeBad ? 0.3 : 0))), exact: false });
  }
  return out.sort((x, y) => y.score - x.score).slice(0, n);
}
