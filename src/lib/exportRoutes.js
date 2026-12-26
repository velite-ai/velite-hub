// Export: the ports and destinations remembered for each buyer (table exp_routes).
export const ROUTE_KEYS = ["entry_point", "port_discharge", "final_destination"];
const clean = (v) => String(v ?? "").trim();

// the buyer's saved routes, the one used last first
export const routesOf = (routes, partyId) => (partyId ? (routes || []).filter((r) => r.party_id === partyId).sort((a, b) => String(b.last_used || "").localeCompare(String(a.last_used || ""))) : []);

// Values for a buyer just chosen (or null when the buyer was cleared). auto = what the Hub itself filled before.
// A box the user typed in is never touched; an empty box, or one the Hub filled, takes the new buyer's value.
export function fillRoute(s, auto, routes, party) {
  const r = routesOf(routes, party?.id)[0], patch = {}, next = {};
  for (const k of ROUTE_KEYS) {
    const now = clean(s[k]), ours = !!clean(auto?.[k]) && now === clean(auto[k]);
    if (now && !ours) continue;
    const v = clean(r?.[k]) || (k === "entry_point" ? clean(party?.entry_point) : "");
    if (v !== now) patch[k] = v;
    if (v) next[k] = v;
  }
  return { patch, auto: next };
}

export const routeLabel = (r) => [r.port_discharge, r.final_destination].map(clean).filter(Boolean).join(" → ");
export const sameRoute = (s, r) => ["port_discharge", "final_destination"].every((k) => clean(s[k]).toLowerCase() === clean(r[k]).toLowerCase());

// ports already used for a country, to offer while typing
export function placesFor(routes, parties, country, key) {
  const ids = new Set((parties || []).filter((p) => p.country === country).map((p) => p.id));
  return [...new Map((routes || []).filter((r) => ids.has(r.party_id) && clean(r[key])).map((r) => [clean(r[key]).toLowerCase(), clean(r[key])])).values()].sort();
}
