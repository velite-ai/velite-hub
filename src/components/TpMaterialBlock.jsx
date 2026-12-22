import { useReadiness } from "../lib/readiness";
import { STATUS_COLOR, STATUS_LABEL } from "../lib/tpReadiness";
import { timeAgo } from "../lib/dates";

const kg = (n) => Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 });

// Above the packing list: is everything there, and how fresh is the Purchase app's stock
export function StockHead({ result }) {
  const R = useReadiness(); if (!R) return null;
  const stamp = R.live.at || R.stockAsOf, r = result;
  return (<div style={{ marginBottom: 8 }}>
    <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
      {r && <span className="tp-chip" style={{ background: STATUS_COLOR[r.status] }}>{r.packingDone ? "Ready (packing stage done)" : STATUS_LABEL[r.status]}</span>}
      <span className="small-muted">Stock from the Purchase app: {R.live.busy ? "checking…" : stamp ? `checked ${timeAgo(stamp)}` : "not checked yet"}.</span>
      <button type="button" className="btn-ghost sm" onClick={R.refresh} disabled={R.live.busy}>↻ Check stock now</button>
    </div>
    {R.live.error && <div className="rg-note amber">Live stock could not be read ({R.live.error}). The figures below are the last copy{R.stockAsOf ? `, from ${timeAgo(R.stockAsOf)}` : ""}.</div>}
    {r?.reasons.length > 0 && <div className="rg-note amber">{r.reasons.join(" · ")}</div>}
  </div>);
}

// Raw material the formula needs for this order: closed until someone opens it. Its stock is not entered in the Hub, so it is never checked.
export function RawNeeded({ result }) {
  const R = useReadiness(); if (!R || !result) return null;
  return (<details className="pk-raw"><summary>Raw material needed{R.canFormulas && result.raw.length ? ` (${result.raw.length})` : ""}</summary>
    {!R.canFormulas ? <div className="small-muted">🔒 Raw material formulas and calculations are visible only to people the owner has allowed.</div>
      : !result.raw.length ? <div className="small-muted">{result.rawWhy || "The formula lists no raw material."}</div> : <>
        <div className="small-muted" style={{ margin: "6px 0" }}>Worked out from the BOM formula, without wastage. Raw material stock is not entered yet, so it is not checked.</div>
        <div className="table-wrap"><table className="tbl qc-tbl"><thead><tr><th>Raw material</th><th>This order (kg)</th><th>All open batches together (kg)</th></tr></thead>
          <tbody>{result.raw.map((x) => <tr key={x.id}><td><b>{x.name}</b></td><td>{kg(x.kg)}</td><td>{kg(R.rawTotals.get(x.id))}</td></tr>)}</tbody></table></div></>}
  </details>);
}
