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
  const d = dashboardOf(tpoOrders.rows, todayISO());
  const tabs = [["dashboard", "🏠 Dashboard"], ["orders", `📋 Orders (${d.open.length} open)`], ["parties", `🤝 Parties (${tpoParties.rows.filter((p) => p.is_active).length})`], ["products", `🧴 Products (${tpoProducts.rows.filter((p) => p.is_active).length})`],
    ["analytics", "📊 Analytics"], ["commercials", `💰 Agreed rates (${tpoCommercials.rows.filter((c) => c.is_active).length})`], ["approvals", `📑 Approvals (${tpoApprovals.rows.filter((a) => a.is_active).length})`]];
  const goOrders = (filter) => { setPreset(filter); setView("orders"); };
  return (
    <div className="section qcp">
      <div className="mt-hero tp-hero"><div><div className="mt-hero-title">🤝 Third-Party Orders</div>
        <div className="mt-hero-sub">Orders of the third-party parties · their parties, products, agreed rates and approvals · packing materials and batch status</div></div></div>
      <div className="tk-views qc-tabs">{tabs.map(([k, l]) => <button key={k} className={view === k ? "on" : ""} onClick={() => { setView(k); setPreset(null); setOpenId(null); }}>{l}</button>)}</div>
      {tpoOrders.loading ? <div className="loading">Loading…</div>
        : view === "dashboard" ? <Dashboard openOrder={(o) => { setView("orders"); setOpenId(o.id); }} goOrders={goOrders} />
        : view === "orders" ? <Orders preset={preset} setPreset={setPreset} openId={openId} setOpenId={setOpenId} />
        : view === "analytics" ? <Analytics openOrder={(o) => { setView("orders"); setPreset(null); setOpenId(o.id); }} />
        : view === "parties" ? <Parties /> : view === "products" ? <Products /> : view === "commercials" ? <Commercials /> : <Approvals />}
    </div>
  );
}
