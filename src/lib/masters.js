// Masters tab: packing materials (from the purchase items) and Third-Party parties (from the Third-Party master). Read-only helpers.
export const normKey = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "");
export const FIRM_NAMES = { VH: "Healthcare", VP: "Pharmaceuticals", VS: "Sciences", VI: "India" };

// The same packing item is held once per firm: show it once with its firms. Raw materials are not packing.
export function groupPacking(items) {
  const m = new Map();
  for (const it of items || []) {
    if (!it || /raw material/i.test(it.item_type || "")) continue;
    const k = normKey(it.name); if (!k) continue;
    let g = m.get(k);
    if (!g) { g = { key: k, name: String(it.name).replace(/\s+/g, " ").trim(), types: new Set(), units: new Set(), firms: new Set(), lastDate: null, lastVendor: null, stock: 0, n: 0 }; m.set(k, g); }
    g.n++; if (it.item_type) g.types.add(it.item_type); if (it.unit) g.units.add(it.unit); if (it.firm) g.firms.add(it.firm);
    g.stock += Number(it.stock) || 0;
    if (it.lp_date && (!g.lastDate || it.lp_date > g.lastDate)) { g.lastDate = it.lp_date; g.lastVendor = it.lp_vendor || null; }
  }
  return [...m.values()].map((g) => ({ ...g, types: [...g.types].sort(), units: [...g.units].sort(), firms: [...g.firms].sort() })).sort((a, b) => a.name.localeCompare(b.name));
}

// Third-Party parties that look like the same party: same name once spacing / case / punctuation is ignored, or the same GST number.
export function partyDuplicates(parties) {
  const byName = new Map(), byGst = new Map(), flag = new Map();
  const add = (map, key, p) => { if (!key) return; (map.get(key) || map.set(key, []).get(key)).push(p); };
  for (const p of parties || []) { add(byName, normKey(p.name), p); add(byGst, String(p.gst_no || "").replace(/\s+/g, "").toUpperCase(), p); }
  for (const [, list] of byName) if (list.length > 1) for (const p of list) flag.set(p.id, "Same name as another party");
  for (const [, list] of byGst) if (list.length > 1) for (const p of list) flag.set(p.id, flag.has(p.id) ? flag.get(p.id) + "; same GST number" : "Same GST number as another party");
  return flag;
}
