import { useEffect, useMemo, useState } from "react";
import { useData, useTable, run, toast } from "../lib/data";
import { useConfirm } from "../components/ui";
import { reserveInfo, toReserve, isShort } from "../lib/packReserve";
import { supabase } from "../supabase";
import { todayISO } from "../lib/dates";
import { dashboardOf, isAwaitingDispatch, isOpen, availability } from "../lib/tpOrders";
import { Dashboard, Orders } from "./TpOrders";
import { NotSentStrip, useSends } from "../components/ConsignSend";
import SentDocuments from "../components/SentDocuments";
import TpWaInbox, { useWaMessages } from "../components/TpWaInbox";
import PartyMasterReview from "../components/PartyMasterReview";
import { Parties, Products, Commercials, Approvals, EqProducts, VeliteProducts, PackingMaterials } from "./TpMasters";
import Analytics from "./TpAnalytics";
import TpBom from "./TpBom";
import ProductMaster from "./ProductMaster";
import { ReadinessProvider, useReadiness } from "../lib/readiness";

const SendReminder = () => <NotSentStrip sends={useSends()} />;
const METHOD = { exact: "counted", weighed: "weighed", rough: "rough look" };
// Latest physical check per packing material (people who may see the packing view).
function useStockChecks() {
  const [rows, setRows] = useState([]); const [tick, setTick] = useState(0);
  useEffect(() => { let live = true; supabase.from("tpo_stock_checks").select("id, material_id, counted_qty, method, system_qty, note, by_name, checked_at").order("checked_at", { ascending: false }).limit(4000).then(({ data }) => { if (live) setRows(data || []); }); return () => { live = false; }; }, [tick]);
  const latest = useMemo(() => { const m = {}; for (const r of rows) if (!m[r.material_id]) m[r.material_id] = r; return m; }, [rows]);
  return { latest, reload: () => setTick((x) => x + 1) };
}

