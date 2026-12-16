import { useState } from "react";
import { useData, run, toast } from "../lib/data";
import { supabase } from "../supabase";
import { todayISO } from "../lib/dates";
import { dashboardOf, isAwaitingDispatch, isOpen } from "../lib/tpOrders";
import { Dashboard, Orders } from "./TpOrders";
import TpWaInbox, { useWaMessages } from "../components/TpWaInbox";
import { Parties, Products, Commercials, Approvals, EqProducts, VeliteProducts, PackingMaterials } from "./TpMasters";
import Analytics from "./TpAnalytics";
import TpBom from "./TpBom";
import { ReadinessProvider } from "../lib/readiness";

// Packing go-ahead: the packing incharge answers, per open order, whether the packing material is ready. The database function stamps name and time and changes nothing else.
function PackGoAhead() {
  const { tpoOrders, tpoPacking } = useData();
  const [filter, setFilter] = useState("todo"); const [q, setQ] = useState(""); const [busy, setBusy] = useState("");
  const lines = {}; tpoPacking.rows.forEach((l) => { (lines[l.order_id] ||= []).push(l); });
  const all = tpoOrders.rows.filter((o) => !o.deleted_at && isOpen(o));
  const list = all.filter((o) => (filter === "all" || (filter === "todo" ? !o.pack_go_status : o.pack_go_status === filter))
    && (!q.trim() || [o.company_name, o.brand_name, o.pack_size].join(" ").toLowerCase().includes(q.trim().toLowerCase())));
  const n = (k) => all.filter((o) => (k === "todo" ? !o.pack_go_status : o.pack_go_status === k)).length;
  const give = async (o, status) => {
    let note = null;
    if (status === "hold") { note = window.prompt("Why is it on hold? (for example: cartons short, label not received)"); if (note == null) return; if (!note.trim()) { toast("Write the reason for the hold", "err"); return; } }
    setBusy(o.id);
    const r = await run(supabase.rpc("tpo_pack_goahead", { p_order: o.id, p_status: status, p_note: note }), status === "go" ? "Go-ahead given" : "Put on hold");
    setBusy(""); if (r.ok) tpoOrders.reload();
  };
  const fmt = (v) => (v ? new Date(v).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true }) : "");
  return (
    <div className="pg-go">
      <div className="qc-filters" style={{ marginBottom: 10 }}>
        <div className="seg">{[["todo", "Waiting for you"], ["go", "Go ahead"], ["hold", "On hold"], ["all", "All open"]].map(([k, l]) => <button key={k} className={filter === k ? "on" : ""} onClick={() => setFilter(k)}>{l} <span className="fcount">{k === "all" ? all.length : n(k)}</span></button>)}</div>
        <input className="inp inp-filter" style={{ flex: 1, minWidth: 180 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="🔎 Search party, product…" />
      </div>
      {list.length === 0 ? <div className="small-muted">No orders here.</div> : list.map((o) => (
        <div key={o.id} className="pg-card">
          <div className="pg-head">
            <div><b>{o.company_name}</b> · {o.brand_name}{o.pack_size ? ` · ${o.pack_size}` : ""}<small className="small-muted"> · qty {o.order_qty ?? o.qty ?? "—"}{o.expected_dispatch_date ? ` · dispatch ${o.expected_dispatch_date}` : ""}</small></div>
            <div className="pg-act">
              {o.pack_go_status && <span className={"pg-state " + o.pack_go_status}>{o.pack_go_status === "go" ? "Go ahead" : "On hold"}<small> {o.pack_go_by_name} · {fmt(o.pack_go_at)}</small></span>}
              <button className="btn-primary sm" disabled={busy === o.id || o.pack_go_status === "go"} onClick={() => give(o, "go")}>✅ Go ahead</button>
              <button className="btn-ghost sm" disabled={busy === o.id} onClick={() => give(o, "hold")}>⏸ Hold</button>
            </div>
          </div>
          {o.pack_go_status === "hold" && o.pack_go_note && <div className="pg-note">Reason: {o.pack_go_note}</div>}
          <div className="table-wrap"><table className="tbl qc-tbl"><thead><tr><th>Packing item</th><th>Needed</th><th>Available</th><th>Status</th><th>Expected</th></tr></thead>
            <tbody>{(lines[o.id] || []).length === 0 ? <tr><td colSpan={5} className="small-muted">No packing lines entered for this order.</td></tr>
              : lines[o.id].map((l) => <tr key={l.id}><td>{l.item_type}{l.by_party ? <small className="small-muted"> · by the party</small> : null}</td><td>{l.required_qty ?? "—"}</td><td>{l.available_qty ?? "—"}</td><td>{l.availability_status || "—"}</td><td>{l.expected_date || "—"}</td></tr>)}</tbody></table></div>
        </div>))}
    </div>
  );
}

// Read-only planning view for the people an owner ticked in Admin: only the reports they need, nothing else of the Third-Party module
export function TpoViewer() {
  const { tpoViews, tpoOrders } = useData();
  const TABS = [["needs", "🧪", "Raw material needed", "Exact raw material for the pending orders, from the BOM formulas"], ["packing", "📦", "Packing Materials", "Packing materials, their stock and the open orders that need them"], ["goahead", "✅", "Packing go-ahead", "For each open order: is the packing material ready? Give the go-ahead or put it on hold."]].filter((t) => tpoViews.includes(t[0]) || (t[0] === "goahead" && tpoViews.includes("packing"))); // whoever sees Packing Materials also gets the go-ahead tab
  const [view, setView] = useState(TABS[0]?.[0]);
  const cur = TABS.find((t) => t[0] === view) || TABS[0];
  if (!cur) return null;
  return (
    <div className="nx nx-ind">
      <aside className="nx-side">
        <div className="nx-brand"><span className="nx-logo">📋</span><div><b>Material planning</b><small>View only</small></div></div>
        {TABS.map((t) => <button key={t[0]} className={`nx-link${cur[0] === t[0] ? " on" : ""}`} onClick={() => setView(t[0])}><span>{t[1]}</span>{t[2]}</button>)}
        <div className="nx-side-foot">You can look and download. Changes are made by the owner.</div>
      </aside>
      <div className="nx-main">
        <div className="nx-top"><div><h2>{cur[2]}</h2><p>{cur[3]}</p></div></div>
        {tpoOrders.loading ? <div className="loading">Loading…</div> : cur[0] === "needs" ? <TpBom readOnly /> : cur[0] === "goahead" ? <PackGoAhead /> : <PackingMaterials readOnly />}
      </div>
    </div>
  );
}

// Third-party orders: orders of the third-party parties (replaces the Emergent "Velite Order Tracker"), with their parties, products, agreed rates and approvals.
export default function ThirdParty() {
  const { tpoOrders, tpoParties, tpoProducts, tpoCommercials, tpoApprovals, tpoEqProducts, tpoVeliteProducts, tpoPackingMaterials } = useData();
  const [view, setView] = useState("dashboard"); const [preset, setPreset] = useState(null); const [openId, setOpenId] = useState(null); const [bomFocus, setBomFocus] = useState(null);
  const wa = useWaMessages(); const waNew = wa.rows.filter((m) => m.direction === "in" && !m.read_at).length;
  const d = dashboardOf(tpoOrders.rows.filter((o) => !o.deleted_at), todayISO());
  const on = (r) => r.rows.filter((x) => x.is_active).length;
  const NAV = [["dashboard", "🏠", "Dashboard"], ["orders", "📋", "Orders", d.open.length], ["replies", "💬", "Party replies", waNew || null], ["dispatch", "🚚", "Awaiting dispatch", tpoOrders.rows.filter((o) => !o.deleted_at && isAwaitingDispatch(o)).length], ["_m", "Masters"], ["parties", "🤝", "Parties", on(tpoParties)], ["products", "🧴", "Products", on(tpoProducts)], ["eq", "🔁", "Eq. Products", on(tpoEqProducts)], ["velite", "🏭", "Velite Products", on(tpoVeliteProducts)], ["commercials", "💰", "Agreed rates", on(tpoCommercials)], ["approvals", "📑", "Approvals", on(tpoApprovals)], ["packmat", "📦", "Packing Materials", on(tpoPackingMaterials)], ["_r", "Reports"], ["bom", "🧪", "Raw material needed"], ["analytics", "📊", "Analytics"]];
  const SUB = { dashboard: "Overview of your orders and packing status", orders: "Orders still being planned, with their batch and packing status", replies: "WhatsApp messages from parties, and what was sent to them", dispatch: "Production is done. Enter the dispatch details here to close each order", parties: "The third-party parties", products: "Their products", eq: "Equivalent (Eq.) products an order can be matched to", velite: "Velite's own products", packmat: "Packing materials you buy and their stock", commercials: "Rates agreed with each party", approvals: "Retention approvals", bom: "Exact raw and packing material for the pending orders, from the BOM formulas", analytics: "Categories, packing shortage, approvals and quiet parties" };
  const goOrders = (filter) => { setPreset(filter); setView("orders"); setOpenId(null); };
  const go = (k) => { setView(k); setPreset(null); setOpenId(null); setBomFocus(null); };
  return (
    <ReadinessProvider>
    <div className="nx nx-ind">
      <aside className="nx-side">
        <div className="nx-brand"><span className="nx-logo">🤝</span><div><b>Third-Party Orders</b><small>Velite Tracker</small></div></div>
        {NAV.map((n) => n.length === 2 ? <div key={n[0]} className="nx-sec">{n[1]}</div> : <button key={n[0]} className={`nx-link${view === n[0] ? " on" : ""}`} onClick={() => go(n[0])}><span>{n[1]}</span>{n[2]}{n[3] != null && <em>{n[3]}</em>}</button>)}
        <div className="nx-side-foot">Same data as the old Order Tracker</div>
      </aside>
      <div className="nx-main">
        <div className="nx-top"><div><h2>{NAV.find((n) => n[0] === view)?.[2]}</h2><p>{SUB[view]}</p></div>
          {(view === "dashboard") && <button className="nx-new" onClick={() => { setView("orders"); setPreset(null); setOpenId("new"); }}>＋ New order</button>}</div>
        {tpoOrders.loading ? <div className="loading">Loading…</div>
          : view === "dashboard" ? <Dashboard openOrder={(o) => { setView("orders"); setOpenId(o.id); }} goOrders={goOrders} goBom={(q) => { setBomFocus({ tab: "match", q, n: Date.now() }); setView("bom"); setPreset(null); setOpenId(null); }} />
          : view === "orders" ? <Orders preset={preset} setPreset={setPreset} openId={openId} setOpenId={setOpenId} />
          : view === "replies" ? <TpWaInbox msgs={wa} />
          : view === "dispatch" ? <Orders dispatchOnly preset={null} setPreset={setPreset} openId={openId} setOpenId={setOpenId} />
          : view === "bom" ? <TpBom focus={bomFocus} openOrder={(id) => { setView("orders"); setOpenId(id); }} />
          : view === "analytics" ? <Analytics openOrder={(o) => { setView("orders"); setPreset(null); setOpenId(o.id); }} />
          : view === "parties" ? <Parties /> : view === "products" ? <Products /> : view === "eq" ? <EqProducts /> : view === "velite" ? <VeliteProducts /> : view === "packmat" ? <PackingMaterials /> : view === "commercials" ? <Commercials /> : <Approvals />}
      </div>
    </div>
    </ReadinessProvider>
  );
}
