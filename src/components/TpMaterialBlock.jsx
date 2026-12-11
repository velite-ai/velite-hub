import { useState } from "react";
import { supabase } from "../supabase";
import { toast } from "../lib/data";
import { useReadiness } from "../lib/readiness";
import { STATUS_COLOR, STATUS_LABEL } from "../lib/tpReadiness";
import { timeAgo } from "../lib/dates";

const n0 = (n) => Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 0 });
const kg = (n) => Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 });

// Material readiness of one order: packing against the Purchase app's stock, raw material needed (stock not entered yet), manual reservations.
export default function TpMaterialBlock({ orderId }) {
  const R = useReadiness(); const [qty, setQty] = useState({});
  if (!R) return null;
  const r = R.map.get(orderId);
  if (!R.ready) return <div className="small-muted">Checking the material…</div>;
  if (!r) return <div className="small-muted">Material is checked for open orders only.</div>;
  const reserve = async (l) => {
    const q = Number(String(qty[l.key] ?? "").replace(/,/g, ""));
    if (!(q > 0)) { toast("Enter how many pieces to reserve.", "err"); return; }
    const x = await supabase.from("tpo_pm_reserve").upsert({ order_id: orderId, purchase_key: l.key, qty: q }, { onConflict: "order_id,purchase_key" });
    if (x.error) { toast(x.error.message, "err"); return; }
    await R.reloadReserves(); setQty((s) => ({ ...s, [l.key]: "" })); toast("Reserved");
  };
  const release = async (l) => {
    const x = await supabase.from("tpo_pm_reserve").delete().eq("order_id", orderId).eq("purchase_key", l.key);
    if (x.error) { toast(x.error.message, "err"); return; }
    await R.reloadReserves(); toast("Reservation released");
  };
  const stamp = R.live.at || R.stockAsOf;
  return (
    <div>
      <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", marginBottom: 6 }}>
        <span className="tp-chip" style={{ background: STATUS_COLOR[r.status] }}>{r.packingDone && r.status === "ready" ? "Ready (packing stage done)" : STATUS_LABEL[r.status]}</span>
        <span className="small-muted">Packing stock from the Purchase app (Healthcare and Pharmaceuticals): {R.live.busy ? "checking…" : stamp ? `checked ${timeAgo(stamp)}` : "not checked yet"}.</span>
        <button type="button" className="btn-ghost sm" onClick={R.refresh} disabled={R.live.busy}>↻ Check stock now</button>
      </div>
      {R.live.error && <div className="rg-note amber" style={{ marginBottom: 6 }}>Live stock could not be read ({R.live.error}). The figures below are the last copy{R.stockAsOf ? `, from ${timeAgo(R.stockAsOf)}` : ""}.</div>}
      {r.reasons.map((x) => <div key={x} className="rg-note grey" style={{ marginBottom: 4 }}>{x}</div>)}
      {r.lines.length > 0 && <div className="table-wrap"><table className="tbl qc-tbl"><thead><tr><th>Packing item</th><th>Needed</th><th>In stock</th><th>For this order</th><th>Short</th><th>Reserve for this order</th></tr></thead>
        <tbody>{r.lines.map((l) => l.state === "nolink"
          ? <tr key={l.pmId}><td><b>{l.name}</b></td><td>{n0(l.need)}</td><td colSpan={4} className="small-muted">Not linked to a Purchase app item yet (Raw material needed → Match packing items)</td></tr>
          : <tr key={l.pmId} style={l.short > 0 ? { background: "#fef2f2" } : undefined}>
            <td><b>{l.material}</b></td><td>{n0(l.need)}</td><td>{n0(l.stock)} {l.unit}</td><td>{n0(l.allocated)}{l.reserved > 0 && <small className="small-muted"> (reserved {n0(l.reserved)})</small>}</td>
            <td style={l.short > 0 ? { color: "#b91c1c", fontWeight: 700 } : undefined}>{l.short > 0 ? n0(l.short) : "—"}</td>
            <td style={{ whiteSpace: "nowrap" }}><input className="form-inp" style={{ width: 90 }} inputMode="numeric" placeholder={l.reserved ? String(l.reserved) : "pcs"} value={qty[l.key] ?? ""} onChange={(e) => setQty((s) => ({ ...s, [l.key]: e.target.value }))} />{" "}
              <button type="button" className="btn-ghost sm" onClick={() => reserve(l)}>Reserve</button>{l.reserved > 0 && <> <button type="button" className="btn-ghost sm" onClick={() => release(l)}>Release</button></>}</td>
          </tr>)}</tbody></table></div>}
      <div className="small-muted" style={{ margin: "6px 0" }}>Estimates: pieces per batch × order quantity ÷ batch size, no wastage. Where two orders need the same item the stock goes to reservations first, then to the oldest order. A reservation ends when this order's Packing stage is done or the order closes.</div>
      {r.raw.length > 0 && <>
        <h4 className="tp-h" style={{ marginTop: 10 }}>Raw material needed <small className="small-muted">stock in hand is not entered yet, so it is not checked</small></h4>
        <div className="table-wrap"><table className="tbl qc-tbl"><thead><tr><th>Raw material</th><th>This order (kg)</th><th>All open batches together (kg)</th><th>Stock</th></tr></thead>
          <tbody>{r.raw.map((x) => <tr key={x.id}><td><b>{x.name}</b></td><td>{kg(x.kg)}</td><td>{kg(R.rawTotals.get(x.id))}</td><td className="small-muted">not entered</td></tr>)}</tbody></table></div></>}
    </div>);
}
