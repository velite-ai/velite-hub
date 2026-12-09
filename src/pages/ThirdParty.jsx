import { useState } from "react";
import { useData } from "../lib/data";
import { todayISO } from "../lib/dates";
import { dashboardOf } from "../lib/tpOrders";
import { Dashboard, Orders } from "./TpOrders";
import { Parties, Products, Commercials, Approvals, EqProducts, VeliteProducts, PackingMaterials } from "./TpMasters";
import Analytics from "./TpAnalytics";
import TpBom from "./TpBom";

// Third-party orders: orders of the third-party parties (replaces the Emergent "Velite Order Tracker"), with their parties, products, agreed rates and approvals.
export default function ThirdParty() {
  const { tpoOrders, tpoParties, tpoProducts, tpoCommercials, tpoApprovals, tpoEqProducts, tpoVeliteProducts, tpoPackingMaterials } = useData();
  const [view, setView] = useState("dashboard"); const [preset, setPreset] = useState(null); const [openId, setOpenId] = useState(null);
  const d = dashboardOf(tpoOrders.rows.filter((o) => !o.deleted_at), todayISO());
  const on = (r) => r.rows.filter((x) => x.is_active).length;
  const NAV = [["dashboard", "🏠", "Dashboard"], ["orders", "📋", "Orders", d.open.length], ["_m", "Masters"], ["parties", "🤝", "Parties", on(tpoParties)], ["products", "🧴", "Products", on(tpoProducts)], ["eq", "🔁", "Eq. Products", on(tpoEqProducts)], ["velite", "🏭", "Velite Products", on(tpoVeliteProducts)], ["commercials", "💰", "Agreed rates", on(tpoCommercials)], ["approvals", "📑", "Approvals", on(tpoApprovals)], ["packmat", "📦", "Packing Materials", on(tpoPackingMaterials)], ["_r", "Reports"], ["bom", "🧪", "Raw material needed"], ["analytics", "📊", "Analytics"]];
  const SUB = { dashboard: "Overview of your orders and packing status", orders: "Every order, with its batch and packing status", parties: "The third-party parties", products: "Their products", eq: "Equivalent (Eq.) products an order can be matched to", velite: "Velite's own products", packmat: "Packing materials you buy and their stock", commercials: "Rates agreed with each party", approvals: "Retention approvals", bom: "Exact raw and packing material for the pending orders, from the BOM formulas", analytics: "Categories, packing shortage, approvals and quiet parties" };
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
          : view === "bom" ? <TpBom />
          : view === "analytics" ? <Analytics openOrder={(o) => { setView("orders"); setPreset(null); setOpenId(o.id); }} />
          : view === "parties" ? <Parties /> : view === "products" ? <Products /> : view === "eq" ? <EqProducts /> : view === "velite" ? <VeliteProducts /> : view === "packmat" ? <PackingMaterials /> : view === "commercials" ? <Commercials /> : <Approvals />}
      </div>
    </div>
  );
}
