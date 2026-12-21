// Packing names typed on open orders that are not in the packing master, and the master names they probably mean. Pure functions.
const key = (s) => String(s || "").toLowerCase().replace(/\s+/g, " ").trim();
const words = (s) => key(s).replace(/[^a-z0-9 ]+/g, " ").split(" ").filter((w) => w.length > 1 && !["with", "and", "the", "of"].includes(w));

// the master names most like `name` (shared words, then closer length); at most `n`
export function suggestMaster(name, masterNames, n = 6) {
  const w = new Set(words(name));
  if (!w.size) return [];
  return masterNames.map((m) => { const mw = words(m); const hit = mw.filter((x) => w.has(x)).length; return { m, hit, score: hit / Math.max(w.size, mw.length || 1) }; })
    .filter((x) => x.hit > 0).sort((a, b) => b.score - a.score || a.m.length - b.m.length || a.m.localeCompare(b.m)).slice(0, n).map((x) => x.m);
}

// lines of open orders whose packing name is not in the master (the party's own material and blank names are fine)
export function unmatchedNames(lines, openOrderIds, masterNames) {
  const have = new Set(masterNames.map(key));
  const out = new Map();
  for (const l of lines) {
    const nm = String(l.item_type || "").trim();
    if (!nm || l.by_party || /^provided by party/i.test(nm) || !openOrderIds.has(l.order_id) || have.has(key(nm))) continue;
    const g = out.get(nm) || { name: nm, orders: new Set(), lines: 0 }; g.orders.add(l.order_id); g.lines += 1; out.set(nm, g);
  }
  return [...out.values()].map((g) => ({ name: g.name, orders: g.orders.size, orderIds: [...g.orders], lines: g.lines })).sort((a, b) => b.orders - a.orders || a.name.localeCompare(b.name));
}
export const exactMaster = (typed, masterNames) => masterNames.find((m) => key(m) === key(typed)) || null;
