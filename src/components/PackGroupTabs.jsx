import { PACK_GROUPS } from "../lib/packGroup";
// All · Tube · Non-Tube (and "Not known yet" while there are any); counts = {tube, other, unknown}
export default function PackGroupTabs({ value, onChange, counts }) {
  const all = counts.tube + counts.other + counts.unknown;
  return (<div className="seg" style={{ display: "inline-flex" }}>{[["", "All", all], ...PACK_GROUPS.map(([k, l]) => [k, l, counts[k]])].filter(([k, , n]) => k !== "unknown" || n > 0 || value === k)
    .map(([k, l, n]) => <button type="button" key={k || "all"} className={value === k ? "on" : ""} onClick={() => onChange(k)}>{l} <b>{n}</b></button>)}</div>);
}
