import { useMemo, useState } from "react";
import { supabase } from "../supabase";
import { useData, useTable, run, toast } from "../lib/data";
import { Modal } from "../components/ui";
import { isOpen, qtyOf } from "../lib/tpOrders";
import { bomPriceFor, valueOf } from "../lib/tpRules";
import { fmtDate } from "../lib/dates";

// Orders with no order value: where a price can be filled in from (BOM selling price first, then the agreed rate) and what is still missing. Nothing is written until Apply is pressed.
const inr = (n) => `₹${Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
const csvCell = (v) => { let s = String(v ?? ""); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

export default function TpValueGaps({ onClose, openOrder }) {
  const { tpoOrders, tpoCommercials } = useData();
  const maps = useTable("tpo_product_formula", { order: "brand_name", ascending: true });
  const aps = useTable("bom_approvals", { order: "approval_no", ascending: true });
  const prices = useTable("bom_formula_prices", { order: "code", ascending: true });
  const [scope, setScope] = useState("open"); const [picked, setPicked] = useState(null); const [busy, setBusy] = useState(false);
  const loading = maps.loading || aps.loading || prices.loading;
  const rows = useMemo(() => {
    if (loading) return [];
    return tpoOrders.rows.filter((o) => !o.deleted_at && !(Number(o.order_value) > 0) && (scope === "all" || isOpen(o))).map((o) => {
      const qty = qtyOf(o.order_qty) || Number(o.qty) || 0;
      const bom = bomPriceFor({ brand: o.brand_name, pack: o.pack_size, approval: o.retention_approval_number }, maps.rows, aps.rows, prices.rows);
      const c = o.party_id && o.product_id ? tpoCommercials.rows.find((x) => x.is_active && x.party_id === o.party_id && x.product_id === o.product_id && Number(x.rate_per_unit_ex_gst) > 0) : null;
      const agreed = c ? Number(c.rate_per_unit_ex_gst) : null;
      const price = bom ? Number(bom.price) : agreed; const source = bom ? "BOM selling price" : agreed ? "Agreed rate" : "";
      const state = !qty ? "noqty" : !price ? "noprice" : "ready";
      return { o, qty, bom, agreed, price, source, state, value: price && qty ? valueOf(qty, price) : null };
    }).sort((a, b) => (a.state === "ready" ? 0 : 1) - (b.state === "ready" ? 0 : 1) || String(a.o.company_name).localeCompare(String(b.o.company_name)));
  }, [loading, tpoOrders.rows, tpoCommercials.rows, maps.rows, aps.rows, prices.rows, scope]);
  // by default tick the rows that can use a BOM price; agreed-rate rows are left for you to tick
  const sel = picked || new Set(rows.filter((r) => r.state === "ready" && r.bom).map((r) => r.o.id));
  const toggle = (id) => setPicked((cur) => { const n = new Set(cur || sel); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const n = { ready: rows.filter((r) => r.state === "ready").length, bom: rows.filter((r) => r.state === "ready" && r.bom).length, noqty: rows.filter((r) => r.state === "noqty").length, noprice: rows.filter((r) => r.state === "noprice").length };
  const chosen = rows.filter((r) => r.state === "ready" && sel.has(r.o.id));
  const apply = async () => {
    if (!chosen.length || busy) return; setBusy(true); let ok = 0, bad = 0;
    for (const r of chosen) {
      const x = await supabase.from("tpo_orders").update({ order_price: String(r.price), order_value: r.value, qty: r.qty }).eq("id", r.o.id);
      if (x.error) { bad += 1; } else ok += 1;
    }
    setBusy(false); setPicked(null); tpoOrders.reload();
    toast(bad ? `${ok} orders filled, ${bad} could not be saved` : `${ok} orders filled`, bad ? "err" : undefined);
  };
  const download = () => {
    const head = ["Party", "Brand", "Pack", "Order date", "Batch status", "Quantity", "BOM selling price", "Agreed rate", "Result"];
    const body = rows.map((r) => [r.o.company_name, r.o.brand_name, r.o.pack_size, r.o.order_date || r.o.actual_order_date, r.o.batch_status, r.qty || "", r.bom ? r.bom.price : "", r.agreed ?? "",
      r.state === "ready" ? `Can fill from ${r.source}` : r.state === "noqty" ? "No quantity" : "No price found"]);
    const csv = "﻿" + [head, ...body].map((l) => l.map(csvCell).join(",")).join("\r\n");
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" })); a.download = `orders-without-value-${new Date().toISOString().slice(0, 10)}.csv`; a.click(); URL.revokeObjectURL(a.href);
  };
  return (
    <Modal wide title="Orders with no value" onClose={onClose} actions={<><button className="btn-ghost" onClick={download} disabled={!rows.length} style={{ marginRight: "auto" }}>⬇ Download for Excel</button><button className="btn-ghost" onClick={onClose}>Close</button>
      <button className="btn-primary" onClick={apply} disabled={busy || !chosen.length}>{busy ? "Saving…" : `Fill ${chosen.length} ${chosen.length === 1 ? "order" : "orders"}`}</button></>}>
      <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 8, flexWrap: "wrap" }}>
        <select className="inp inp-filter" value={scope} onChange={(e) => { setScope(e.target.value); setPicked(null); }}><option value="open">Open orders only</option><option value="all">Open and closed orders</option></select>
        <span className="small-muted"><b>{rows.length}</b> without a value · <b>{n.ready}</b> can be filled ({n.bom} from the BOM price) · <b>{n.noqty}</b> have no quantity · <b>{n.noprice}</b> have no price anywhere</span>
      </div>
      {!loading && prices.rows.length === 0 && <div className="rg-note amber" style={{ marginBottom: 8 }}>No BOM selling prices have arrived yet. Open <b>Raw material needed</b> once so the Hub reads them from the BOM app, then come back. Until then only agreed rates can be used.</div>}
      {scope === "all" && <div className="rg-note grey" style={{ marginBottom: 8 }}>Closed orders would get today's price, which may not be what was charged then. Check them before ticking.</div>}
      {loading ? <div className="loading">Loading…</div> : rows.length === 0 ? <div className="rg-note green">Every {scope === "open" ? "open " : ""}order has a value.</div> : (
        <div className="table-wrap" style={{ maxHeight: "55vh", overflow: "auto" }}><table className="tbl qc-tbl"><thead><tr><th /><th>Party</th><th>Brand</th><th>Order date</th><th>Qty</th><th>Price found</th><th>Value</th><th>Result</th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.o.id}>
              <td>{r.state === "ready" && <input type="checkbox" checked={sel.has(r.o.id)} onChange={() => toggle(r.o.id)} />}</td>
              <td><b>{r.o.company_name}</b></td><td>{r.o.brand_name}{r.o.pack_size ? ` · ${r.o.pack_size}` : ""}</td><td>{fmtDate(r.o.order_date || r.o.actual_order_date)}</td><td>{r.qty || "—"}</td>
              <td>{r.price ? <>₹{r.price} <small className="small-muted">{r.source}</small></> : "—"}</td><td>{r.value ? inr(r.value) : "—"}</td>
              <td>{r.state === "ready" ? <span style={{ color: "#15803d" }}>Can fill</span> : <button type="button" className="btn-ghost sm" onClick={() => { onClose(); openOrder?.(r.o.id); }}>{r.state === "noqty" ? "Add quantity →" : "Add price →"}</button>}</td>
            </tr>))}</tbody></table></div>)}
      <div className="small-muted" style={{ marginTop: 8 }}>Filling sets the price per piece and the value (quantity × price) on each ticked order. Every change goes into the order's history.</div>
    </Modal>);
}
