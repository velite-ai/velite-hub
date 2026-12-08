import { useState } from "react";
import { useData } from "../lib/data";
import { todayISO } from "../lib/dates";
import { dashboardOf } from "../lib/tpOrders";
import { Dashboard, Orders } from "./TpOrders";
import { Parties, Products, Commercials, Approvals } from "./TpMasters";
import Analytics from "./TpAnalytics";

// Third-party orders: orders of the third-party parties (replaces the Emergent "Velite Order Tracker"), with their parties, products, agreed rates and approvals.
export default function ThirdParty() {
  const { tpoOrders, tpoParties, tpoProducts, tpoCommercials, tpoApprovals } = useData();
  const [view, setView] = useState("dashboard"); const [preset, setPreset] = useState(null); const [openId, setOpenId] = useState(null);
  const d = dashboardOf(tpoOrders.rows.filter((o) => !o.deleted_at), todayISO());
  const NAV = [["dashboard", "🏠", "Dashboard"], ["orders", "📋", "Orders", d.open.length], ["_m", "Masters"], ["parties", "🤝", "Parties", tpoParties.rows.filter((p) => p.is_active).length], ["products", "🧴", "Products", tpoProducts.rows.filter((p) => p.is_active).length], ["commercials", "💰", "Agreed rates", tpoCommercials.rows.filter((c) => c.is_active).length], ["approvals", "📑", "Approvals", tpoApprovals.rows.filter((a) => a.is_active).length], ["_r", "Reports"], ["analytics", "📊", "Analytics"]];
  const SUB = { dashboard: "Overview of your orders and packing status", orders: "Every order, with its batch and packing status", parties: "The third-party parties", products: "Their products", commercials: "Rates agreed with each party", approvals: "Retention approvals", analytics: "Categories, packing shortage, approvals and quiet parties" };
  const goOrders = (filter) => { setPreset(filter); setView("orders"); setOpenId(null); };
  const go = (k) => { setView(k); setPreset(null); setOpenId(null); };
  return (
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
          : view === "dashboard" ? <Dashboard openOrder={(o) => { setView("orders"); setOpenId(o.id); }} goOrders={goOrders} />
          : view === "orders" ? <Orders preset={preset} setPreset={setPreset} openId={openId} setOpenId={setOpenId} />
          : view === "analytics" ? <Analytics openOrder={(o) => { setView("orders"); setPreset(null); setOpenId(o.id); }} />
          : view === "parties" ? <Parties /> : view === "products" ? <Products /> : view === "commercials" ? <Commercials /> : <Approvals />}
      </div>
    </div>
  );
}