// Stock check: the packing incharge's physical count (a working figure, may be a weighed estimate) beside the system stock. It never changes the Purchase app.
function PackStockCheck() {
  const { tpoPackingMaterials, tpoPacking, tpoOrders } = useData();
  const checks = useStockChecks(); const [q, setQ] = useState(""); const [onlyOrders, setOnlyOrders] = useState(true); const [rows, setRows] = useState({}); const [busy, setBusy] = useState(false);
  const needed = useMemo(() => { const open = new Set(tpoOrders.rows.filter((o) => !o.deleted_at && isOpen(o)).map((o) => o.id)); const s = new Set(); for (const l of tpoPacking.rows) if (open.has(l.order_id) && !l.by_party) s.add(l.item_type); return s; }, [tpoOrders.rows, tpoPacking.rows]);
  const list = tpoPackingMaterials.rows.filter((m) => m.is_active !== false && m.purchase_key && (!onlyOrders || needed.has(m.material_name)) && (!q.trim() || m.material_name.toLowerCase().includes(q.trim().toLowerCase()))).slice(0, 300);
  const set = (id, k, v) => setRows((x) => ({ ...x, [id]: { method: "exact", ...x[id], [k]: v } }));
  const counted = (r) => { if (!r) return null; if (r.method === "weighed") { const sq = Number(r.sq), sg = Number(r.sg), tw = Number(r.tw); return sq > 0 && sg > 0 && tw > 0 ? Math.round(tw / (sg / sq)) : null; } return r.qty === "" || r.qty == null || isNaN(Number(r.qty)) ? null : Math.round(Number(r.qty)); };
  const ready = Object.entries(rows).map(([id, r]) => ({ id, r, c: counted(r) })).filter((x) => x.c != null && x.c >= 0);
  const save = async () => {
    if (!ready.length) { toast("Enter at least one count", "err"); return; } setBusy(true);
    const items = ready.map(({ id, r, c }) => ({ material_id: id, counted_qty: c, method: r.method || "exact", sample_qty: r.method === "weighed" ? r.sq : null, sample_weight_g: r.method === "weighed" ? r.sg : null, total_weight_g: r.method === "weighed" ? r.tw : null, note: r.note || "" }));
    const { error } = await supabase.rpc("tpo_stock_check", { p_items: items }); setBusy(false);
    if (error) { toast(error.message, "err"); return; } toast(`${items.length} count${items.length > 1 ? "s" : ""} saved. The team is told about any difference.`); setRows({}); checks.reload();
  };
  const I = { className: "inp", style: { width: 84 } };
  return <div>
    <div className="small-muted" style={{ marginBottom: 8 }}>Enter what you find on the shelf. A weighed or rough figure is fine: choose how you counted. It is shown beside the system stock; the system stock itself is not changed.</div>
    <div className="qc-filters" style={{ marginBottom: 10 }}>
      <input className="inp inp-filter" style={{ flex: 1, minWidth: 180 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="🔎 Search packing material…" />
      <label style={{ fontSize: 13 }}><input type="checkbox" checked={onlyOrders} onChange={(e) => setOnlyOrders(e.target.checked)} /> Only items needed on open orders ({needed.size})</label>
      <button className="btn-primary" disabled={busy || !ready.length} onClick={save}>{busy ? "Saving…" : `Save ${ready.length || ""} count${ready.length === 1 ? "" : "s"}`}</button>
    </div>
    {list.length === 0 ? <div className="small-muted">No materials here.</div> : <div className="table-wrap"><table className="tbl qc-tbl"><thead><tr><th>Material</th><th>System stock</th><th>Last check</th><th>How counted</th><th>Count</th></tr></thead><tbody>
      {list.map((m) => { const r = rows[m.id] || { method: "exact" }, ck = checks.latest[m.id], c = counted(r), sys = Math.max(0, Number(m.stock_qty) || 0);
        return <tr key={m.id}><td><b>{m.material_name}</b><small className="small-muted"> {m.unit || ""}</small></td><td>{sys.toLocaleString("en-IN")}</td>
          <td>{ck ? <small>{ck.method === "exact" ? "" : "≈ "}{Number(ck.counted_qty).toLocaleString("en-IN")} · {METHOD[ck.method]} · {new Date(ck.checked_at).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}</small> : <small className="small-muted">never</small>}</td>
          <td><select className="inp" style={{ width: "auto" }} value={r.method || "exact"} onChange={(e) => set(m.id, "method", e.target.value)}><option value="exact">Counted</option><option value="weighed">Weighed</option><option value="rough">Rough look</option></select></td>
          <td>{r.method === "weighed" ? <div style={{ display: "flex", gap: 4, flexWrap: "wrap", alignItems: "center" }}><input {...I} inputMode="decimal" placeholder="sample pcs" value={r.sq ?? ""} onChange={(e) => set(m.id, "sq", e.target.value)} /><input {...I} inputMode="decimal" placeholder="sample g" value={r.sg ?? ""} onChange={(e) => set(m.id, "sg", e.target.value)} /><input {...I} inputMode="decimal" placeholder="total g" value={r.tw ?? ""} onChange={(e) => set(m.id, "tw", e.target.value)} />{c != null && <b>≈ {c.toLocaleString("en-IN")}</b>}</div>
            : <div style={{ display: "flex", gap: 4, alignItems: "center" }}><input {...I} inputMode="numeric" placeholder="qty" value={r.qty ?? ""} onChange={(e) => set(m.id, "qty", e.target.value)} />{c != null && c !== Math.round(sys) && <small style={{ color: "#b45309" }}>differs by {(c - Math.round(sys)).toLocaleString("en-IN")}</small>}</div>}</td></tr>; })}
    </tbody></table></div>}
  </div>;
}

// Packing go-ahead: the packing incharge answers, per open order, whether the packing material is ready. The database function stamps name and time and changes nothing else.
function PackGoAhead() {
  const { tpoOrders, tpoPacking, tpoPackingMaterials, canTpo, canReserve } = useData();
  const reserves = useTable("tpo_pm_reserve", { order: "created_at", ascending: true }), stages = useTable("tpo_order_stages", { enabled: canTpo, order: "due_date", ascending: true }), R = useReadiness(); const [ask, dialog] = useConfirm();
  const info = useMemo(() => reserveInfo(tpoOrders.rows, tpoPacking.rows, tpoPackingMaterials.rows, reserves.rows, new Set([...tpoOrders.rows.filter((o) => o.pack_done).map((o) => o.id), ...stages.rows.filter((s) => s.stage === "packing" && s.done_date).map((s) => s.order_id)])), [tpoOrders.rows, tpoPacking.rows, tpoPackingMaterials.rows, reserves.rows, stages.rows]);
  const checks = useStockChecks(); const matByName = useMemo(() => { const m = {}; for (const x of tpoPackingMaterials.rows) if (x.purchase_key) m[x.material_name] = x; return m; }, [tpoPackingMaterials.rows]);
  const [filter, setFilter] = useState("todo"); const [q, setQ] = useState(""); const [busy, setBusy] = useState("");
  const lines = {}; tpoPacking.rows.forEach((l) => { (lines[l.order_id] ||= []).push(l); });
  const all = tpoOrders.rows.filter((o) => !o.deleted_at && isOpen(o));
  const list = all.filter((o) => (filter === "all" || (filter === "reserve" ? toReserve(info.get(o.id)).length > 0 : filter === "todo" ? !o.pack_go_status : o.pack_go_status === filter))
    && (!q.trim() || [o.company_name, o.brand_name, o.pack_size].join(" ").toLowerCase().includes(q.trim().toLowerCase())));
  const n = (k) => all.filter((o) => (k === "reserve" ? toReserve(info.get(o.id)).length > 0 : k === "todo" ? !o.pack_go_status : o.pack_go_status === k)).length;
  const give = async (o, status) => {
    let note = null;
    if (status === "hold") { note = window.prompt("Why is it on hold? (for example: cartons short, label not received)"); if (note == null) return; if (!note.trim()) { toast("Write the reason for the hold", "err"); return; } }
    setBusy(o.id);
    const r = await run(supabase.rpc("tpo_pack_goahead", { p_order: o.id, p_status: status, p_note: note }), status === "go" ? "Go-ahead given" : "Put on hold");
    setBusy(""); if (r.ok) tpoOrders.reload();
  };
  const nn = (x) => Number(x || 0).toLocaleString("en-IN");
  const reserve = async (o, items) => { // items: [{ key, name, need, free }]
    const short = items.filter(isShort);
    if (short.length && !(await ask({ title: "Not enough free stock", body: `${short.map((i) => `${i.name}: needs ${nn(i.need)}, free ${nn(i.free)}`).join("\n")}\n\nYou can still reserve the full quantity for this order.`, okText: "Reserve anyway" }))) return;
    setBusy(o.id);
    const r = await run(supabase.from("tpo_pm_reserve").upsert(items.map((i) => ({ order_id: o.id, purchase_key: i.key, qty: i.need })), { onConflict: "order_id,purchase_key" }), items.length > 1 ? `${items.length} items reserved` : `${nn(items[0].need)} reserved`);
    if (r.ok) await Promise.all([reserves.reload(), R?.reloadReserves?.()]); setBusy("");
  };
  const release = async (o, i) => {
    if (!(await ask({ title: "Release this reservation?", body: `${i.name}: ${nn(i.held)} will be free for other orders.`, okText: "Release" }))) return;
    setBusy(o.id);
    const r = await run(supabase.from("tpo_pm_reserve").delete().eq("order_id", o.id).eq("purchase_key", i.key), "Reservation released");
    if (r.ok) await Promise.all([reserves.reload(), R?.reloadReserves?.()]); setBusy("");
  };
  const resCell = (o, l, first) => { // the item may be listed twice: the button shows once
    const f = info.get(o.id), m = l.by_party ? null : matByName[l.item_type], i = m && f?.items.find((x) => x.key === m.purchase_key);
    if (!i) return "—"; if (!first) return <small className="small-muted">see above</small>;
    if (!f.active || !canReserve) return i.held ? nn(i.held) : "—";
    if (i.held) return <span style={{ whiteSpace: "nowrap" }}><b style={{ color: "#15803d" }}>✓ {nn(i.held)}</b> {i.need > 0 && i.need !== i.held && <button className="btn-ghost sm" disabled={busy === o.id} onClick={() => reserve(o, [i])}>Change to {nn(i.need)}</button>} <button className="link-btn" disabled={busy === o.id} onClick={() => release(o, i)}>Release</button></span>;
    return i.need > 0 ? <span><button className="btn-primary sm" disabled={busy === o.id} onClick={() => reserve(o, [i])}>Reserve {nn(i.need)}</button>{isShort(i) && <small style={{ display: "block", color: "#b45309" }}>⚠ only {nn(i.free)} free</small>}</span> : <small className="small-muted">no quantity</small>;
  };
  const fmt = (v) => (v ? new Date(v).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true }) : "");
  return (
    <div className="pg-go">
      <div className="qc-filters" style={{ marginBottom: 10 }}>
        <div className="seg">{[["todo", "Waiting for you"], ...(canReserve ? [["reserve", "To reserve"]] : []), ["go", "Go ahead"], ["hold", "On hold"], ["all", "All open"]].map(([k, l]) => <button key={k} className={filter === k ? "on" : ""} onClick={() => setFilter(k)}>{l} <span className="fcount">{k === "all" ? all.length : n(k)}</span></button>)}</div>
        <input className="inp inp-filter" style={{ flex: 1, minWidth: 180 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="🔎 Search party, product…" />
      </div>
      {list.length === 0 ? <div className="small-muted">No orders here.</div> : list.map((o) => (
        <div key={o.id} className="pg-card">
          <div className="pg-head">
            <div><b>{o.company_name}</b> · {o.brand_name}{o.pack_size ? ` · ${o.pack_size}` : ""}<small className="small-muted"> · qty {o.order_qty ?? o.qty ?? "—"}{o.expected_dispatch_date ? ` · dispatch ${o.expected_dispatch_date}` : ""}</small></div>
            <div className="pg-act">
              {o.pack_go_status && <span className={"pg-state " + o.pack_go_status}>{o.pack_go_status === "go" ? "Go ahead" : "On hold"}<small> {o.pack_go_by_name} · {fmt(o.pack_go_at)}</small></span>}
              {canReserve && toReserve(info.get(o.id)).length > 1 && <button className="btn-ghost sm" disabled={busy === o.id} onClick={() => reserve(o, toReserve(info.get(o.id)))}>📦 Reserve all ({toReserve(info.get(o.id)).length})</button>}
              <button className="btn-primary sm" disabled={busy === o.id || o.pack_go_status === "go"} onClick={() => give(o, "go")}>✅ Go ahead</button>
              <button className="btn-ghost sm" disabled={busy === o.id} onClick={() => give(o, "hold")}>⏸ Hold</button>
            </div>
          </div>
          {o.pack_go_status === "hold" && o.pack_go_note && <div className="pg-note">Reason: {o.pack_go_note}</div>}
          <div className="table-wrap"><table className="tbl qc-tbl"><thead><tr><th>Packing item</th><th>Needed</th><th>System stock</th><th>Reserved</th><th>Physical check</th><th>Status</th><th>Expected</th></tr></thead>
            <tbody>{(lines[o.id] || []).length === 0 ? <tr><td colSpan={7} className="small-muted">No packing lines entered for this order.</td></tr>
              : lines[o.id].map((l, at) => { const mat = !l.by_party ? matByName[l.item_type] : null, sys = mat ? Math.max(0, Number(mat.stock_qty) || 0) : null, shown = sys ?? l.available_qty, ck = mat ? checks.latest[mat.id] : null, st = l.by_party ? (l.availability_status || "—") : availability(l.required_qty, shown), short = ck && l.required_qty != null && ck.counted_qty < l.required_qty;
                return <tr key={l.id}><td>{l.item_type}{l.by_party ? <small className="small-muted"> · by the party</small> : null}</td><td>{l.required_qty ?? "—"}</td><td>{shown ?? "—"}{mat ? <small className="small-muted" title="Live from the Purchase app"> live</small> : null}</td><td>{resCell(o, l, lines[o.id].findIndex((x) => !x.by_party && x.item_type === l.item_type) === at)}</td><td>{ck ? <span style={{ color: short ? "#b91c1c" : undefined }}>{ck.method === "exact" ? "" : "≈ "}{Number(ck.counted_qty).toLocaleString("en-IN")}<small className="small-muted"> · {METHOD[ck.method]} · {new Date(ck.checked_at).toLocaleDateString("en-GB", { day: "numeric", month: "short" })} · {ck.by_name || ""}</small>{short ? <b> · short</b> : null}</span> : <span className="small-muted">not checked</span>}</td><td>{st}</td><td>{l.expected_date || "—"}</td></tr>; })}</tbody></table></div>
          {info.get(o.id)?.active && info.get(o.id).extra.map((i) => <div key={i.key} className="small-muted" style={{ padding: "4px 2px", color: "#b45309" }}>⚠ {i.name}: {nn(i.held)} reserved, but it is not on this order's packing list. {canReserve && <button className="link-btn" disabled={busy === o.id} onClick={() => release(o, i)}>Release</button>}</div>)}
        </div>))}
      {dialog}
    </div>
  );
}

// Read-only planning view for the people an owner ticked in Admin: only the reports they need, nothing else of the Third-Party module
export function TpoViewer() {
  const { tpoViews, tpoOrders, canReserve } = useData();
  const TABS = [["needs", "🧪", "Raw material needed", "Exact raw material for the pending orders, from the BOM formulas"], ["packing", "📦", "Packing Materials", "Packing materials, their stock and the open orders that need them"], ["goahead", "✅", canReserve ? "Reserve packing & go-ahead" : "Packing go-ahead", canReserve ? "For each open order: reserve the packing material it needs, then give the go-ahead or put it on hold." : "For each open order: is the packing material ready? Give the go-ahead or put it on hold."], ["stockcheck", "☑️", "Stock check", "Enter the physical stock you find. It is shown beside the system stock for the team."]].filter((t) => tpoViews.includes(t[0]) || ((t[0] === "goahead" || t[0] === "stockcheck") && tpoViews.includes("packing"))); // whoever sees Packing Materials also gets the go-ahead tab
  const [view, setView] = useState(TABS[0]?.[0]);
  const cur = TABS.find((t) => t[0] === view) || TABS[0];
  if (!cur) return null;
  return (
    <div className="nx nx-ind">
      <aside className="nx-side">
        <div className="nx-brand"><span className="nx-logo">📋</span><div><b>Material planning</b><small>{canReserve ? "View and reserve packing" : "View only"}</small></div></div>
        {TABS.map((t) => <button key={t[0]} className={`nx-link${cur[0] === t[0] ? " on" : ""}`} onClick={() => setView(t[0])}><span>{t[1]}</span>{t[2]}</button>)}
        <div className="nx-side-foot">{canReserve ? "You can look, download and reserve packing. Other changes are made by the Third-Party team." : "You can look and download. Changes are made by the owner."}</div>
      </aside>
      <div className="nx-main">
        <div className="nx-top"><div><h2>{cur[2]}</h2><p>{cur[3]}</p></div></div>
        {tpoOrders.loading ? <div className="loading">Loading…</div> : cur[0] === "needs" ? <TpBom readOnly /> : cur[0] === "goahead" ? <PackGoAhead /> : cur[0] === "stockcheck" ? <PackStockCheck /> : <PackingMaterials readOnly />}
      </div>
    </div>
  );
}

// Third-party orders: orders of the third-party parties (replaces the Emergent "Velite Order Tracker"), with their parties, products, agreed rates and approvals.
export default function ThirdParty() {
  const { tpoOrders, tpoParties, tpoProducts, tpoCommercials, tpoApprovals, tpoEqProducts, tpoVeliteProducts, tpoPackingMaterials } = useData();
  const [view, setView] = useState("dashboard"); const [preset, setPreset] = useState(null); const [openId, setOpenId] = useState(null); const [masterQ, setMasterQ] = useState("");
  // a notification about one order opens that order (#tpo/<order id>)
  useEffect(() => { const f = () => { const m = window.location.hash.match(/^#tpo\/([0-9a-f-]{36})$/); if (!m) return; setView("orders"); setPreset(null); setOpenId(m[1]); window.history.replaceState(null, "", "#tpo"); }; f(); window.addEventListener("hashchange", f); return () => window.removeEventListener("hashchange", f); }, []);
  const wa = useWaMessages(); const waNew = wa.rows.filter((m) => m.direction === "in" && !m.read_at).length;
  const d = dashboardOf(tpoOrders.rows.filter((o) => !o.deleted_at), todayISO());
  const on = (r) => r.rows.filter((x) => x.is_active).length;
  const NAV = [["dashboard", "🏠", "Dashboard"], ["orders", "📋", "Orders", d.open.length], ["replies", "💬", "Party replies", waNew || null], ["dispatch", "🚚", "Awaiting dispatch", tpoOrders.rows.filter((o) => !o.deleted_at && isAwaitingDispatch(o)).length], ["sentdocs", "📎", "Sent documents"], ["goahead", "✅", "Packing go-ahead"], ["stockcheck", "☑️", "Stock check"], ["_m", "Masters"], ["productmaster", "🔗", "Product Master"], ["parties", "🤝", "Parties", on(tpoParties)], ["products", "🧴", "Products", on(tpoProducts)], ["eq", "🔁", "Eq. Products", on(tpoEqProducts)], ["velite", "🏭", "Velite Products", on(tpoVeliteProducts)], ["commercials", "💰", "Agreed rates", on(tpoCommercials)], ["approvals", "📑", "Approvals", on(tpoApprovals)], ["packmat", "📦", "Packing Materials", on(tpoPackingMaterials)], ["partyreview", "🧹", "Party review"], ["_r", "Reports"], ["bom", "🧪", "Raw material needed"], ["analytics", "📊", "Analytics"]];
  const SUB = { sentdocs: "Invoices and bilties shared with the parties, also for closed orders", goahead: "Is the packing material ready for each open order? Live system stock with the physical check beside it", stockcheck: "The packing incharge's physical counts, shown beside the system stock", productmaster: "Every product on the open orders, linked to its product in the BOM", dashboard: "Overview of your orders and packing status", orders: "Orders still being planned, with their batch and packing status", replies: "WhatsApp messages from parties, and what was sent to them", dispatch: "Production is done. Enter the dispatch details here to close each order", parties: "The third-party parties", products: "Their products", eq: "Equivalent (Eq.) products an order can be matched to", velite: "Velite's own products", packmat: "Packing materials you buy and their stock", partyreview: "Match the master sheet's names to our parties and mark duplicates. Answers are only recorded; nothing is changed in the parties", commercials: "Rates agreed with each party", approvals: "Retention approvals", bom: "Exact raw and packing material for the pending orders, from the BOM formulas", analytics: "Categories, packing shortage, approvals and quiet parties" };
  const goOrders = (filter) => { setPreset(filter); setView("orders"); setOpenId(null); };
  const go = (k) => { setView(k); setPreset(null); setOpenId(null); setMasterQ(""); };
  const goMaster = (q) => { go("productmaster"); setMasterQ(q || ""); };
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
          : view === "dashboard" ? <Dashboard openOrder={(o) => { setView("orders"); setOpenId(o.id); }} goOrders={goOrders} goBom={goMaster} />
          : view === "orders" ? <Orders preset={preset} setPreset={setPreset} openId={openId} setOpenId={setOpenId} />
          : view === "replies" ? <TpWaInbox msgs={wa} />
          : view === "sentdocs" ? <SentDocuments msgs={wa} openOrder={(id) => { setView("orders"); setPreset(null); setOpenId(id); }} />
          : view === "goahead" ? <PackGoAhead />
          : view === "stockcheck" ? <PackStockCheck />
          : view === "dispatch" ? <><SendReminder /><Orders dispatchOnly preset={null} setPreset={setPreset} openId={openId} setOpenId={setOpenId} /></>
          : view === "bom" ? <TpBom goMaster={goMaster} openOrder={(id) => { setView("orders"); setOpenId(id); }} />
          : view === "productmaster" ? <ProductMaster key={masterQ} initialQ={masterQ} />
          : view === "analytics" ? <Analytics openOrder={(o) => { setView("orders"); setPreset(null); setOpenId(o.id); }} />
          : view === "parties" ? <Parties /> : view === "products" ? <Products /> : view === "eq" ? <EqProducts /> : view === "velite" ? <VeliteProducts /> : view === "packmat" ? <PackingMaterials /> : view === "partyreview" ? <PartyMasterReview team /> : view === "commercials" ? <Commercials /> : <Approvals />}
      </div>
    </div>
    </ReadinessProvider>
  );
}
