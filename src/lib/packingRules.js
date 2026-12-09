// Decides which Purchase-app items are packing materials, and whether each is printed or unprinted.
// The same rules are copied into supabase/functions/purchase-sync/index.ts (tests run this copy).
const PRINTED = ["carton", "label", "tube", "insert", "hologram", "sticker", "box", "leaflet", "sleeve"];
const ORDER = ["bottle", "jar", "cap", "pump", "dropper", "plug", "tray", "tube", "carton", "label", "insert", "hologram", "sticker", "box", "leaflet", "sleeve", "brush", "tape", "lid"];

export const cleanName = (s) => String(s || "").replace(/\s+/g, " ").trim();
export const nameKey = (s) => cleanName(s).toUpperCase();

const has = (name, w) => (w === "box" ? /(^|[^A-Z])BOX\b|_BOX\b/i.test(name) : new RegExp(`\\b${w}s?\\b`, "i").test(name));

// returns { type, kind } or null when the item is not packing material
export function classifyPacking(name, itemType) {
  const n = cleanName(name);
  if (!n || /^formula\b/i.test(n)) return null;
  const first = n.split(/[\s_-]+/)[0].toLowerCase().replace(/[^a-z]/g, "");
  let type = ORDER.find((w) => first === w || first === w + "s") || null;
  if (!type && /^[A-Za-z]_BOX/i.test(n)) type = "box";
  if (!type && /^product\s+(tray|insert)/i.test(n)) type = /^product\s+tray/i.test(n) ? "tray" : "insert";
  if (!type && itemType !== "Others") type = ORDER.find((w) => has(n, w)) || null; // e.g. "50ML PET MILKY SLEEK WHITE BOTTLE"
  if (!type && itemType !== "Others" && /brush/i.test(n)) type = "brush"; // e.g. OCTOBRUSH
  if (!type) return null;
  return { type: type[0].toUpperCase() + type.slice(1), kind: PRINTED.includes(type) ? "Printed" : "Unprinted" };
}

// one row per distinct name (the same item is listed once per company in the Purchase app)
export function buildMaterials(items) {
  const seen = new Map(); let skipped = 0;
  for (const it of items || []) {
    const c = classifyPacking(it.name, it.item_type);
    if (!c) { skipped++; continue; }
    const k = nameKey(it.name);
    if (!seen.has(k)) seen.set(k, { purchase_key: k, material_name: cleanName(it.name), material_type: c.type, print_kind: c.kind, unit: it.unit || "Pcs" });
  }
  return { rows: [...seen.values()], skipped };
}
