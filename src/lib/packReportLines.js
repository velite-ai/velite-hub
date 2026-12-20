// Packing numbers for the daily report: what the floor entered in Production → Packing on that day.
// Returns { pack_filled:[line], pack_packed:[line], pack_inproc:[line] } where a line is { product, qty, unit, opt }.
export function packLinesFromDay(day) {
  const name = (r) => [r.product, r.pack].filter(Boolean).join(" ").trim();
  const num = (v) => Number(v) || 0;
  return {
    pack_filled: (day?.done || []).filter((r) => num(r.filled) > 0).map((r) => ({ product: name(r), qty: String(num(r.filled)), unit: "pcs", opt: "" })),
    pack_packed: (day?.done || []).filter((r) => num(r.packed) > 0).map((r) => ({ product: name(r), qty: String(num(r.packed)), unit: "pcs", opt: "" })),
    pack_inproc: (day?.inproc || []).map((r) => ({ product: name(r), qty: String(num(r.filled)), unit: "pcs", opt: `packed ${num(r.packed)} of ${num(r.target)}` })),
  };
}
