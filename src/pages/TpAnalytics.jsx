import { Fragment, useMemo, useState } from "react";
import { useData } from "../lib/data";
import { fmtDate, todayISO } from "../lib/dates";
import { Empty } from "../components/ui";
import { ORDER_TYPES, withLivePacking } from "../lib/tpOrders";
import { categorySummary, categoryOrders, packingShortage, shortageDrilldown, ordersWithShortage, retentionGrouping, ingredientGrouping, dormantParties, dormantProducts } from "../lib/tpAnalytics";

// Third-party orders: the analytics views of the old order tracker. Each view is a table; tick a row to see the orders behind it; Download gives a CSV.
const inr = (n) => `₹${Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
const VIEWS = [["category", "📊 By category"], ["packing", "📦 Packing shortage"], ["shortage", "⚠️ Orders with shortage"], ["retention", "📑 By approval no."], ["ingredients", "🧪 By ingredient"], ["dormant-parties", "😴 Quiet parties"], ["dormant-products", "😴 Quiet products"]];
const csvCell = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
function download(name, head, rows) {
  const text = [head, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob(["﻿" + text], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a"); a.href = url; a.download = `${name}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function Analytics({ openOrder }) {
  const { tpoOrders, tpoPacking, tpoParties, tpoProducts, tpoCommercials, tpoPackingMaterials } = useData();
  const today = todayISO();
  const [view, setView] = useState("category"); const [open, setOpen] = useState(null); const [months, setMonths] = useState(3);
  const [f, setF] = useState({ type: "", classification: "", brand: "", from: "", to: "" });
  const set = (k) => (e) => { setF((x) => ({ ...x, [k]: e.target.value })); setOpen(null); };
  const orders = useMemo(() => withLivePacking(tpoOrders.rows, tpoPacking.rows, tpoPackingMaterials.rows), [tpoOrders.rows, tpoPacking.rows, tpoPackingMaterials.rows]), mats = tpoPacking.rows;
  const classes = useMemo(() => [...new Set(orders.map((o) => o.classification).filter(Boolean))].sort(), [orders]);
  const OrderLine = ({ o, extra }) => (
    <div className="qc-row" style={{ cursor: "pointer" }} onClick={() => openOrder(o)}>
      <span className="qc-row-main"><b>{o.company_name}</b><small>{o.brand_name} {o.pack_size ? `· ${o.pack_size}` : ""} · {o.order_qty || "?"} pcs{o.actual_order_date ? ` · ordered ${fmtDate(o.actual_order_date)}` : ""}{o.expected_dispatch_date ? ` · dispatch ${fmtDate(o.expected_dispatch_date)}` : ""}</small></span>
      <span className="small-muted">{extra}</span>
    </div>);

  // every view is { head, rows: [{ key, cells, csv, detail }] }
  const table = useMemo(() => {
    if (view === "category") return { name: "orders-by-category", head: ["Category", "Orders", "Open", "Value", "Delayed", "Packing short"], rows: categorySummary(orders, f, today).map((c) => ({ key: c.classification, cells: [<b key="n">{c.classification}</b>, c.total_orders, c.open_orders, inr(c.total_order_value), c.delayed_orders, c.packing_shortage_orders], csv: [c.classification, c.total_orders, c.open_orders, c.total_order_value, c.delayed_orders, c.packing_shortage_orders], detail: () => categoryOrders(orders, c.classification, f).slice(0, 60).map((o) => <OrderLine key={o.id} o={o} extra={`${o.order_status} · ${inr(o.order_value)}`} />) })) };
    if (view === "packing") return { name: "packing-shortage", head: ["Brand", "Item", "Required", "Available", "Short", "Orders affected"], rows: packingShortage(orders, mats, f).map((p) => ({ key: `${p.brand_name}||${p.item_type}`, cells: [<b key="b">{p.brand_name}</b>, p.item_type, p.total_required, p.total_available, <b key="s" style={{ color: p.total_short ? "#b91c1c" : undefined }}>{p.total_short}</b>, p.impacted_orders_count], csv: [p.brand_name, p.item_type, p.total_required, p.total_available, p.total_short, p.impacted_orders_count], detail: () => shortageDrilldown(orders, mats, p.brand_name, p.item_type, f).map((x) => <OrderLine key={x.order.id} o={x.order} extra={`short ${x.short_qty} of ${x.required_qty}`} />) })) };
    if (view === "shortage") return { name: "orders-with-packing-shortage", head: ["Party", "Brand", "Dispatch", "Type", "Short items"], rows: ordersWithShortage(orders, mats, f).map((o) => ({ key: o.id, onRow: () => openOrder(o), cells: [<b key="p">{o.company_name}</b>, o.brand_name, o.expected_dispatch_date ? fmtDate(o.expected_dispatch_date) : "—", o.order_type || "—", o.shortage_items.map((i) => `${i.item_type} (${i.short_qty})`).join(", ") || "—"], csv: [o.company_name, o.brand_name, o.expected_dispatch_date || "", o.order_type || "", o.shortage_items.map((i) => `${i.item_type} (${i.short_qty})`).join("; ")] })) };
    if (view === "retention") return { name: "orders-by-approval-number", head: ["Approval no.", "Brands", "Orders", "Quantity", "Value"], rows: retentionGrouping(orders, f).map((r) => ({ key: r.retention_number, cells: [<b key="r">{r.retention_number}</b>, r.brands.slice(0, 4).join(", ") + (r.brands.length > 4 ? ` +${r.brands.length - 4}` : ""), r.order_count, r.total_qty.toLocaleString("en-IN"), inr(r.total_value)], csv: [r.retention_number, r.brands.join("; "), r.order_count, r.total_qty, r.total_value], detail: () => orders.filter((o) => !o.deleted_at && String(o.retention_approval_number || "").trim() === r.retention_number).slice(0, 60).map((o) => <OrderLine key={o.id} o={o} extra={inr(o.order_value)} />) })) };
    if (view === "ingredients") return { name: "orders-by-ingredient", head: ["Ingredient", "Orders"], rows: ingredientGrouping(orders, f).map((i) => ({ key: i.ingredient, cells: [<b key="i">{i.ingredient}</b>, i.order_count], csv: [i.ingredient, i.order_count], detail: () => i.orders.slice(0, 60).map((o) => <OrderLine key={o.id} o={o} extra={o.order_type || ""} />) })) };
    if (view === "dormant-parties") { const d = dormantParties(tpoParties.rows, orders, months, today); return { name: `parties-no-order-${months}-months`, note: `${d.list.length} of ${d.total} active parties have no order since ${fmtDate(d.cutoff)}.`, head: ["Party", "Location", "Last order"], rows: d.list.map((p) => ({ key: p.id, cells: [<b key="p">{p.name}</b>, [p.location, p.state].filter(Boolean).join(", ") || "—", p.last_order_date ? fmtDate(p.last_order_date) : "never"], csv: [p.name, [p.location, p.state].filter(Boolean).join(", "), p.last_order_date || ""] })) }; }
    const d = dormantProducts(tpoCommercials.rows, tpoParties.rows, tpoProducts.rows, orders, months, today);
    return { name: `party-products-no-order-${months}-months`, note: `${d.list.length} of ${d.total} agreed party and product pairs have had no order since ${fmtDate(d.cutoff)}.`, head: ["Party", "Product", "List", "Rate ex GST", "Last order"], rows: d.list.map((x) => ({ key: x.id, cells: [<b key="p">{x.party_name}</b>, x.product_name, x.source_list || "—", x.rate != null ? `₹${x.rate}` : "—", x.last_order_date ? fmtDate(x.last_order_date) : "never"], csv: [x.party_name, x.product_name, x.source_list || "", x.rate ?? "", x.last_order_date || ""] })) };
  }, [view, orders, mats, f, months, today, tpoParties.rows, tpoProducts.rows, tpoCommercials.rows]); // eslint-disable-line
  const dormant = view.startsWith("dormant");
  return (
    <>
      <div className="tk-views qc-tabs" style={{ marginBottom: 8 }}>{VIEWS.map(([k, l]) => <button key={k} className={view === k ? "on" : ""} onClick={() => { setView(k); setOpen(null); }}>{l}</button>)}</div>
      <div className="qc-filters" style={{ marginBottom: 8, flexWrap: "wrap" }}>
        {dormant ? <label className="small-muted">No order in the last <select className="inp inp-filter" style={{ display: "inline-block", width: "auto" }} value={months} onChange={(e) => setMonths(Number(e.target.value))}>{[1, 2, 3, 6, 9, 12].map((m) => <option key={m} value={m}>{m} month{m > 1 ? "s" : ""}</option>)}</select></label> : (<>
          <select className="inp inp-filter" value={f.type} onChange={set("type")}><option value="">Any type</option>{ORDER_TYPES.map((v) => <option key={v}>{v}</option>)}</select>
          {view !== "category" && <select className="inp inp-filter" value={f.classification} onChange={set("classification")}><option value="">Any category</option>{classes.map((v) => <option key={v}>{v}</option>)}</select>}
          <input className="inp inp-filter" placeholder="Brand contains…" value={f.brand} onChange={set("brand")} />
          {["category", "retention", "shortage"].includes(view) && <><label className="small-muted">{view === "shortage" ? "Dispatch from" : "Ordered from"} <input className="inp inp-filter" type="date" style={{ width: "auto" }} value={f.from} onChange={set("from")} /></label><label className="small-muted">to <input className="inp inp-filter" type="date" style={{ width: "auto" }} value={f.to} onChange={set("to")} /></label></>}</>)}
        <button className="btn-ghost sm" disabled={!table.rows.length} onClick={() => download(table.name, table.head, table.rows.map((r) => r.csv))}>⬇ Download (Excel / CSV)</button>
      </div>
      {view === "packing" && <div className="small-muted" style={{ marginBottom: 6 }}>Open orders only. Orders that are closed, cancelled or marked "Order Closed" are left out, so old orders do not show as short.</div>}
      {table.note && <div className="small-muted" style={{ marginBottom: 6 }}>{table.note}</div>}
      {tpoOrders.loading ? <div className="loading">Loading…</div> : table.rows.length === 0 ? <Empty>Nothing to show for these filters.</Empty> : (
        <div className="table-wrap"><table className="tbl qc-tbl"><thead><tr>{table.head.map((h) => <th key={h}>{h}</th>)}</tr></thead>
          <tbody>{table.rows.slice(0, 400).map((r) => (<Fragment key={r.key}>
            <tr key={r.key} style={{ cursor: r.detail || r.onRow ? "pointer" : undefined, background: open === r.key ? "#f0fdfa" : undefined }} onClick={() => (r.onRow ? r.onRow() : r.detail && setOpen(open === r.key ? null : r.key))}>{r.cells.map((c, i) => <td key={i}>{c}</td>)}</tr>
            {open === r.key && r.detail && <tr key={`${r.key}-d`}><td colSpan={table.head.length} style={{ background: "#f8fafc" }}>{r.detail()}</td></tr>}</Fragment>))}</tbody></table>
          {table.rows.length > 400 && <div className="small-muted" style={{ padding: 8 }}>Showing the first 400 of {table.rows.length}. Download for the whole list.</div>}</div>)}
    </>
  );
}
