// Is a third-party order filled in tubes, or in something else (bottle, jar, airless ...)? Read from its packing items, unless the team has set it by hand (tpo_orders.pack_group).
export const PACK_GROUPS = [["tube", "Tube"], ["other", "Non-Tube"], ["unknown", "Not known yet"]];
export const GROUP_LABEL = Object.fromEntries(PACK_GROUPS);
const PRINT_ONLY = /^\s*(mono\s+|outer\s+|printed\s+)?(labels?|cartons?|(product\s+)?inserts?|stickers?|leaflets?|hologram|shipper)\b/i;
const CONTAINER = /\b(bottles?|jars?|airless|pumps?|droppers?|vials?|pouch(es)?|sachets?|containers?|roll[- ]?on|sticks?)\b/i;
// one packing item: "tube", "other", or null when it says nothing (label, carton, cap, tray ...). "BOTTLE WITH DROPPER AND GLASS TUBE" is a bottle.
export function itemGroup(name) {
  const s = String(name || "");
  if (!s.trim() || PRINT_ONLY.test(s)) return null;
  if (/^\s*(printed\s+)?tubes?\b/i.test(s)) return "tube";
  return CONTAINER.test(s) ? "other" : /\btubes?\b/i.test(s) ? "tube" : null;
}
// from the items alone; the pack size ("100 ml bottle") is used only when the items say nothing
export function autoGroup(items, packSize) {
  const g = (items || []).map(itemGroup);
  return g.includes("tube") ? "tube" : g.includes("other") ? "other" : itemGroup(packSize) || "unknown";
}
export const groupOf = (o, items) => (o.pack_group === "tube" || o.pack_group === "other" ? o.pack_group : autoGroup(items, o.pack_size));
export const groupCounts = (list, of) => list.reduce((m, x) => { m[of(x)] = (m[of(x)] || 0) + 1; return m; }, { tube: 0, other: 0, unknown: 0 });
