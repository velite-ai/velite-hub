import { PACK_GROUPS } from "../lib/packGroup";
// Packing type: All · Tube · Non-Tube (and "Not known yet" while there are any); counts = {tube, other, unknown}
export default function PackGroupTabs({ value, onChange, counts }) {
  const all = counts.tube + counts.other + counts.unknown;
  return (<div className="seg pgt"><span className="pgt-l">Packing type:</span>{[["", "All", all], ...PACK_GROUPS.map(([k, l]) => [k, l, counts[k]])].filter(([k, , n]) => k !== "unknown" || n > 0 || value === k)
    .map(([k, l, n]) => <button type="button" key={k || "all"} aria-pressed={value === k} className={`pgt-${k || "all"}${value === k ? " on" : ""}`} onClick={() => onChange(k)}>{l} <b>{n}</b></button>)}</div>);
}
