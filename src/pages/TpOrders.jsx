import { useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "../supabase";
import { useData, useTable, run, toast } from "../lib/data";
import { groupOrders, computeNeed } from "../lib/bomNeed";
import { fmtDate, fmtDateTime, todayISO } from "../lib/dates";
import { Empty, Field, Modal, SearchBox, useConfirm } from "../components/ui";
import { parseCsv, asDate } from "../lib/tpCsv";
import {
  ORDER_STATUSES, BATCH_STATUSES, BATCH_COLOR, PACK_COLOR, ORDER_TYPES, PACK_ITEMS, normName, qtyOf, actualOrderDate, livePacking, withLivePacking,
  isOpen, isPlanning, isAwaitingDispatch, dashboardOf, repeatedOrder, insightsOf, ageDays, MISSING, SHEET_ROW, URGENT, ADVANCE_STATES,
} from "../lib/tpOrders";
import { groupOf, autoGroup, groupCounts, GROUP_LABEL } from "../lib/packGroup";
import PackGroupTabs from "../components/PackGroupTabs";
import TpOrderLog from "../components/TpOrderLog";
import TpValueGaps from "./TpValueGaps";
import { proofUrl, uploadProof, uploadOrderDoc } from "../lib/proofs";
import { moveBlockers, moveWarnings, moveMessage, priceFill, blockText, linkedPriceFor, attentionRows, ISSUES, nextStage, lateStages, lateDays, STAGE_LABEL } from "../lib/tpRules";
import TpSendToParty from "../components/TpSendToParty";
import TpStages from "../components/TpStages";
import TpAskParty from "../components/TpAskParty";
import { partyGaps, takeOver } from "../lib/askParty";
import { RawNeeded, StockHead } from "../components/TpMaterialBlock";
import PackingList, { savedStock } from "../components/PackingList";
import TpCloseOrder, { SuppliesList } from "../components/TpCloseOrder";
import { Consignments } from "./Dispatch";
import { partsOfOrder } from "../lib/partConsign";
import { useReadiness } from "../lib/readiness";
import TpFormulaAccess from "../components/TpFormulaAccess";
import { orderGaps, gapText } from "../lib/skipChecks";
import { bomPricesFor, useBomPrice } from "../lib/tpBomPrice";
import { ORDER_STEPS, PRODUCTION_FLOW, stepStates } from "../lib/orderSteps";
import { Who } from "../components/Avatar";
import { STATUS_COLOR, STATUS_LABEL, shortLines, computeReadiness, countStatus, formulaPackingLines, purchaseByName } from "../lib/tpReadiness";
import { findTrademark, suggestFrom } from "../lib/tpTrademark";
import { splitTypes, joinTypes, hasType, kindOf, lastOrderFor, splitQty, suggestApproval, suggestBomApprovals, linesFromOrder, scaleLines } from "../lib/tpOrderFlow";
import { ProductPick, linkProducts, useProductMaster } from "../components/ProductPick";
import { oneApproval, productOf, stillPicked } from "../lib/productPick";

// Third-party orders: the dashboard, the order list and the order form (with its packing materials).
const txt = (v) => { const s = String(v ?? "").trim(); return s || null; };
const nm = (v) => { const s = String(v ?? "").replace(/,/g, "").trim(); if (!s) return null; const n = Number(s); return Number.isFinite(n) ? n : null; };
// order value = quantity x price per piece (blank when either is missing)
const calcValue = (qty, price) => { const q = qtyOf(qty), p = Number(String(price ?? "").replace(/,/g, "")); return q > 0 && p > 0 ? String(Math.round(q * p * 100) / 100) : null; };
const inr = (n) => `₹${Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
// what to show when production is about to start while packing material is short
const shortWarn = (o, r) => ({ title: "Packing material is short", okText: "Start production", body: `${o.company_name} · ${o.brand_name} is short of:\n${shortLines(r).map((l) => `• ${l.material}: short by ${Number(l.short).toLocaleString("en-IN")} (needs ${Number(l.need).toLocaleString("en-IN")})`).join("\n")}\n\nThis is only a warning. You can start production now.` });
const Chip = ({ text, color }) => <span className="tp-chip" style={{ background: color || "#94a3b8" }}>{text}</span>;

export function Dashboard({ openOrder, goOrders, goBom }) {
  const { tpoOrders, tpoPacking, tpoPackingMaterials } = useData();
  const liveRows = useMemo(() => withLivePacking(tpoOrders.rows, tpoPacking.rows, tpoPackingMaterials.rows), [tpoOrders.rows, tpoPacking.rows, tpoPackingMaterials.rows]);
  // products whose raw / packing material cannot be worked out yet: the owner fixes them one by one
  const bomFormulas = useTable("bom_formulas", { order: "code", ascending: true }); const bomMaps = useTable("tpo_product_formula", { order: "brand_name", ascending: true });
  const gaps = useMemo(() => {
    if (bomFormulas.loading || bomMaps.loading || bomFormulas.rows.length === 0) return [];
    const map = Object.fromEntries(bomMaps.rows.filter((m) => m.formula_code).map((m) => [m.product_key, m.formula_code]));
    const g = groupOrders(tpoOrders.rows.filter(isPlanning));
    return computeNeed(g, map, bomFormulas.rows, [], []).skipped;
  }, [tpoOrders.rows, bomFormulas.rows, bomFormulas.loading, bomMaps.rows, bomMaps.loading]);
  const today = todayISO();
  const [fl, setFl] = useState({ type: "", cls: "", brand: "" });
  const all = liveRows.filter((o) => !o.deleted_at);
  const classes = useMemo(() => [...new Set(all.map((o) => o.classification).filter(Boolean))].sort(), [all.length]); // eslint-disable-line
  const rows = useMemo(() => all.filter((o) => hasType(o.order_type, fl.type) && (!fl.cls || o.classification === fl.cls) && (!fl.brand.trim() || String(o.brand_name || "").toLowerCase().includes(fl.brand.trim().toLowerCase()))), [liveRows, fl]); // eslint-disable-line
  const d = useMemo(() => dashboardOf(rows, today), [rows, today]);
  const ins = useMemo(() => insightsOf(rows, today), [rows, today]);
  const card = (label, n, sub, ic, c, bg, filter) => (
    <button className="nx-stat nx-click" style={{ "--c": c }} onClick={() => goOrders(filter)}><div><small>{label}</small><b>{n}</b>{sub && <em>{sub}</em>}</div><span style={{ background: bg }}>{ic}</span></button>);
  const attn = useMemo(() => attentionRows(rows, today), [rows, today]); const fixFirst = attn.slice(0, 8);
  const stageT = useTable("tpo_order_stages", { order: "due_date", ascending: true });
  const lateS = useMemo(() => lateStages(stageT.rows, new Set(rows.filter(isPlanning).map((o) => o.id)), today), [stageT.rows, rows, today]);
  const ordById = useMemo(() => Object.fromEntries(rows.map((o) => [o.id, o])), [rows]);
  const R = useReadiness(); const mat = useMemo(() => (R?.ready ? countStatus(R.map, rows.filter(isPlanning).map((o) => o.id)) : null), [R, rows]);
  const maxB = Math.max(1, ...ins.byBatch.map((x) => x.n)), maxA = Math.max(1, ...ins.ageing.map((x) => x.n)), maxP = Math.max(1, ...ins.topParties.map((x) => x.value || x.n));
  const attention = [["packing", `${d.packingIssues.length} orders waiting for packing material`, d.packingIssues.length, { packing: "issue" }, "📦"], ...Object.entries(ins.missing).map(([k, m]) => [k, `${m.rows.length} open orders: ${m.label.toLowerCase()}`, m.rows.length, { missing: k }, k === "dispatch" ? "📅" : k === "value" ? "💰" : k === "advance" ? "🏦" : k === "eq" ? "🔁" : k === "advDispatch" ? "🚚" : k === "noLr" ? "🧾" : k === "notDelivered" ? "📬" : "📑"]), ["old", `${ins.over60.length} open orders older than 60 days`, ins.over60.length, { ageMin: 60 }, "⏳"], ["matshort", `${mat?.short || 0} open orders short of packing material`, mat?.short || 0, { material: "short" }, "🧱"], ["matcannot", `${mat?.cannot || 0} open orders whose material cannot be checked yet`, mat?.cannot || 0, { material: "cannot" }, "❔"]].filter((x) => x[2] > 0);
  return (
    <>
      {R?.formulaAccess && <TpFormulaAccess access={R.formulaAccess} />}
      <div className="nx-bar">
        <select className="inp inp-filter" value={fl.type} onChange={(e) => setFl({ ...fl, type: e.target.value })}><option value="">All types</option>{ORDER_TYPES.map((v) => <option key={v}>{v}</option>)}</select>
        <select className="inp inp-filter" value={fl.cls} onChange={(e) => setFl({ ...fl, cls: e.target.value })}><option value="">All categories</option>{classes.map((v) => <option key={v}>{v}</option>)}</select>
        <input className="inp inp-filter" style={{ minWidth: 170 }} placeholder="Brand name" value={fl.brand} onChange={(e) => setFl({ ...fl, brand: e.target.value })} />
        {(fl.type || fl.cls || fl.brand) && <button className="btn-ghost sm" onClick={() => setFl({ type: "", cls: "", brand: "" })}>Clear</button>}
      </div>
      <div className="nx-stats nx-stats6">
        {card("Open orders", ins.open.length, `${inr(ins.value)} in value`, "📋", "#4f46e5", "#e0e7ff", {})}
        {card("Packing problems", d.packingIssues.length, "material not ready", "📦", "#db2777", "#fce7f3", { packing: "issue" })}
        {card("Waiting over 60 days", ins.over60.length, "since order / advance", "⏳", "#dc2626", "#fee2e2", { ageMin: 60 })}
        {card("Under production", d.underProduction.length, "being made now", "🏭", "#7c3aed", "#ede9fe", { batch: "Under Production" })}
        {card("Due in 7 days", d.due.length, "by dispatch date", "📅", "#ca8a04", "#fef3c7", { due: true })}
        {card("Delayed", d.delayed.length, "past dispatch date", "🚨", "#ea580c", "#ffedd5", { delayed: true })}
      </div>
      {gaps.length > 0 && goBom && <div className="nx-panel" style={{ borderLeft: "4px solid #dc2626" }}>
        <h3>🧪 Raw and packing material cannot be worked out for {gaps.length} {gaps.length === 1 ? "product" : "products"} <small>Gurmeet and Digvijay cannot plan these until you fix them</small></h3>
        {gaps.slice(0, 8).map((s) => (
          <div key={s.key} className="nx-li" style={{ cursor: "default" }}>
            <span><b>{s.label}</b><small>{s.qty ? `${s.qty.toLocaleString("en-IN")} pcs pending` : "no quantity"}</small></span>
            <span><span style={{ color: "#dc2626", marginRight: 8 }}>{s.reason}</span>
              {/formula/i.test(s.reason) ? <button className="btn-primary sm" onClick={() => goBom(s.label)}>Choose formula →</button>
                : /quantity/i.test(s.reason) && s.orders?.[0] ? <button className="btn-primary sm" onClick={() => openOrder({ id: s.orders[0] })}>Add quantity →</button> : null}</span>
          </div>))}
        <div style={{ marginTop: 8 }}><button className="btn-ghost sm" onClick={() => goBom("")}>{gaps.length > 8 ? `Resolve all ${gaps.length} one by one →` : "Open Product Master →"}</button></div>
      </div>}
      {attention.length > 0 && <div className="nx-panel nx-attn"><h3>Needs attention <small>click to see the orders</small></h3><div className="nx-attn-grid">{attention.map(([k, text, , filter, ic]) => <button key={k} onClick={() => goOrders(filter)}><span>{ic}</span>{text}<i>→</i></button>)}</div>
        {ins.missing.dispatch.rows.length === ins.open.length && ins.open.length > 0 && <div className="rg-note amber" style={{ marginTop: 8 }}>No open order has a dispatch date, so "Due in 7 days" and "Delayed" cannot work. Add the expected dispatch date in each order, or use the ageing view below.</div>}</div>}
      {lateS.length > 0 && <div className="nx-panel" style={{ borderLeft: "4px solid #dc2626" }}><h3>⏰ Late stages <small>{lateS.length} stages are past their due date</small></h3>
        {lateS.slice(0, 8).map((x) => { const o = ordById[x.order_id]; if (!o) return null; return <button key={x.id} className="nx-li" onClick={() => openOrder(o)}><span><b>{o.company_name || "—"}</b><small>{o.brand_name} {o.pack_size ? `· ${o.pack_size}` : ""} · {STAGE_LABEL[x.stage]}{x.owner_name ? ` · ${x.owner_name}` : ""}</small></span><span><em className="npd-red">{x.late} {x.late === 1 ? "day" : "days"} late</em></span></button>; })}
        {lateS.length > 8 && <div className="small-muted" style={{ marginTop: 6 }}>…and {lateS.length - 8} more. Open an order to see all of its stages.</div>}</div>}
      {fixFirst.length > 0 && <div className="nx-panel"><h3>Orders to fix first <small>{attn.length} open orders have at least one problem · worst first</small></h3>
        {fixFirst.map(({ o, issues }) => <button key={o.id} className="nx-li" onClick={() => openOrder(o)}><span><b>{o.company_name || "—"}</b><small>{o.brand_name} {o.pack_size ? `· ${o.pack_size}` : ""} · {ageDays(o, today) ?? "?"} days old</small></span><span style={{ display: "flex", gap: 4, flexWrap: "wrap", justifyContent: "flex-end" }}>{issues.map((k) => <Chip key={k} text={ISSUES[k][0]} color="#b45309" />)}</span></button>)}
        {attn.length > fixFirst.length && <div style={{ marginTop: 8 }}><button className="btn-ghost sm" onClick={() => goOrders({ attention: true })}>See all {attn.length} orders with a problem →</button></div>}</div>}
      <div className="nx-two">
        <div className="nx-panel"><h3>Where the open orders are <small>batch status</small></h3>
          {ins.byBatch.map((x) => <button key={x.k} className="nx-bar-row nx-bar-btn" onClick={() => goOrders({ batch: x.k })}><span>{x.k}</span><div><i style={{ width: `${(x.n / maxB) * 100}%`, background: x.c }} /></div><b>{x.n}</b></button>)}</div>
        <div className="nx-panel"><h3>How old are they <small>days since order / advance</small></h3>
          {ins.ageing.map((x) => <button key={x.label} className="nx-bar-row nx-bar-btn" onClick={() => goOrders({ ageMin: x.lo - 1, ageMax: x.label === "Over 90 days" ? null : x.label === "0-30 days" ? 30 : x.label === "31-60 days" ? 60 : 90 })}><span>{x.label}</span><div><i style={{ width: `${(x.n / maxA) * 100}%`, background: x.color }} /></div><b>{x.n}</b></button>)}
          <h3 style={{ marginTop: 16 }}>Biggest parties <small>open order value</small></h3>
          {ins.topParties.map((x) => <button key={x.name} className="nx-bar-row nx-bar-btn" onClick={() => goOrders({ party: x.name })}><span title={x.name}>{x.name}</span><div><i style={{ width: `${((x.value || x.n) / maxP) * 100}%`, background: "#6366f1" }} /></div><b>{x.value ? inr(x.value) : `${x.n}`}</b></button>)}
        </div>
      </div>
      <div className="nx-two">
        {[["Delayed orders", "🚨", d.delayed, "No delayed orders", "#dc2626"], ["Under production", "🏭", d.underProduction, "Nothing under production", "#db2777"]].map(([title, ic, list, empty, c]) => (
          <div key={title} className="nx-panel"><h3>{ic} {title} <small>{list.length}</small></h3>
            {list.length === 0 ? <div className="small-muted">{empty}</div> : list.slice(0, 6).map((o) => <button key={o.id} className="nx-li" onClick={() => openOrder(o)}><span><b>{o.company_name}</b><small>{o.brand_name} {o.pack_size ? `· ${o.pack_size}` : ""}</small></span><span><em>Qty {o.order_qty || "?"}</em><Chip text={o.packing_overall_status} color={PACK_COLOR[o.packing_overall_status]} /></span></button>)}</div>))}
      </div>
      <div className="nx-panel"><h3>📦 Packing issues <small>{d.packingIssues.length}</small></h3>
        {d.packingIssues.slice(0, 6).map((o) => <button key={o.id} className="nx-li" onClick={() => openOrder(o)}><span><b>{o.company_name}</b><small>{o.brand_name} {o.pack_size ? `· ${o.pack_size}` : ""}</small></span><span>{o.advance_received_date && <Chip text="Adv. Recd" color="#16a34a" />}<Chip text={o.packing_overall_status} color={PACK_COLOR[o.packing_overall_status]} /></span></button>)}
        {d.packingIssues.length > 6 && <button className="btn-ghost sm" onClick={() => goOrders({ packing: "issue" })}>View all {d.packingIssues.length} packing issues</button>}</div>
      <div className="nx-panel"><h3>Oldest open orders</h3>
        {ins.oldest.length === 0 ? <Empty>No open orders.</Empty> : ins.oldest.map((o) => <button key={o.id} className="nx-li" onClick={() => openOrder(o)}><span><b>{o.company_name || "—"}</b><small>{o.brand_name} {o.pack_size ? `· ${o.pack_size}` : ""} · {o.order_qty || "?"} pcs{o.order_value ? ` · ${inr(o.order_value)}` : ""}</small></span><span><Chip text={o.batch_status} color={BATCH_COLOR[o.batch_status]} /><Chip text={`Packing: ${o.packing_overall_status}`} color={PACK_COLOR[o.packing_overall_status]} /><em className="npd-red">{ageDays(o, today)} days</em></span></button>)}
      </div>
    </>
  );
}

// New order: more products of the same party on the same form. Saving makes one order per product (same party, dates, hand and type; each starts with No Status).
// Who entered the order. Orders loaded from the old sheet have no real person on record.
const NOT_A_PERSON = /^(unknown|third-party sheet|data entry \(claude\))$/i;
export function EnteredBy({ o }) {
  if (!o.created_by_name || NOT_A_PERSON.test(o.created_by_name.trim())) return <span className="small-muted" title="Loaded from the old sheet or entered by the system">{/sheet/i.test(o.created_by_name || "") ? "Old sheet" : /claude/i.test(o.created_by_name || "") ? "Data entry" : "—"}</span>;
  return <Who name={o.created_by_name} id={o.created_by} size={18} bold={false} />;
}

function MoreProducts({ f, more, setMore, products, partyProducts, ix, mine, others, listed }) {
  const list = partyProducts.length ? partyProducts : products;
  const label = (p) => `${p.brand_name}${p.pack_size ? ` · ${p.pack_size}` : ""}`;
  const upd = (i, patch) => setMore((cur) => cur.map((m, j) => (j === i ? { ...m, ...patch } : m)));
  const pickBom = (i, x) => { const hit = listed(x); upd(i, { text: x.base, picked: x, product_id: hit?.id || null, brand_name: x.base, pack_size: x.pack, composition: hit?.composition || "", classification: hit?.classification || "", approval_number: oneApproval(x) || hit?.approval_number || "" }); };
  const pick = (i, text) => {
    const hit = list.find((p) => label(p) === text) || products.find((p) => label(p) === text);
    if (hit) upd(i, { text, product_id: hit.id, brand_name: hit.brand_name, pack_size: hit.pack_size || "", composition: hit.composition || "", classification: hit.classification || "", approval_number: hit.approval_number || "" });
    else upd(i, { text, product_id: null, brand_name: text, pack_size: "", composition: "", classification: "", approval_number: "" });
  };
  return (<>
    <h4 className="tp-h">More products on this order <small className="small-muted">same party, one order is saved for each</small></h4>
    {more.map((m, i) => (
      <div key={i} className="form-grid" style={{ alignItems: "end", marginBottom: 6 }}>
        <div className="pick-cell"><Field label={`Product ${i + 2}`}><ProductPick ix={ix} value={m.text ?? ""} pack={m.pack_size} code={stillPicked(m.picked, m.brand_name, m.pack_size) ? m.picked.code : null} mine={mine} others={others} onType={(v) => pick(i, v)} onPick={(x) => pickBom(i, x)} /></Field></div>
        {!m.product_id && m.brand_name && <Field label="Pack size"><input className="form-inp" value={m.pack_size} onChange={(e) => upd(i, { pack_size: e.target.value })} placeholder="e.g. 30 ML" /></Field>}
        <Field label="Quantity (pcs)"><input className="form-inp" inputMode="numeric" value={m.order_qty ?? ""} onChange={(e) => upd(i, { order_qty: e.target.value })} /></Field>
        <Field label="Price per piece (₹, ex GST)"><input className="form-inp" inputMode="decimal" value={m.order_price ?? ""} onChange={(e) => upd(i, { order_price: e.target.value })} /></Field>
        <div><button type="button" className="btn-ghost sm" onClick={() => setMore((cur) => cur.filter((_, j) => j !== i))}>Remove</button></div>
      </div>))}
    <button type="button" className="btn-ghost sm" onClick={() => setMore((cur) => [...cur, { text: "", brand_name: "", pack_size: "", order_qty: "", order_price: "" }])} disabled={!f.company_name.trim()}>＋ Add another product of {f.company_name.trim() || "this party"}</button>
    {more.length > 0 && <div className="small-muted" style={{ marginTop: 4 }}>Each extra product becomes its own order with the same party, dates, dealing hand and order type. Approval number, packing lines and Eq. product are added on each order afterwards.</div>}
  </>);
}

export function Orders({ preset, setPreset, openId, setOpenId, dispatchOnly = false }) {
  const { tpoOrders, tpoEqProducts, tpoPacking, tpoPackingMaterials } = useData();
  const livePack = useMemo(() => { const by = {}; tpoPacking.rows.forEach((l) => (by[l.order_id] ||= []).push(l)); const out = {}; for (const id of Object.keys(by)) out[id] = livePacking(by[id], tpoPackingMaterials.rows); return out; }, [tpoPacking.rows, tpoPackingMaterials.rows]);
  const packOf = (o) => livePack[o.id]?.status || o.packing_overall_status;
  const eqName = useMemo(() => Object.fromEntries(tpoEqProducts.rows.map((e) => [e.id, e.product_name])), [tpoEqProducts.rows]);
  const [sel, setSel] = useState(() => new Set()); const [importing, setImporting] = useState(false);
  const [q, setQ] = useState(""); const [show, setShow] = useState("open"); const [batch, setBatch] = useState(""); const [type, setType] = useState("");
  const [pack, setPack] = useState(""); const [sort, setSort] = useState("oldest"); const [limit, setLimit] = useState(150);
  const [grp, setGrp] = useState(""); const [appr, setAppr] = useState(null); const [fill, setFill] = useState(false);
  const R = useReadiness(); const [matF, setMatF] = useState(""); const [closing, setClosing] = useState(null); const [ask, dialog] = useConfirm();
  // keep the column headings visible under the sticky page header while the list scrolls
  useEffect(() => {
    const set = () => document.documentElement.style.setProperty("--tp-top", `${Math.round(document.querySelector(".header")?.getBoundingClientRect().height || 0)}px`);
    set(); window.addEventListener("resize", set); const t = setTimeout(set, 500);
    return () => { window.removeEventListener("resize", set); clearTimeout(t); };
  }, []);
  const stageT = useTable("tpo_order_stages", { order: "due_date", ascending: true });
  const stagesOf = useMemo(() => { const m = {}; stageT.rows.forEach((x) => (m[x.order_id] ||= []).push(x)); return m; }, [stageT.rows]);
  const apprKey = (v) => String(v || "").trim().toUpperCase();
  const apprRows = useMemo(() => appr ? tpoOrders.rows.filter((o) => !o.deleted_at && isPlanning(o) && apprKey(o.retention_approval_number) === apprKey(appr)).sort((a, b) => ((a.actual_order_date || "") < (b.actual_order_date || "") ? -1 : 1)) : [], [appr, tpoOrders.rows]);
  const today = todayISO();
  const f = preset || {};
  // tube or not, from the packing items of each order (reserved items included)
  const groups = useMemo(() => {
    const items = {}; (R?.packing || tpoPacking.rows).forEach((p) => (items[p.order_id] ||= []).push(p.item_type));
    return new Map(tpoOrders.rows.map((o) => [o.id, groupOf(o, items[o.id])]));
  }, [tpoOrders.rows, tpoPacking.rows, R?.packing]);
  const allRows = useMemo(() => {
    const s = q.trim().toLowerCase();
    const due = f.due ? dashboardOf(tpoOrders.rows, today).due : null, late = f.delayed ? dashboardOf(tpoOrders.rows, today).delayed : null;
    const ids = (arr) => new Set(arr.map((o) => o.id));
    const dueIds = due && ids(due), lateIds = late && ids(late);
    const bs = f.batch || batch, pk = f.packing || pack;
    const attentionIds = f.attention ? new Set(attentionRows(tpoOrders.rows.filter((o) => !o.deleted_at), today).map((x) => x.o.id)) : null;
    return tpoOrders.rows.filter((o) => !o.deleted_at
      && (dispatchOnly ? isAwaitingDispatch(o) : (show === "all" || (show === "open" ? isPlanning(o) : !isOpen(o))))
      && (!s || [o.company_name, o.brand_name, o.order_qty, o.retention_approval_number].join(" ").toLowerCase().includes(s))
      && (!bs || (bs === URGENT ? o.urgent : o.batch_status === bs)) && hasType(o.order_type, type)
      && (!pk || (pk === "issue" ? ["Not Available", "Partial"].includes(packOf(o)) : packOf(o) === pk))
      && (!dueIds || dueIds.has(o.id)) && (!lateIds || lateIds.has(o.id))
      && (!f.missing || MISSING[f.missing][1](o)) && (!f.attention || attentionIds.has(o.id)) && (!(f.material || matF) || (R?.map.get(o.id)?.status === (f.material || matF))) && (f.ageMin == null || (ageDays(o, today) ?? -1) > f.ageMin) && (f.ageMax == null || (ageDays(o, today) ?? 0) <= f.ageMax) && (!f.party || o.company_name === f.party))
      .sort((a, b) => { // same date as the Age column; orders with no date always go last; ties keep a stable order
        if (dispatchOnly && a.production_done_at !== b.production_done_at) return String(a.production_done_at || "").localeCompare(String(b.production_done_at || "")); // waiting longest first
        if (!a.urgent !== !b.urgent) return a.urgent ? -1 : 1; // urgent orders on top
        const da = a.actual_order_date || a.order_date || "", db = b.actual_order_date || b.order_date || "";
        if (!da !== !db) return da ? -1 : 1;
        if (da !== db) return (da < db ? -1 : 1) * (sort === "oldest" ? 1 : -1);
        return String(a.created_at || "").localeCompare(String(b.created_at || ""));
      });
  }, [tpoOrders.rows, dispatchOnly, q, show, batch, type, pack, sort, preset, today, matF, R?.map, livePack]); // eslint-disable-line
  const grpN = useMemo(() => groupCounts(allRows, (o) => groups.get(o.id)), [allRows, groups]);
  const rows = useMemo(() => (grp ? allRows.filter((o) => groups.get(o.id) === grp) : allRows), [allRows, grp, groups]);
  // moving on with an empty price: take the BOM sell price when it matches exactly; whatever is still empty is only a warning
  const moveExtras = async (list, v) => {
    const need = list.filter((o) => moveWarnings(o, { ...o, batch_status: v }).includes("price"));
    const found = await bomPricesFor(need), fills = new Map();
    need.forEach((o, i) => { const p = priceFill(o, found[i]?.price); if (p) fills.set(o.id, p); });
    return fills;
  };
  const moveStatus = async (o, v, done, extra = {}) => {
    const fill = (await moveExtras([o], v)).get(o.id) || null, next = { ...o, ...fill, batch_status: v }, missing = moveWarnings(o, next);
    const r = await run(supabase.from("tpo_orders").update({ batch_status: v, ...extra, ...fill }).eq("id", o.id));
    if (r.ok) { toast(moveMessage(done, fill, missing), fill || missing.length ? "warn" : undefined); tpoOrders.reload(); }
  };
  // a status change that the rules do not allow yet (closing without the dispatch details): say what is missing and open the order so it can be filled in
  const blocked = (o, v) => { const b = moveBlockers(o, { ...o, batch_status: v }); if (!b.length) return false; toast(blockText(b), "err"); setOpenId(o.id); return true; };
  // starting production while packing material is short: only a warning, no reason is asked
  const goShort = async (o, v) => { const r = v === "Under Production" && o.batch_status !== v ? R?.map.get(o.id) : null; return r?.status !== "short" || await ask(shortWarn(o, r)); };
  // urgent is only a mark: picking it again takes it off, the batch status stays as it is
  const setUrgent = async (list, on) => { const r = await run(supabase.from("tpo_orders").update({ urgent: on }).in("id", list.map((o) => o.id))); if (r.ok) { toast(on ? `${list.length === 1 ? "Marked" : `${list.length} orders marked`} urgently required.` : "Urgent mark removed."); tpoOrders.reload(); } return r.ok; };
  const setBatchStatus = async (o, v) => { if (v === URGENT) { await setUrgent([o], !o.urgent); return; } if (v === "Order Closed" && o.batch_status !== v) { setClosing(o); return; } if (blocked(o, v)) return; if (v === "Production Done" && o.batch_status !== v) { const ok = await ask({ title: "Production is done?", body: `${o.company_name} · ${o.brand_name}\n\nThis order will leave the main list and will no longer be counted in the raw material and packing calculations. It stays open under "Awaiting dispatch" until the dispatch details are entered.`, okText: "Yes, production is done" }); if (!ok) return; await moveStatus(o, v, "Moved to Awaiting dispatch."); return; } if (!(await goShort(o, v))) return; await moveStatus(o, v, "Batch status updated."); };
  const edit = openId === "new" ? { draft: true } : openId ? { row: tpoOrders.rows.find((o) => o.id === openId) } : null;
  const clear = () => setPreset(null);
  const [pdfBusy, setPdfBusy] = useState(false);
  const downloadPdf = async () => {
    if (pdfBusy) return; setPdfBusy(true);
    try {
      const { downloadOrdersPdf } = await import("../lib/tpOrdersPdf");
      const rs = (v) => (v === "" || v == null || !Number(v) ? "" : `Rs ${Number(v).toLocaleString("en-IN")}`);
      const body = rows.map((o) => {
        const n = isOpen(o) ? nextStage(stagesOf[o.id]) : null, late = n ? lateDays(n, today) : 0, m = isOpen(o) ? R?.map.get(o.id) : null;
        return [
          `Order ${fmtDate(o.order_date)}\nAdv. ${o.advance_received_date ? fmtDate(o.advance_received_date) : "-"}${o.advance_state || Number(o.advance_amount) > 0 ? `\n${(ADVANCE_STATES.find((a) => a[0] === o.advance_state) || [])[1] || "Advance"}${Number(o.advance_amount) > 0 ? ` Rs ${Number(o.advance_amount).toLocaleString("en-IN")}` : ""}` : ""}`,
          isOpen(o) && ageDays(o, today) != null ? `${ageDays(o, today)}d` : "",
          `${o.company_name || ""}${o.po_number ? `\nPO ${o.po_number}` : ""}`,
          `${o.brand_name || ""}${o.mrp_option ? `\n${o.mrp_option === "with" ? "With MRP" : `Without MRP${o.export_country ? ` - ${o.export_country}` : ""}`}` : ""}`,
          o.retention_approval_number || "", eqName[o.equivalent_product_id] || "", o.order_type || "", o.pack_size || "",
          `${o.order_qty || ""}${o.ordered_qty ? `\n(of ${o.ordered_qty})` : ""}`, o.order_price ? `Rs ${o.order_price}` : "", rs(o.order_value),
          `${o.expected_dispatch_date ? fmtDate(o.expected_dispatch_date) : ""}${o.dispatch_date ? `\nSent ${fmtDate(o.dispatch_date)}${o.lr_no ? ` LR ${o.lr_no}` : ""}` : ""}`,
          `${o.batch_status || ""}${o.urgent ? "\nURGENT" : ""}`, n ? `${STAGE_LABEL[n.stage]}\n${late ? `${late}d late` : `due ${fmtDate(n.due_date)}`}` : "", m ? STATUS_LABEL[m.status] : "", o.packing_overall_status || "",
        ];
      });
      const bits = [show === "open" ? "Open orders" : show === "all" ? "All orders" : "Closed orders", batch && `Batch: ${batch}`, pack && `Packing: ${pack}`, type && `Type: ${type}`, grp && GROUP_LABEL[grp], q.trim() && `Search: ${q.trim()}`].filter(Boolean);
      await downloadOrdersPdf({ title: "Third-Party Orders", subtitle: `${rows.length} order${rows.length === 1 ? "" : "s"} · ${bits.join(" · ")} · ${fmtDate(today)}`, fileName: `third-party-orders-${today}.pdf`,
        head: ["Received", "Age", "Party", "Brand", "Approval", "Eq. product", "Type", "Pack", "Qty", "Price", "Value", "Dispatch", "Batch status", "Next step", "Material", "Packing"], rows: body });
    } catch (e) { toast(`Could not make the PDF: ${e?.message || e}`, "err"); }
    setPdfBusy(false);
  };
  // a filter that is not at its normal setting is shown highlighted, so it is clear what is narrowing the list
  const fon = (v, normal = "") => `inp inp-filter${v !== normal ? " fon" : ""}`;
  const nOn = [q.trim() !== "", show !== "open", !!batch, !!pack, !!type, !!grp, !!matF, sort !== "oldest", !!preset].filter(Boolean).length;
  const resetAll = () => { setQ(""); setShow("open"); setBatch(""); setPack(""); setType(""); setGrp(""); setMatF(""); setSort("oldest"); clear(); };
  return (
    <>
      <div className="qc-filters" style={{ marginBottom: 8, flexWrap: "wrap" }}>
        <div className={`rg-search${q.trim() ? " fon" : ""}`} style={{ flex: 1, minWidth: 220 }}><SearchBox value={q} onChange={setQ} placeholder="🔎 Search party, brand, quantity, approval no." /></div>
        {!dispatchOnly && <select className={fon(show, "open")} value={show} onChange={(e) => setShow(e.target.value)}><option value="open">Open orders</option><option value="finished">Closed orders</option><option value="all">All orders</option></select>}
        {!dispatchOnly && <select className={fon(batch)} value={batch} onChange={(e) => { setBatch(e.target.value); clear(); }}><option value="">Any batch status</option><option>{URGENT}</option>{BATCH_STATUSES.map(([v]) => <option key={v}>{v}</option>)}</select>}
        <select className={fon(pack)} value={pack} onChange={(e) => { setPack(e.target.value); clear(); }}><option value="">Any packing status</option><option value="issue">Packing problems</option>{["Available", "Partial", "Not Available", "Not Added"].map((v) => <option key={v}>{v}</option>)}</select>
        <select className={fon(type)} value={type} onChange={(e) => setType(e.target.value)}><option value="">Any type</option>{ORDER_TYPES.map((v) => <option key={v}>{v}</option>)}</select>
        <select className={fon(matF)} value={matF} onChange={(e) => { setMatF(e.target.value); clear(); }}><option value="">Any material status</option><option value="short">Packing short</option><option value="cannot">Cannot check</option><option value="ready">Ready</option></select>
        <select className={fon(sort, "oldest")} value={sort} onChange={(e) => setSort(e.target.value)}><option value="oldest">Oldest first</option><option value="newest">Newest first</option></select>
        <button className="btn-primary" style={{ fontWeight: 800, background: nOn ? "#dc2626" : "#94a3b8", borderColor: nOn ? "#dc2626" : "#94a3b8", opacity: nOn ? 1 : 0.7 }} onClick={resetAll} disabled={!nOn} title="Back to open orders, no filters">✕ Remove all filters{nOn ? ` (${nOn})` : ""}</button><button className="btn-ghost" onClick={() => setFill(true)} title="Orders with no value: fill the price from the BOM selling price">💰 Fill missing values</button><button className="btn-ghost" onClick={() => setImporting(true)}>⬆ Import CSV</button><button className="btn-ghost" onClick={downloadPdf} disabled={pdfBusy || rows.length === 0} title="Download the orders shown below (with the filters you set) as a PDF">{pdfBusy ? "Making PDF…" : "⬇ Download PDF"}</button><button className="nx-new" onClick={() => setOpenId("new")}>＋ New order</button>
      </div>
      {!dispatchOnly && <div className="nx-chips">{[[URGENT, "#ff2fa3"], ...BATCH_STATUSES].filter(([v]) => show === "open" ? v !== "Order Closed" && v !== "Production Done" : true).map(([v, c]) => { const n = tpoOrders.rows.filter((o) => !o.deleted_at && (show === "all" || (show === "open" ? isPlanning(o) : !isOpen(o))) && (v === URGENT ? o.urgent : o.batch_status === v)).length; if (!n && batch !== v) return null; return <button key={v} className={batch === v ? "on" : ""} style={{ "--c": c }} onClick={() => { setBatch(batch === v ? "" : v); clear(); }}><i />{v}<b>{n}</b></button>; })}</div>}
      {preset && Object.keys(preset).length > 0 && <div className="rg-note grey" style={{ marginBottom: 8 }}>Showing the orders you picked on the dashboard{preset.material ? `: material ${preset.material === "short" ? "short" : preset.material === "cannot" ? "cannot be checked" : "ready"}` : preset.attention ? ": orders with a problem" : preset.missing ? `: ${MISSING[preset.missing][0].toLowerCase()}` : preset.party ? `: ${preset.party}` : preset.ageMin != null ? ": older orders" : ""}. <button className="btn-ghost sm" onClick={clear}>Show all open orders</button>{preset.missing === "value" && <button className="btn-primary sm" style={{ marginLeft: 8 }} onClick={() => setFill(true)}>💰 Fill them from BOM prices</button>}</div>}
      {sel.size > 0 && <div className="nx-bulk"><b>{sel.size} selected</b><select className="inp inp-filter" value="" onChange={async (e) => { const v = e.target.value; if (!v) return; if (v === URGENT) { if (await setUrgent(tpoOrders.rows.filter((o) => sel.has(o.id)), true)) setSel(new Set()); return; } if (v === "Order Closed") { toast("Close orders one at a time: each needs its reason (cancelled, fully or partly supplied), dispatch date and invoice number.", "err"); return; } const shortOnes = v === "Under Production" ? tpoOrders.rows.filter((o) => sel.has(o.id) && o.batch_status !== v && R?.map.get(o.id)?.status === "short") : []; if (shortOnes.length && !(await ask({ title: "Packing material is short", okText: "Start production", body: `${shortOnes.length} of the ${sel.size} selected orders are short of packing material:\n${shortOnes.slice(0, 10).map((o) => `• ${o.brand_name} (${o.company_name})`).join("\n")}${shortOnes.length > 10 ? `\nand ${shortOnes.length - 10} more` : ""}\n\nThis is only a warning. You can start production now.` }))) return; const chosen = tpoOrders.rows.filter((o) => sel.has(o.id)), fills = await moveExtras(chosen, v); let bad = 0; const plain = chosen.filter((o) => !fills.has(o.id)); if (plain.length) { const r = await run(supabase.from("tpo_orders").update({ batch_status: v }).in("id", plain.map((o) => o.id))); if (!r.ok) bad += plain.length; } for (const [id, fill] of fills) { const r = await run(supabase.from("tpo_orders").update({ batch_status: v, ...fill }).eq("id", id)); if (!r.ok) bad += 1; } const miss = chosen.filter((o) => moveWarnings(o, { ...o, ...fills.get(o.id), batch_status: v }).length); toast([`${chosen.length - bad} orders set to ${v}.`, bad && `${bad} could not be saved.`, fills.size && `${fills.size} prices filled from the BOM, please check them.`, miss.length && `Quantity or price still missing on ${miss.length} (${miss.slice(0, 3).map((o) => o.brand_name).join(", ")}${miss.length > 3 ? "…" : ""}).`].filter(Boolean).join(" "), bad ? "err" : fills.size || miss.length ? "warn" : undefined); tpoOrders.reload(); if (!bad) setSel(new Set()); }}><option value="">Set batch status…</option>{BATCH_STATUSES.map(([v]) => <option key={v}>{v}</option>)}<option>{URGENT}</option></select><button className="btn-ghost sm" onClick={() => setSel(new Set())}>Clear</button></div>}
      <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap", marginBottom: 6 }}><PackGroupTabs value={grp} onChange={setGrp} counts={grpN} /><span className="small-muted">{rows.length} order{rows.length === 1 ? "" : "s"}</span></div>
      {tpoOrders.loading ? <div className="loading">Loading…</div> : rows.length === 0 ? <Empty>No order matches.</Empty> : (
        <div className="table-wrap"><table className="tbl qc-tbl tp-orders-tbl"><thead><tr><th onClick={(e) => e.stopPropagation()}><input type="checkbox" checked={rows.length > 0 && rows.slice(0, limit).every((o) => sel.has(o.id))} onChange={(e) => setSel(e.target.checked ? new Set(rows.slice(0, limit).map((o) => o.id)) : new Set())} /></th><th>Received</th><th>Age</th><th title="Entered by">By</th><th>Party</th><th>Brand</th><th>Approval</th><th>Eq. product</th><th>Type</th><th>Pack</th><th>Qty</th><th>Price</th><th>Value</th><th>Dispatch</th><th>Batch status</th><th>Next step</th><th>Material</th><th>Packing</th></tr></thead>
          <tbody>{rows.slice(0, limit).map((o) => {
            const late = isOpen(o) && o.expected_dispatch_date && o.expected_dispatch_date < today && o.order_status !== "Dispatched";
            return (
              <tr key={o.id} className="nx-orow" style={{ cursor: "pointer", "--c": BATCH_COLOR[o.batch_status] || "#94a3b8", "--bg": (SHEET_ROW[o.batch_status] || SHEET_ROW["No Status"])[0], "--fg": (SHEET_ROW[o.batch_status] || SHEET_ROW["No Status"])[1] }} onClick={() => setOpenId(o.id)}>
                <td onClick={(e) => e.stopPropagation()}><input type="checkbox" checked={sel.has(o.id)} onChange={(e) => setSel((x) => { const n = new Set(x); if (e.target.checked) n.add(o.id); else n.delete(o.id); return n; })} /></td><td><div title="Order receipt date">Order {fmtDate(o.order_date)}</div><div title="Advance receipt date" className="small-muted">Adv. {o.advance_received_date ? fmtDate(o.advance_received_date) : "—"}</div>{(o.advance_state || Number(o.advance_amount) > 0) && <div title={o.advance_remarks || "Advance payment"} style={{ fontSize: 12, fontWeight: 600, color: (ADVANCE_STATES.find((a) => a[0] === o.advance_state) || [])[2] || "#475569" }}>{(ADVANCE_STATES.find((a) => a[0] === o.advance_state) || [])[1] || "Advance"}{Number(o.advance_amount) > 0 ? ` ₹${Number(o.advance_amount).toLocaleString("en-IN")}` : ""}</div>}</td><td>{isOpen(o) && ageDays(o, today) != null ? <span className={`nx-age ${ageDays(o, today) > 90 ? "r" : ageDays(o, today) > 60 ? "o" : ageDays(o, today) > 30 ? "y" : "g"}`}>{ageDays(o, today)}d</span> : "—"}</td><td className="tp-by"><EnteredBy o={o} /></td><td><b>{o.company_name}</b>{o.order_status !== "New" && <small className="small-muted"> · {o.order_status}</small>}{o.po_number && <div className="small-muted" style={{ fontSize: 12 }}>PO {o.po_number}</div>}</td>
                <td><span className={`tp-brand${o.urgent ? " tp-urgent" : ""}`} title={o.urgent ? URGENT : undefined}>{o.brand_name}</span>{o.mrp_option && <div style={{ fontSize: 12, fontWeight: 700, color: "#7c3aed" }}>{o.mrp_option === "with" ? "With MRP" : `Without MRP${o.export_country ? ` · ${o.export_country}` : ""}`}</div>}{o.remarks && <div className="small-muted" style={{ fontSize: 12, fontStyle: "italic", maxWidth: 260 }} title={o.remarks}>📝 {String(o.remarks).length > 90 ? `${String(o.remarks).slice(0, 90)}…` : o.remarks}</div>}</td><td>{o.retention_approval_number ? <><button type="button" className="nx-link" title="Show every order with this approval number" onClick={(e) => { e.stopPropagation(); setAppr(o.retention_approval_number); }} style={{ background: "none", border: 0, padding: 0, font: "inherit", color: "inherit", textDecoration: "underline", cursor: "pointer" }}>{o.retention_approval_number}</button>{o.upload_url && <a href={o.upload_url} target="_blank" rel="noreferrer" title="Open the uploaded file" onClick={(e) => e.stopPropagation()}> 📎</a>}</> : "—"}</td><td>{eqName[o.equivalent_product_id] || "—"}</td><td>{o.order_type ? splitTypes(o.order_type).map((t) => <span key={t} className={`nx-type t-${t.split(" ")[0].toLowerCase()}`} style={{ marginRight: 3 }}>{t}</span>) : "—"}</td><td>{o.pack_size}</td><td>{o.order_qty}</td><td>{o.order_price || "—"}</td><td>{o.order_value ? inr(o.order_value) : "—"}</td>
                <td style={late ? { color: "#b91c1c", fontWeight: 700 } : undefined}>{o.expected_dispatch_date ? fmtDate(o.expected_dispatch_date) : "—"}{late ? " ⚠" : ""}{o.dispatch_date && <div className="small-muted" style={{ fontSize: 12, fontWeight: 400, color: "inherit" }}>🚚 {fmtDate(o.dispatch_date)}{o.lr_no ? ` · LR ${o.lr_no}` : ""}{o.delivered_date ? " · ✔ delivered" : ""}</div>}</td>
                <td onClick={(e) => e.stopPropagation()}>
                  <select className="tp-sel" style={{ background: BATCH_COLOR[o.batch_status] || "#94a3b8" }} value={o.batch_status} onChange={(e) => setBatchStatus(o, e.target.value)}>
                    {BATCH_STATUSES.map(([v]) => <option key={v}>{v}</option>)}<option value={URGENT}>{o.urgent ? "✕ Remove the urgent mark" : URGENT}</option></select>{o.production_done_at && <div className="small-muted" style={{ fontSize: 11, marginTop: 2 }} title="When Production Done was clicked">✔ {fmtDateTime(o.production_done_at)}{o.production_done_by ? ` · ${o.production_done_by}` : ""}</div>}</td>
                <td style={{ whiteSpace: "nowrap" }}>{(() => { const n = isOpen(o) ? nextStage(stagesOf[o.id]) : null; if (!n) return <span className="small-muted">—</span>; const late = lateDays(n, today); return <span style={late ? { color: "#b91c1c", fontWeight: 700 } : undefined} title={n.owner_name || ""}>{STAGE_LABEL[n.stage]}<div className="small-muted" style={{ fontSize: 12, fontWeight: 400, color: "inherit" }}>{late ? `${late} ${late === 1 ? "day" : "days"} late` : `due ${fmtDate(n.due_date)}`}</div></span>; })()}</td>
                <td>{(() => { const m = isOpen(o) ? R?.map.get(o.id) : null; if (!m) return <span className="small-muted">—</span>; const sl = shortLines(m); return <span title={m.reasons.join("; ") || sl.map((l) => `${l.material}: short ${l.short}`).join("; ")}><Chip text={STATUS_LABEL[m.status]} color={STATUS_COLOR[m.status]} />{m.status === "short" && <div className="small-muted" style={{ fontSize: 12 }}>{sl.length} {sl.length === 1 ? "item" : "items"}</div>}</span>; })()}</td>
                <td title={(livePack[o.id]?.parts || []).map((x) => `${x.name}: ${x.status} (${x.note})`).join("\n")}><Chip text={packOf(o)} color={PACK_COLOR[packOf(o)]} />{o.pack_go_status && <span className="tp-chip" style={{ background: o.pack_go_status === "go" ? "#16a34a" : "#dc2626", marginLeft: 5 }} title={`${o.pack_go_by_name || ""} · ${o.pack_go_note || ""}`}>{o.pack_go_status === "go" ? "Pack: go ahead" : "Pack: hold"}</span>}{o.packing_notes && <span title={o.packing_notes} style={{ marginLeft: 5, cursor: "help" }}>📝</span>}</td>
              </tr>);
          })}</tbody></table>
          {rows.length > limit && <div style={{ padding: 8 }}><button className="btn-ghost" onClick={() => setLimit(limit + 200)}>Show more ({rows.length - limit} left)</button></div>}
        </div>)}
      {edit && (edit.draft || edit.row) && <OrderForm row={edit.row} onClose={() => { setOpenId(null); stageT.reload(); }} />}
      {importing && <ImportCsv onClose={() => setImporting(false)} />}
      {dialog}
      {closing && <TpCloseOrder order={closing} onClose={() => setClosing(null)} onDone={() => tpoOrders.reload()} />}
      {fill && <TpValueGaps onClose={() => setFill(false)} openOrder={(id) => setOpenId(id)} />}
      {appr && (
        <Modal wide title={`Orders with approval number: ${appr.trim()}`} onClose={() => setAppr(null)} actions={<button className="btn-ghost" onClick={() => setAppr(null)}>Close</button>}>
          <div className="small-muted" style={{ marginBottom: 8 }}>Active orders sharing the same approval number (closed orders are left out). Found {apprRows.length} active {apprRows.length === 1 ? "order" : "orders"}.</div>
          <div className="table-wrap"><table className="tbl qc-tbl"><thead><tr><th>Date</th><th>Company</th><th>Brand</th><th>Pack</th><th>Qty</th><th>Batch status</th><th>Packing</th></tr></thead>
            <tbody>{apprRows.map((o) => (
              <tr key={o.id} className="nx-orow" style={{ cursor: "pointer", "--c": BATCH_COLOR[o.batch_status] || "#94a3b8", "--bg": (SHEET_ROW[o.batch_status] || SHEET_ROW["No Status"])[0], "--fg": (SHEET_ROW[o.batch_status] || SHEET_ROW["No Status"])[1] }} onClick={() => { setAppr(null); setOpenId(o.id); }}>
                <td>{fmtDate(o.actual_order_date)}</td><td>{o.company_name}</td><td><span className={o.urgent ? "tp-urgent" : undefined}>{o.brand_name}</span></td><td>{o.pack_size}</td><td>{o.order_qty}</td><td>{o.batch_status}</td><td><Chip text={o.packing_overall_status} color={PACK_COLOR[o.packing_overall_status]} /></td>
              </tr>))}</tbody></table></div>
        </Modal>)}
    </>
  );
}

const DATE_FIELDS = ["order_date", "advance_received_date", "expected_dispatch_date", "dispatch_date", "delivered_date"];
function YesNo({ label, value, onChange }) {
  return (
    <Field label={label}><div className="nx-chips" style={{ margin: 0 }}>{["Yes", "No"].map((v) => <button type="button" key={v} className={value === v ? "on" : ""} style={{ "--c": v === "Yes" ? "#15803d" : "#b45309" }} onClick={() => onChange(value === v ? "" : v)}>{v}</button>)}</div></Field>
  );
}

// Quote box inside the order window: request a repeat quote from this order (the order is saved first, then Repeat quote opens filled in).
function OrderQuoteBox({ row, f, busy, onRequest }) {
  const [reqs, setReqs] = useState(null);
  useEffect(() => { if (!row) return; let live = true; supabase.rpc("zq_order_quotes", { p_order: row.id }).then(({ data }) => { if (live) setReqs(data || []); }); return () => { live = false; }; }, [row]);
  const price = Number(String(f.order_price || "").trim()), priceOk = /^[0-9]+(\.[0-9]+)?$/.test(String(f.order_price || "").trim()) && price > 0;
  const live = (reqs || []).filter((r) => r.status !== "cancelled");
  const open = (id) => { try { sessionStorage.setItem("zq_prefill", JSON.stringify({ open: id })); } catch { /* ignore */ } window.location.hash = "quotes"; };
  let why = "";
  if (!row) why = "Save the order to request a quote.";
  else if (!f.party_id) why = "Choose the party from the Parties list first (a repeat quote needs a party that is already in the party master).";
  else if (!priceOk) why = "Add the price per piece first.";
  return <div style={{ border: "1px solid #c7d2fe", background: "#eef2ff", borderRadius: 8, padding: "8px 12px", margin: "10px 0", display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
    <b>Quote</b>
    {live.length ? <span style={{ fontSize: 13 }}>{live.map((r) => <span key={r.request_id} style={{ marginRight: 10 }}>{r.quote_no || "Waiting for approval"} · {({ requested: "waiting for the owners", approved: "approved, to share", sent: "shared", accepted: "accepted", lost: "lost", expired: "expired" })[r.status] || r.status} <button type="button" className="btn-ghost sm" onClick={() => open(r.request_id)}>Open</button></span>)}</span>
      : why ? <span className="small-muted">{why}</span>
      : <><button type="button" className="btn-primary sm" disabled={busy} onClick={onRequest}>Save and prepare quote</button><span className="small-muted">Saves this order and opens the quote form filled in from it. The request is created only when you press “Apply for approval” there.</span></>}
  </div>;
}

function OrderForm({ row, onClose }) {
  const d = useData();
  const { tpoParties, tpoProducts, tpoCommercials, tpoApprovals, tpoOrders, tpoPacking, tpoEqProducts, tpoPackingMaterials, tpoDealingHands } = d;
  const [ask, dialog] = useConfirm(); const R = useReadiness();
  const isNew = !row; const [closeDlg, setCloseDlg] = useState(false);
  const hasParts = !!row && partsOfOrder(row.id, d.dispatchEntries.rows, d.dispatchEntryOrders.rows).length > 0;
  const [step, setStep] = useState("order");
  const [f, setF] = useState(() => ({
    order_date: row?.order_date || todayISO(), po_number: row?.po_number || "", mrp_option: row?.mrp_option || "", export_country: row?.export_country || "", advance_received_date: row?.advance_received_date || "", expected_dispatch_date: row?.expected_dispatch_date || "",
    dispatch_date: row?.dispatch_date || "", invoice_no: row?.invoice_no || "", transporter: row?.transporter || "", lr_no: row?.lr_no || "", tracking_url: row?.tracking_url || "", delivered_date: row?.delivered_date || "", proof_path: row?.proof_path || "", invoice_path: row?.invoice_path || "", bilty_path: row?.bilty_path || "", dispatched_qty: row?.dispatched_qty ?? "",
    company_name: row?.company_name || "", dealing_hand: row?.dealing_hand || "", brand_name: row?.brand_name || "", pack_size: row?.pack_size || "", order_qty: row?.order_qty || "",
    advance_state: row?.advance_state || (row?.advance_received_date ? "received" : ""), packing_notes: row?.packing_notes || "",
    advance_amount: row?.advance_amount ?? "", advance_remarks: row?.advance_remarks || "", dispatch_remarks: row?.dispatch_remarks || "",
    // an existing order with no email / number yet shows the party master's (saved with the order, and used by the send buttons)
    email_address: row?.email_address || (row ? tpoParties.rows.find((p) => p.id === row.party_id)?.email : "") || "", contact_no: row?.contact_no || (row ? tpoParties.rows.find((p) => p.id === row.party_id)?.phone : "") || "", billing_address: row?.billing_address || "", delivery_address: row?.delivery_address || "",
    delivery_type: row?.delivery_type || "", dispatch_through: row?.dispatch_through || "", composition: row?.composition || "", instruction: row?.instruction || "",
    customer_care_info: row?.customer_care_info || "", rate_checked: row?.rate_checked || "No", retention_approval_number: row?.retention_approval_number || "", gst_no: row?.gst_no || "",
    mrp: row?.mrp || "", order_price: row?.order_price || "", order_value: row?.order_value ?? "", upload_url: row?.upload_url || "", order_status: row?.order_status || "New", equivalent_product_id: row?.equivalent_product_id || "",
    batch_status: row?.batch_status || "No Status", urgent: !!row?.urgent, pack_group: row?.pack_group || "", remarks: row?.remarks || "", order_type: row?.order_type || "", classification: row?.classification || "", key_ingredients: row?.key_ingredients || "",
    party_id: row?.party_id || null, product_id: row?.product_id || null, ppc_id: row?.ppc_id || null,
    tm_registered: row?.tm_registered || "", tm_affidavit_received: row?.tm_affidavit_received || "", tm_party_informed: row?.tm_party_informed || "", tm_reason: row?.tm_reason || "",
    tm_status: row?.tm_status || "", tm_app_no: row?.tm_app_no || "", tm_source_id: row?.tm_source_id || null,
  }));
  // the party may answer its form while this order is open here: take the new values over, but only in boxes nobody touched, so Save never wipes them
  const rowWas = useRef(row);
  useEffect(() => { const before = rowWas.current; rowWas.current = row; if (row && before && before !== row) setF((x) => takeOver(x, before, row)); }, [row]);
  const saved = useMemo(() => (row ? tpoPacking.rows.filter((p) => p.order_id === row.id) : []), [tpoPacking.rows, row]);
  const [mats, setMats] = useState(() => saved.map((m) => ({ ...m, kind: kindOf(m.item_type, m.kind), by_party: !!m.by_party })));
  const [startIds] = useState(() => saved.map((m) => m.id)); // the lines on screen when the order was opened: only these can be removed by Save, never a line someone else added meanwhile
  const [busy, setBusy] = useState(false);
  const [more, setMore] = useState([]); // more products on the same order form (new orders only): one order is saved for each
  const [copied, setCopied] = useState(null); const [otherPack, setOtherPack] = useState(false); const [linkIt, setLinkIt] = useState(true); const [addHand, setAddHand] = useState(null);
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const parties = useMemo(() => tpoParties.rows.filter((p) => p.is_active), [tpoParties.rows]);
  const prodLabel = (p) => `${p.brand_name}${p.pack_size ? ` · ${p.pack_size}` : ""}`;
  const products = useMemo(() => tpoProducts.rows.filter((p) => p.is_active), [tpoProducts.rows]);
  const myLegacy = parties.find((x) => x.id === f.party_id)?.legacy_id;
  const partyProducts = useMemo(() => { if (!f.party_id) return []; const viaRate = new Set(tpoCommercials.rows.filter((c) => c.is_active && c.party_id === f.party_id).map((c) => c.product_id)); return products.filter((p) => viaRate.has(p.id) || (myLegacy && (p.party_legacy_ids || []).includes(myLegacy))); }, [products, tpoCommercials.rows, f.party_id, myLegacy]);
  const brands = useMemo(() => { const mine = partyProducts; const src = mine.length ? mine : products; return [...new Set(src.map((p) => p.brand_name))].sort(); }, [products, partyProducts]);
  const packSizes = useMemo(() => [...new Set(products.filter((p) => normName(p.brand_name) === normName(f.brand_name) && p.pack_size).map((p) => p.pack_size))].sort(), [products, f.brand_name]);
  const comm = useMemo(() => (f.party_id && f.product_id ? tpoCommercials.rows.filter((c) => c.is_active && c.party_id === f.party_id && c.product_id === f.product_id) : []), [tpoCommercials.rows, f.party_id, f.product_id]);
  const price = Number(String(f.order_price || "").trim()), priceOk = /^[0-9]+(\.[0-9]+)?$/.test(String(f.order_price || "").trim()) && price > 0;
  const ppc = comm.find((c) => c.id === f.ppc_id) || (comm.length === 1 ? comm[0] : null);
  const approval = useMemo(() => tpoApprovals.rows.find((a) => a.approval_number.toLowerCase() === f.retention_approval_number.trim().toLowerCase()), [tpoApprovals.rows, f.retention_approval_number]);
  // Trademark status comes from the Trademarks app (Third-party Brands) when the brand is listed there
  const [tmTouched, setTmTouched] = useState(!isNew);
  const tmHit = useMemo(() => (d.canIpr ? findTrademark(d.iprThird.rows, f.brand_name, f.company_name) : null), [d.canIpr, d.iprThird.rows, f.brand_name, f.company_name]);
  useEffect(() => {
    if (!tmHit) { if (d.canIpr && !d.iprThird.loading) setF((x) => (x.tm_source_id ? { ...x, tm_source_id: null, tm_status: "", tm_app_no: "" } : x)); return; }
    const sg = suggestFrom(tmHit.rec);
    setF((x) => ({ ...x, tm_source_id: tmHit.rec.id, tm_status: tmHit.rec.status || "", tm_app_no: tmHit.rec.app_no || "",
      ...(tmTouched ? {} : { tm_registered: sg.registered, tm_affidavit_received: x.tm_affidavit_received || sg.affidavit }) }));
  }, [tmHit]); // eslint-disable-line react-hooks/exhaustive-deps
  const setTm = (k, v) => { setTmTouched(true); setF((x) => ({ ...x, [k]: v })); };
  const hands = useMemo(() => tpoDealingHands.rows.filter((h) => h.is_active).map((h) => h.name), [tpoDealingHands.rows]);

  const pickParty = (name) => {
    const p = parties.find((x) => normName(x.name) === normName(name));
    if (!p) { setF((x) => ({ ...x, company_name: name, party_id: null, ppc_id: null })); return; }
    setF((x) => ({ ...x, company_name: p.name, party_id: p.id, ppc_id: null, email_address: x.email_address || p.email || "", contact_no: x.contact_no || p.phone || "", billing_address: x.billing_address || p.billing_address || "",
      delivery_address: x.delivery_address || p.delivery_address || "", delivery_type: x.delivery_type || p.delivery_type || "", dispatch_through: x.dispatch_through || p.dispatch_through || "", gst_no: x.gst_no || p.gst_no || "",
      customer_care_info: x.customer_care_info || [p.customer_care_no, p.customer_care_email].filter(Boolean).join(" · ") }));
  };
  // Same product ordered before: approval number, Eq. product and the packing lines come from its last order (packing scales with this order's quantity)
  const autoFill = (prod, brand, pack, qty, code) => {
    if (!isNew || !String(brand || "").trim() || !String(pack || "").trim()) return;
    const last = lastOrderFor(tpoOrders.rows, { product_id: prod?.id || null, brand_name: brand, pack_size: pack, alike: code ? (o) => productOf(ix, o.brand_name, o.pack_size)?.f.code === code : null });
    setF((x) => ({ ...x, retention_approval_number: x.retention_approval_number || prod?.approval_number || last?.retention_approval_number || suggestApproval(tpoOrders.rows, { product_id: prod?.id || null, brand_name: brand, pack_size: pack })?.number || "", equivalent_product_id: x.equivalent_product_id || prod?.equivalent_product_id || last?.equivalent_product_id || "" }));
    if (!last) { setCopied(null); return; }
    setMats((cur) => (cur.every((m) => !String(m.item_type || "").trim() || m._copied) ? scaleLines(linesFromOrder(last, R?.packing || tpoPacking.rows).map((l, i) => ({ ...l, key: `c${i}${Date.now()}`, available_qty: "", remarks: "", _copied: true })), qty) : cur));
    setCopied({ date: last.actual_order_date || last.order_date, party: last.company_name });
  };
  const apSuggest = useMemo(() => (f.retention_approval_number.trim() || !String(f.brand_name || "").trim() ? null
    : suggestApproval(tpoOrders.rows, { product_id: f.product_id || null, brand_name: f.brand_name, pack_size: f.pack_size, exceptId: row?.id })), [tpoOrders.rows, f.retention_approval_number, f.brand_name, f.pack_size, f.product_id, row?.id]);
  const bomAps = useTable("bom_approvals", { order: "approval_no", ascending: true });
  const bomSuggest = useMemo(() => (f.retention_approval_number.trim() || apSuggest ? [] : suggestBomApprovals(bomAps.rows, f.brand_name)), [bomAps.rows, f.retention_approval_number, f.brand_name, apSuggest]);
  // Common product master: choose the BOM product. The order takes its name, pack size and approval number; the last order of the same product (also under an earlier name) still fills the packing.
  const ix = useProductMaster(), [picked, setPicked] = useState(null);
  const mine = useMemo(() => (ix ? partyProducts.map((p) => productOf(ix, p.brand_name, p.pack_size)?.f).filter(Boolean) : []), [ix, partyProducts]);
  const listed = (x) => { const all = products.filter((p) => productOf(ix, p.brand_name, p.pack_size)?.f.code === x.code); return all.find((p) => (p.party_legacy_ids || []).includes(myLegacy)) || all[0] || null; };
  const pickBom = (x) => {
    const hit = listed(x), ap = oneApproval(x);
    setPicked(x); setOtherPack(false);
    setF((v) => ({ ...v, brand_name: x.base, pack_size: x.pack || v.pack_size, product_id: hit?.id || null, ppc_id: null, composition: v.composition || hit?.composition || "", instruction: v.instruction || hit?.instruction || "",
      classification: v.classification || hit?.classification || "", retention_approval_number: isNew ? ap || hit?.approval_number || "" : v.retention_approval_number || ap }));
    autoFill(hit, x.base, x.pack, f.order_qty, x.code);
  };
  const applyProduct = (hit) => {
    setF((x) => ({ ...x, brand_name: hit.brand_name, product_id: hit.id, ppc_id: null, pack_size: hit.pack_size || x.pack_size, composition: x.composition || hit.composition || "", instruction: x.instruction || hit.instruction || "",
      classification: x.classification || hit.classification || "", retention_approval_number: x.retention_approval_number || hit.approval_number || "" }));
    setOtherPack(false); autoFill(hit, hit.brand_name, hit.pack_size, f.order_qty);
  };
  const pickProduct = (label) => {
    const sameBrand = products.filter((p) => normName(p.brand_name) === normName(label));
    const hit = products.find((p) => prodLabel(p) === label) || sameBrand.find((p) => (p.party_legacy_ids || []).includes(myLegacy)) || (sameBrand.length === 1 ? sameBrand[0] : null);
    if (!hit) { setF((x) => ({ ...x, brand_name: label, product_id: null, ppc_id: null, pack_size: sameBrand.length ? "" : x.pack_size })); return; }
    applyProduct(hit);
  };
  const pickPack = (v) => {
    if (v === "__other") { setOtherPack(true); setF((x) => ({ ...x, pack_size: "", product_id: null, ppc_id: null })); return; }
    const hit = products.find((p) => normName(p.brand_name) === normName(f.brand_name) && p.pack_size === v);
    if (hit) applyProduct(hit); else setF((x) => ({ ...x, pack_size: v }));
  };
  const setQty = (e) => {
    const v = e.target.value;
    if (/[^0-9,\s]/.test(v)) { toast("Quantity takes numbers only. Write anything else, like 3100 + 1434, in Remarks.", "err"); return; }
    setF((x) => ({ ...x, order_qty: v, order_value: calcValue(v, x.order_price) ?? x.order_value })); setMats((m) => scaleLines(m, v));
  };
  const setPrice = (v) => setF((x) => ({ ...x, order_price: v, order_value: calcValue(x.order_qty, v) ?? x.order_value }));
  // BOM sell price: filled in only when name, approval number and pack size all match. The formula linked in Product Master is only offered, with its name.
  const fMaps = useTable("tpo_product_formula", { order: "brand_name", ascending: true });
  const fForms = useTable("bom_formulas", { order: "code", ascending: true });
  const fPrices = useTable("bom_formula_prices", { order: "code", ascending: true });
  const bomPrice = useBomPrice(f.brand_name, f.retention_approval_number, f.pack_size), bomRate = bomPrice?.price ? String(bomPrice.price) : "";
  const linked = useMemo(() => (bomRate ? null : linkedPriceFor({ brand: f.brand_name, pack: f.pack_size }, fMaps.rows, fForms.rows, fPrices.rows)), [bomRate, fMaps.rows, fForms.rows, fPrices.rows, f.brand_name, f.pack_size]);
  const agreedRate = ppc?.rate_per_unit_ex_gst != null && Number(ppc.rate_per_unit_ex_gst) > 0 ? String(Number(ppc.rate_per_unit_ex_gst)) : "";
  // an empty price starts with the BOM sell price (a new order: else the agreed rate). Nothing already entered is replaced, neither a price nor a value;
  // a price that was filled here by itself follows when the product is changed.
  const autoPrice = useRef("");
  useEffect(() => {
    if (!bomPrice || !(isNew || isOpen(row))) return;
    const start = bomRate || (isNew ? agreedRate : ""), now = String(f.order_price || "").trim();
    const free = now ? now === autoPrice.current : !(Number(f.order_value) > 0);
    if (!free || start === now) return;
    autoPrice.current = start; setF((x) => ({ ...x, order_price: start, order_value: calcValue(x.order_qty, start) ?? (start ? x.order_value : "") }));
  }, [agreedRate, bomPrice]); // eslint-disable-line react-hooks/exhaustive-deps
  const impliedPrice = !String(f.order_price || "").trim() && qtyOf(f.order_qty) > 0 && Number(f.order_value) > 0 ? Math.round((Number(f.order_value) / qtyOf(f.order_qty)) * 100) / 100 : null;
  const useBtn = (v) => <button type="button" className="btn-ghost sm" style={{ marginLeft: 4 }} onClick={() => setPrice(v)}>Use ₹{v}</button>;
  const typed = String(f.order_price || "").trim(), same = (v) => typed !== "" && Number(typed) === Number(v);
  const priceHint = <span>
    {bomRate && (same(bomRate) ? <div style={{ color: "#15803d" }}>From the BOM. You can change it.</div> : <div>BOM sell price: <b>₹{bomRate}</b> <small>({bomPrice.name})</small>{useBtn(bomRate)}</div>)}
    {!bomRate && !typed && bomPrice && <div>No BOM price: {bomPrice.message}</div>}
    {linked && !same(linked.price) && <div>Linked BOM formula <b>{linked.name}</b>: ₹{linked.price}{useBtn(linked.price)}</div>}
    {agreedRate && !same(agreedRate) && <div>Agreed rate for this party and product: <b>₹{agreedRate}</b>{useBtn(agreedRate)}</div>}
    {impliedPrice && <div>The saved value works out to <b>₹{impliedPrice}</b> a piece{useBtn(String(impliedPrice))}</div>}
    <div>Order value = quantity × price.</div>
  </span>;
  const setMat = (key, k, v) => setMats((m) => m.map((x) => ((x.id || x.key) === key ? { ...x, [k]: v, _copied: false, ...(k === "required_qty" ? { auto: false } : {}) } : x)));
  const requests = useTable("tpo_pm_requests", { order: "created_at", ascending: false });
  const askedNames = new Set(requests.rows.filter((r) => r.status === "open").map((r) => r.name.toLowerCase()));
  // items reserved for this order but missing from its list are shown as lines too (once), so nothing that is kept for the order is forgotten
  const seen = useRef(new Set());
  const byName = useMemo(() => purchaseByName(tpoPackingMaterials.rows), [tpoPackingMaterials.rows]);
  const keyOfLine = (m) => (m.by_party ? null : byName.get(String(m.item_type || "").trim().toUpperCase())?.purchase_key || null);
  useEffect(() => {
    if (!row || !R?.ready) return;
    const extra = R.packing.filter((p) => p.order_id === row.id && p._reserved && !seen.current.has(p.key)); if (!extra.length) return;
    extra.forEach((p) => seen.current.add(p.key));
    setMats((cur) => [...cur, ...extra.filter((p) => !cur.some((m) => String(m.item_type || "").trim().toUpperCase() === p.item_type.trim().toUpperCase())).map((p) => ({ ...p, required_qty: String(p.required_qty || "") }))]);
  }, [R?.ready, R?.packing, row]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { mats.forEach((m) => { const k = keyOfLine(m); if (k) seen.current.add(k); }); }, [mats, byName]); // eslint-disable-line react-hooks/exhaustive-deps
  // reservations of this order whose item was on the list in this window and is not any more: Save releases them
  const dropped = () => { const keep = new Set(mats.map(keyOfLine).filter(Boolean)); return row ? (R?.reserves || []).filter((r) => r.order_id === row.id && seen.current.has(r.purchase_key) && !keep.has(r.purchase_key)) : []; };
  // taking a reserved item off the list (or changing it) only asks first; nothing is blocked
  const takeOff = async (m, toName, go) => {
    const k = keyOfLine(m), r = k && row ? (R?.reserves || []).find((x) => x.order_id === row.id && x.purchase_key === k) : null;
    const still = toName && byName.get(toName.trim().toUpperCase())?.purchase_key === k, twin = mats.some((x) => (x.id || x.key) !== (m.id || m.key) && keyOfLine(x) === k);
    if (r && !still && !twin && !(await ask({ title: "This item is reserved for this order", body: `${m.item_type}: ${Number(r.qty).toLocaleString("en-IN")} reserved.\n\nIf you go on and press Save, the reservation is released too and other orders can use this stock.`, okText: "Yes, go on" }))) return;
    go();
  };
  // Ready / Short for the lines as they are on screen now, sharing the stock with every other open order
  const live = useMemo(() => {
    if (!R?.ready || (row && !isPlanning(row))) return null;
    const oid = row?.id || "__new", me = { ...(row || {}), id: oid, brand_name: f.brand_name, pack_size: f.pack_size, order_qty: f.order_qty, order_date: f.order_date, actual_order_date: row?.actual_order_date || f.order_date, created_at: row?.created_at || "9999" };
    return computeReadiness([...R.openOrders.filter((o) => o.id !== oid), me], { ...R.ctx, packing: [...R.packing.filter((p) => p.order_id !== oid), ...mats.map((m) => ({ ...m, order_id: oid }))] }).get(oid);
  }, [R?.ready, R?.ctx, R?.packing, R?.openOrders, row, mats, f.brand_name, f.pack_size, f.order_qty, f.order_date]);
  const sendRequest = async (m, kind, name) => {
    const n = String(name || "").trim().replace(/\s+/g, " "); if (!n) return;
    const have = tpoPackingMaterials.rows.find((x) => x.purchase_key && x.is_active && x.material_name.toLowerCase() === n.toLowerCase());
    if (have) { toast("That item is already in the Purchase list; choose it from the list.", "err"); return; }
    if (!askedNames.has(n.toLowerCase())) {
      const r = await run(supabase.from("tpo_pm_requests").insert({ name: n, print_kind: kind, order_id: row?.id || null, party_name: f.company_name || null, brand_name: f.brand_name || null }));
      if (!r.ok) return; requests.reload(); toast("Request sent to Purchase.");
    }
    setMats((x) => x.map((y) => ((y.id || y.key) === (m.id || m.key) ? { ...y, item_type: n, _adding: false, _newName: "", _copied: false } : y)));
  };
  const fillFromFormula = () => {
    const r = formulaPackingLines(f.brand_name, f.pack_size, qtyOf(f.order_qty), { formulas: R?.formulas, map: R?.mapByKey, links: R?.links, materials: tpoPackingMaterials.rows, pms: R?.pms });
    if (r.why) { toast(r.why, "err"); return; }
    const have = new Set(mats.map((m) => String(m.item_type || "").toLowerCase()));
    const add = r.lines.filter((l) => !have.has(l.item_type.toLowerCase()));
    setMats((cur) => [...cur.filter((m) => String(m.item_type || "").trim()), ...add.map((l, i) => ({ ...l, key: `f${i}${Date.now()}`, by_party: false, available_qty: "", remarks: "" }))]);
    toast(`${add.length} line${add.length === 1 ? "" : "s"} added from formula ${r.formula}.${r.unlinked.length ? ` Not linked to Purchase yet: ${r.unlinked.slice(0, 5).join(", ")}${r.unlinked.length > 5 ? "…" : ""}.` : ""}`);
  };
  const addHandName = async () => {
    const n = String(addHand || "").trim(); if (!n) return;
    const have = hands.find((h) => h.toLowerCase() === n.toLowerCase());
    if (!have) { const r = await run(supabase.from("tpo_dealing_hands").insert({ name: n })); if (!r.ok) return; tpoDealingHands.reload(); }
    setF((x) => ({ ...x, dealing_hand: have || n })); setAddHand(null);
  };

  const [upBusy, setUpBusy] = useState(false);
  const pickProof = async (file) => {
    if (!file || !row) return; setUpBusy(true);
    const r = await uploadProof(row.id, file); setUpBusy(false);
    if (r.error) { toast(r.error, "err"); return; }
    const w = await supabase.from("tpo_orders").update({ proof_path: r.path }).eq("id", row.id);
    if (w.error) { toast(w.error.message, "err"); return; }
    setF((x) => ({ ...x, proof_path: r.path })); tpoOrders.reload(); toast("Proof of delivery saved");
  };
  const pickDoc = async (kind, file) => {
    if (!file || !row) return; setUpBusy(true);
    const r = await uploadOrderDoc(row.id, file, kind); setUpBusy(false);
    if (r.error) { toast(r.error, "err"); return; }
    const col = kind === "invoice" ? "invoice_path" : "bilty_path";
    const w = await supabase.from("tpo_orders").update({ [col]: r.path }).eq("id", row.id);
    if (w.error) { toast(w.error.message, "err"); return; }
    setF((x) => ({ ...x, [col]: r.path })); tpoOrders.reload(); toast(kind === "invoice" ? "Invoice saved" : "Bilty saved");
  };
  const openDoc = async (path) => { const u = await proofUrl(path); if (u) window.open(u, "_blank", "noopener"); else toast("Could not open the file.", "err"); };
  const openProof = async () => { const u = await proofUrl(f.proof_path); if (u) window.open(u, "_blank", "noopener"); else toast("Could not open the file.", "err"); };
  const save = async (opts) => {
    if (busy) return;
    const thenQuote = opts && opts.quote === true;
    if (!f.company_name.trim()) { toast("Enter the party (company) name.", "err"); return; }
    if (!f.brand_name.trim()) { toast("Enter the brand.", "err"); return; }
    if (isDreamax && !f.mrp_option) { toast("Dreamax order: choose With MRP or Without MRP.", "err"); return; }
    if (isDreamax && f.mrp_option === "without" && !f.export_country) { toast("Dreamax order without MRP: choose Philippines or UAE.", "err"); return; }
    if (String(f.order_qty || "").trim() && /[^0-9,\s]/.test(f.order_qty)) { toast("Quantity takes numbers only. Write anything else in Remarks.", "err"); return; }
    if (f.tracking_url.trim() && !/^https?:\/\//i.test(f.tracking_url.trim())) { toast("The tracking link must start with http:// or https://", "err"); return; }
    if (f.tm_registered === "No" && f.tm_affidavit_received === "No" && f.tm_party_informed === "No" && !f.tm_reason.trim()) { toast("Write the reason the party was not informed.", "err"); return; }
    const body = { ...Object.fromEntries(Object.entries(f).map(([k, v]) => [k, DATE_FIELDS.includes(k) ? (v || null) : typeof v === "string" ? txt(v) : v])),
      company_name: f.company_name.trim(), brand_name: f.brand_name.trim(), order_value: nm(f.order_value) ?? 0, advance_amount: nm(f.advance_amount), dispatched_qty: nm(f.dispatched_qty), qty: qtyOf(f.order_qty) || null, rate_checked: f.rate_checked || "No",
      tm_registered: f.tm_registered || null, tm_affidavit_received: f.tm_registered === "No" ? f.tm_affidavit_received || null : null,
      tm_party_informed: f.tm_registered === "No" && f.tm_affidavit_received === "No" ? f.tm_party_informed || null : null,
      tm_reason: f.tm_registered === "No" && f.tm_affidavit_received === "No" && f.tm_party_informed === "No" ? txt(f.tm_reason) : null,
      tm_status: f.tm_status || null, tm_app_no: f.tm_app_no || null, tm_source_id: f.tm_source_id || null,
      advance_state: f.advance_state || (f.advance_received_date ? "received" : null), packing_notes: txt(f.packing_notes),
      po_number: txt(f.po_number), mrp_option: isDreamax ? f.mrp_option || null : null, export_country: isDreamax && f.mrp_option === "without" ? f.export_country || null : null,
      order_status: f.order_status, batch_status: f.batch_status, urgent: f.urgent, pack_group: f.pack_group || null, actual_order_date: actualOrderDate(f.order_date, f.advance_received_date),
      ppc_id: ppc?.id || f.ppc_id || null, default_rate_per_unit_ex_gst: ppc?.rate_per_unit_ex_gst ?? null, default_primary_pack: ppc?.primary_pack || null, default_shipper_with_box: ppc?.shipper_with_box_name || null };
    { const miss = orderGaps({ ...body, order_qty: f.order_qty }, isNew ? mats.filter((m) => String(m.item_type || "").trim()) : saved, true).filter((x) => x.k !== "packing" || isNew);
      if (miss.length && !(await ask({ title: "Did you forget something?  कुछ छूट गया क्या?", body: `${miss.map((x) => `${gapText(x)} / ${gapText(x, true)}`).join("  •  ")}. You can save now and fill it later, but the order will keep showing as incomplete.`, okText: "Save anyway / ऐसे ही सेव करें" }))) return; }
    if (!isNew) {
      const b = moveBlockers(row, { ...row, ...body }); if (b.length) { toast(blockText(b), "err"); return; }
      if (body.batch_status === "Under Production" && row.batch_status !== "Under Production" && live?.status === "short" && !(await ask(shortWarn(row, live)))) return;
    }
    else { const b = moveBlockers({}, body); if (b.length) { toast(blockText(b), "err"); return; } }
    if (isNew) {
      const twin = repeatedOrder(tpoOrders.rows, { ...body, order_qty: f.order_qty });
      if (twin && !(await ask({ title: "Looks like a copy of an order", body: `An order from ${twin.company_name} for ${twin.brand_name}, ${twin.order_qty} pcs, dated ${fmtDate(twin.order_date || twin.actual_order_date)} already exists. Save this one as well?`, okText: "Save anyway" }))) return;
    }
    setBusy(true);
    const r = isNew ? await supabase.from("tpo_orders").insert(body).select("id").single() : await supabase.from("tpo_orders").update(body).eq("id", row.id).select("id").single();
    if (r.error) { setBusy(false); toast(r.error.message, "err"); return; }
    const id = r.data.id;
    await linkProducts([{ x: picked, name: body.brand_name, pack: body.pack_size }, ...(isNew ? more : []).map((m) => ({ x: m.picked, name: String(m.brand_name || "").trim(), pack: m.pack_size }))]
      .filter((p) => stillPicked(p.x, p.name, p.pack)).map((p) => ({ name: p.name, pack: p.pack || "", code: p.x.code })));
    // email and contact number typed here are kept in the party master too (addresses only when the master has none), so the next order of this party fills in by itself
    if (body.party_id) {
      const w = await supabase.rpc("tpo_party_update", { p_party: body.party_id, p_changes: { email: f.email_address, phone: f.contact_no, billing_address: f.billing_address, delivery_address: f.delivery_address }, p_order: id });
      if (!w.error && Array.isArray(w.data) && w.data.length) { const nm_ = { email: "email", phone: "contact no.", billing_address: "billing address", delivery_address: "delivery address" }; tpoParties.reload(); toast(`Party master updated: ${w.data.map((k) => nm_[k]).join(", ")}`); }
    }
    // a party and a product that are not linked yet: save the link (an Agreed rates entry; the order's price becomes the rate when it is a valid number)
    if (body.party_id && body.product_id && linkIt && !tpoCommercials.rows.some((c) => c.is_active && c.party_id === body.party_id && c.product_id === body.product_id)) {
      const lk = await supabase.from("tpo_commercials").insert({ party_id: body.party_id, product_id: body.product_id, rate_per_unit_ex_gst: priceOk ? price : null, gst_percent: 18, is_active: true, source_list: "Order", notes: "Linked from an order" });
      if (lk.error) toast("The order is saved, but the party and product could not be linked: " + lk.error.message, "err"); else { tpoCommercials.reload(); toast("Party and product linked (Agreed rates)"); }
    }
    if (isNew) {
      const extra = more.filter((m) => String(m.brand_name || "").trim());
      let made = 0;
      for (const m of extra) {
        const q = String(m.order_qty || "").replace(/,/g, ""), price = nm(m.order_price);
        const ob = { ...body, brand_name: m.brand_name.trim(), pack_size: txt(m.pack_size), order_qty: q || null, qty: qtyOf(q) || null, product_id: m.product_id || null, composition: m.composition || null, instruction: null, classification: m.classification || null,
          order_price: price ? String(price) : null, order_value: price && qtyOf(q) ? Math.round(price * qtyOf(q) * 100) / 100 : 0, retention_approval_number: m.approval_number || null, equivalent_product_id: null, ppc_id: null, default_rate_per_unit_ex_gst: null, default_primary_pack: null, default_shipper_with_box: null,
          mrp: null, key_ingredients: null, packing_notes: null, tm_registered: null, tm_affidavit_received: null, tm_party_informed: null, tm_reason: null, tm_status: null, tm_app_no: null, tm_source_id: null, batch_status: "No Status", pack_group: null, order_status: "New" };
        const w = await supabase.from("tpo_orders").insert(ob).select("id").single();
        if (w.error) { toast(`Order 1 was saved. ${m.brand_name}: ${w.error.message}`, "err"); break; }
        made++;
      }
      if (made) toast(`${made + 1} orders saved (one for each product)`);
    }
    const released = dropped();
    const keep = new Set(mats.filter((m) => m.id).map((m) => m.id));
    const gone = startIds.filter((x) => !keep.has(x) && saved.some((m) => m.id === x));
    if (gone.length) { const x = await run(supabase.from("tpo_packing").delete().in("id", gone).select("id")); if (!x.ok) { setBusy(false); return; }
      // the database skips a line this login may not delete without giving an error, so count what was really removed
      if ((x.data || []).length < gone.length) { setBusy(false); tpoPacking.reload(); toast("The packing line could not be removed with your login. Please tell the owner.", "err"); return; } }
    for (const m of mats) {
      if (!String(m.item_type || "").trim()) continue;
      const req = Math.round(nm(m.required_qty) || 0), st = savedStock(m, byName);
      const mb = { order_id: id, item_type: m.item_type.trim(), kind: m.kind, by_party: !!m.by_party, required_qty: req, available_qty: st.av, availability_status: st.status, remarks: txt(m.remarks), expected_date: m.expected_date || null };
      const w = m.id ? await run(supabase.from("tpo_packing").update(mb).eq("id", m.id)) : await run(supabase.from("tpo_packing").insert(mb));
      if (!w.ok) { setBusy(false); return; }
    }
    if (released.length) { const x = await run(supabase.from("tpo_pm_reserve").delete().in("id", released.map((r) => r.id))); if (x.ok) await R.reloadReserves(); }
    setBusy(false); if (!(isNew && more.some((m) => String(m.brand_name || "").trim()))) { const w = isNew ? [] : moveWarnings(row, { ...row, ...body }); toast(moveMessage(isNew ? "Order saved" : "Saved.", null, w), w.length ? "warn" : undefined); } tpoOrders.reload(); tpoPacking.reload(); onClose();
    if (isNew && !thenQuote) { const g = partyGaps(body); if (g.length) toast(`Missing from party: ${g.map((x) => x.en).join(", ")}. Open the order and press Ask the party.`, "warn"); }
    if (thenQuote) { try { sessionStorage.setItem("zq_prefill", JSON.stringify({ party_id: body.party_id, order_id: id })); } catch { /* ignore */ } window.location.hash = "quotes"; }
  };
  const remove = async () => {
    if (!(await ask({ title: "Remove this order?", body: `${row.company_name} · ${row.brand_name}. It disappears from the lists; an owner can bring it back from the database.`, okText: "Remove", danger: true }))) return;
    const r = await run(supabase.from("tpo_orders").update({ deleted_at: new Date().toISOString() }).eq("id", row.id), "Order removed"); if (r.ok) { tpoOrders.reload(); onClose(); }
  };
  const isDreamax = /dreamax/i.test(f.company_name) && f.brand_name.trim() !== "";
  const T = (label, k, props = {}) => <Field label={label}><input className="form-inp" value={f[k]} onChange={set(k)} {...props} /></Field>;
  const A = (label, k, rows = 2) => <Field label={label}><textarea className="form-inp" rows={rows} value={f[k]} onChange={set(k)} /></Field>;
  const types = splitTypes(f.order_type);
  const toggleType = (t) => setF((x) => ({ ...x, order_type: joinTypes(splitTypes(x.order_type).includes(t) ? splitTypes(x.order_type).filter((y) => y !== t) : [...splitTypes(x.order_type), t]) }));

  const states = stepStates(f, mats.filter((m) => String(m.item_type || "").trim()).length);
  const idx = ORDER_STEPS.findIndex(([k]) => k === step), cur = states[step];
  const stepBar = (<>
    <div className="ord-steps" role="tablist">{ORDER_STEPS.map(([k, label], i) => { const st = states[k]; return (
      <button type="button" key={k} role="tab" aria-selected={k === step} title={st.note || "Complete"} className={`ord-s ${st.state}${k === step ? " cur" : ""}`} onClick={() => setStep(k)}>
        <span className="ord-n">{st.state === "done" ? "✓" : i + 1}</span><span className="ord-l">{label}</span></button>); })}</div>
    {cur.note && <div className={"rg-note " + (cur.state === "todo" ? "amber" : "grey")} style={{ marginBottom: 8 }}>{ORDER_STEPS[idx][1]}: {cur.note}</div>}
  </>);
  const stepNav = (<div className="ord-nav">
    <button type="button" className="btn-ghost" disabled={idx <= 0} onClick={() => setStep(ORDER_STEPS[idx - 1][0])}>← Back{idx > 0 ? `: ${ORDER_STEPS[idx - 1][1]}` : ""}</button>
    <span className="small-muted">Step {idx + 1} of {ORDER_STEPS.length}. Save keeps everything on all steps.</span>
    <button type="button" className="btn-ghost" disabled={idx >= ORDER_STEPS.length - 1} onClick={() => setStep(ORDER_STEPS[idx + 1][0])}>Next: {idx < ORDER_STEPS.length - 1 ? ORDER_STEPS[idx + 1][1] : ""} →</button>
  </div>);

  return (
    <Modal wide title={isNew ? "New order" : `${row.company_name} · ${row.brand_name}`} onClose={onClose}
      actions={<>{!isNew && <button className="btn-danger" onClick={remove} style={{ marginRight: "auto" }}>Remove</button>}{!isNew && isOpen(row) && <button className="btn-ghost" onClick={() => setCloseDlg(true)}>Close order…</button>}<button className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" onClick={save} disabled={busy}>{busy ? "Saving…" : "Save"}</button></>}>
      {!isNew && <div className="small-muted" style={{ marginBottom: 6 }}>Entered by <EnteredBy o={row} /> · {fmtDateTime(row.created_at)}</div>}
      {!isNew && row.production_done_at && <div className="small-muted" style={{ marginBottom: 6 }}>✔ Production done {fmtDateTime(row.production_done_at)}{row.production_done_by ? ` by ${row.production_done_by}` : ""}</div>}
      {!isNew && isOpen(row) && (() => { const gaps = orderGaps(row, saved, true); return gaps.length ? <div className="skip-strip" role="note"><b>⚠ Still to do on this order / इस ऑर्डर में अभी बाकी:</b>{gaps.map((g) => <span key={g.k} className="skip-chip">☐ {gapText(g)} · {gapText(g, true)}</span>)}</div> : <div className="skip-strip ok">✅ Our side is complete on this order · हमारी तरफ़ से कुछ बाकी नहीं</div>; })()}
      {!isNew && isOpen(row) && <TpAskParty row={row} />}
      {closeDlg && <TpCloseOrder order={row} onClose={() => setCloseDlg(false)} onDone={() => { tpoOrders.reload(); onClose(); }} />}
      {stepBar}
      <div className="ord-step" style={{ display: step === "order" ? "block" : "none" }}>
      <h4 className="tp-h">Order</h4>
      <div className="form-grid">
        <Field label="Order Receipt Date"><input className="form-inp" type="date" title="The day the order was received (not the payment receipt date)" value={f.order_date} onChange={set("order_date")} /></Field>
        <Field label="PO Number"><input className="form-inp" value={f.po_number} onChange={set("po_number")} placeholder="Party's PO no." /></Field>
        <Field label="Advance Receipt Date"><input className="form-inp" type="date" title="The day the advance payment was received. Age is counted from this date when it is filled." value={f.advance_received_date} onChange={set("advance_received_date")} /></Field>
        <Field label="Party name" hint={f.party_id ? "Linked to the Parties list; contact and delivery details are filled in." : "Pick from the list to link it and fill the details."}>
          <input className="form-inp" list="tp-parties" value={f.company_name} onChange={(e) => pickParty(e.target.value)} /><datalist id="tp-parties">{parties.map((p) => <option key={p.id} value={p.name} />)}</datalist></Field>
        <Field label="Dealing hand">
          <select className="form-inp" value={f.dealing_hand} onChange={(e) => (e.target.value === "__add" ? setAddHand("") : setF((x) => ({ ...x, dealing_hand: e.target.value })))}>
            <option value="">Choose…</option>{hands.map((h) => <option key={h} value={h}>{h}</option>)}
            {f.dealing_hand && !hands.includes(f.dealing_hand) && <option value={f.dealing_hand}>{f.dealing_hand}</option>}
            <option value="__add">＋ Add another name…</option></select>
          {addHand !== null && <div style={{ display: "flex", gap: 6, marginTop: 6 }}><input className="form-inp" autoFocus placeholder="Name" value={addHand} onChange={(e) => setAddHand(e.target.value)} /><button className="btn-primary sm" onClick={addHandName}>Add</button><button className="btn-ghost sm" onClick={() => setAddHand(null)}>Cancel</button></div>}</Field>
        <div className="pick-cell"><Field label="Product (brand)">
          <ProductPick ix={ix} value={f.brand_name} pack={f.pack_size} code={stillPicked(picked, f.brand_name, f.pack_size) ? picked.code : null} mine={mine} others={brands} onType={pickProduct} onPick={pickBom} /></Field></div>
        {isDreamax && <Field label="Dreamax order: with MRP?" hint={!f.mrp_option ? <b style={{ color: "#b45309" }}>Please choose</b> : f.mrp_option === "without" && !f.export_country ? <b style={{ color: "#b45309" }}>Without MRP: for which country?</b> : null}>
          <div className="nx-chips" style={{ margin: 0 }}>{[["with", "With MRP"], ["without", "Without MRP"]].map(([v, l]) => <button type="button" key={v} className={f.mrp_option === v ? "on" : ""} style={{ "--c": "#7c3aed" }} onClick={() => setF((x) => ({ ...x, mrp_option: v, export_country: v === "with" ? "" : x.export_country }))}>{l}</button>)}</div>
          {f.mrp_option === "without" && <div className="nx-chips" style={{ margin: "6px 0 0" }}>{["Philippines", "UAE"].map((c) => <button type="button" key={c} className={f.export_country === c ? "on" : ""} style={{ "--c": "#0891b2" }} onClick={() => setF((x) => ({ ...x, export_country: c }))}>{c}</button>)}</div>}</Field>}
        <Field label="Pack size" hint={packSizes.length ? "From this brand's sizes in the Products list." : "No sizes on file for this brand: type it."}>
          {packSizes.length > 0 && !otherPack
            ? <select className="form-inp" value={packSizes.includes(f.pack_size) ? f.pack_size : f.pack_size ? "__other" : ""} onChange={(e) => pickPack(e.target.value)}><option value="">Choose…</option>{packSizes.map((v) => <option key={v}>{v}</option>)}<option value="__other">Other size…</option></select>
            : <input className="form-inp" value={f.pack_size} onChange={(e) => { const v = e.target.value; setF((x) => ({ ...x, pack_size: v })); }} onBlur={() => autoFill(null, f.brand_name, f.pack_size, f.order_qty)} placeholder="e.g. 30 ML" />}
          {packSizes.length > 0 && !packSizes.includes(f.pack_size) && f.pack_size && !otherPack && <input className="form-inp" style={{ marginTop: 6 }} value={f.pack_size} onChange={(e) => setF((x) => ({ ...x, pack_size: e.target.value }))} />}</Field>
        <Field label="Quantity (pcs)" hint="Numbers only. Put any note in Remarks."><input className="form-inp" inputMode="numeric" value={f.order_qty} onChange={setQty} /></Field>
        <Field label="Price per piece (₹, ex GST)" hint={priceHint}><input className="form-inp" inputMode="decimal" value={f.order_price} onChange={(e) => setPrice(e.target.value)} /></Field>
        <Field label="Order value (₹)" hint="Worked out from quantity × price. You can type a different value."><input className="form-inp" inputMode="decimal" value={f.order_value} onChange={set("order_value")} /></Field>
        <Field label="Order type" hint="Tick one, or two (an Export order may also be Drugs or Cosmetics)."><div className="nx-chips" style={{ margin: 0 }}>{ORDER_TYPES.map((t) => <button type="button" key={t} className={types.includes(t) ? "on" : ""} style={{ "--c": "#4f46e5" }} onClick={() => toggleType(t)}>{t}</button>)}</div></Field>
        {T("MRP", "mrp")}
      </div>
      {isNew && <MoreProducts f={f} more={more} setMore={setMore} products={products} partyProducts={partyProducts} ix={ix} mine={mine} others={brands} listed={listed} />}
      {f.party_id && f.product_id && !comm.length && <label className="chk" style={{ display: "block", margin: "8px 0", background: "#f0fdf4", border: "1px solid #bbf7d0", borderRadius: 6, padding: "6px 10px" }}><input type="checkbox" checked={linkIt} onChange={(e) => setLinkIt(e.target.checked)} /> <b>Link this product to this party</b> when I save <small className="small-muted">(adds it to Agreed rates{priceOk ? `, with ₹${price} per piece as the rate` : ", rate left empty"}; next orders of this party find the product by themselves)</small></label>}
      {d.canQuotes && <OrderQuoteBox row={row} f={f} busy={busy} onRequest={() => save({ quote: true })} />}
      </div>
      <div className="ord-step" style={{ display: step === "advance" ? "block" : "none" }}>
      <h4 className="tp-h">Advance payment</h4>
      <div className="form-grid">
        <Field label="Advance"><div className="nx-chips" style={{ margin: 0 }}>{ADVANCE_STATES.map(([v, label, c]) => <button type="button" key={v} className={f.advance_state === v ? "on" : ""} style={{ "--c": c }} onClick={() => setF((x) => ({ ...x, advance_state: x.advance_state === v ? "" : v }))}>{label}</button>)}</div></Field>
        {T("Advance amount (₹)", "advance_amount", { inputMode: "decimal" })}
        <Field label="Remarks on the advance payment"><input className="form-inp" value={f.advance_remarks} onChange={set("advance_remarks")} /></Field>
      </div>
      </div>
      <div className="ord-step" style={{ display: step === "packing" ? "block" : "none" }}>
      <h4 className="tp-h">Packing material</h4>
      <StockHead result={live} />
      {copied && <div className="rg-note grey" style={{ marginBottom: 8 }}>Packing material, approval number and Eq. product were copied from the last order of this product ({copied.party}{copied.date ? `, ${fmtDate(copied.date)}` : ""}). Quantities follow this order's quantity. Change anything that is different.</div>}
      <PackingList orderId={row?.id || null} orderQty={qtyOf(f.order_qty)} mats={mats} setMat={setMat} setMats={setMats} materials={tpoPackingMaterials.rows} result={live} reserves={R?.reserves} reloadReserves={R?.reloadReserves || (() => {})} askedNames={askedNames} onAsk={sendRequest} onSuggest={fillFromFormula} onRemove={takeOff} />
      <div className="form-grid"><Field label="Tube or Non-Tube" hint="Used to plan production. Automatic reads it from the packing items; choose it yourself when that is not right.">
        <select className="form-inp" value={f.pack_group} onChange={set("pack_group")}><option value="">Automatic: {GROUP_LABEL[autoGroup(mats.map((m) => m.item_type), f.pack_size)]}</option><option value="tube">Tube</option><option value="other">Non-Tube</option></select></Field></div>
      <h4 className="tp-h">Packing notes</h4>
      <Field label="Notes on the packing material for this order" hint="For example: use old-old and new-new, new packing material only, tube dispatch 13.12, label to dispatch Tuesday."><textarea className="form-inp" rows={2} value={f.packing_notes} onChange={set("packing_notes")} /></Field>
      <RawNeeded result={live} />
      </div>
      <div className="ord-step" style={{ display: step === "approval" ? "block" : "none" }}>
      <h4 className="tp-h">Approval and product</h4>
      <div className="form-grid">
        <Field label="Approval number" hint={approval ? `${approval.cosmetic_name || ""} · ${approval.category}` : apSuggest ? <span>Earlier order of this product used <b>{apSuggest.number}</b>{apSuggest.date ? ` (${apSuggest.date})` : ""}. <button type="button" className="btn-ghost sm" onClick={() => setF((x) => ({ ...x, retention_approval_number: apSuggest.number }))}>Use {apSuggest.number}</button></span> : bomSuggest.length ? <span>The BOM approval list has: {bomSuggest.map((b) => <button key={b.number} type="button" className="btn-ghost sm" style={{ marginRight: 4 }} title={b.cosmetic} onClick={() => setF((x) => ({ ...x, retention_approval_number: b.number }))}>Use {b.number}</button>)} Please check it before saving.</span> : "Filled in from the product or its last order."}>
          <input className="form-inp" list="tp-approvals" value={f.retention_approval_number} onChange={set("retention_approval_number")} /><datalist id="tp-approvals">{tpoApprovals.rows.filter((a) => a.is_active).map((a) => <option key={a.id} value={a.approval_number}>{a.cosmetic_name}</option>)}</datalist></Field>
        <Field label="Equivalent (Eq.) product" hint="Filled in from this product's last order."><select className="form-inp" value={f.equivalent_product_id} onChange={set("equivalent_product_id")}><option value="">—</option>{tpoEqProducts.rows.filter((e) => e.is_active !== false).map((e) => <option key={e.id} value={e.id}>{e.product_name}</option>)}</select></Field>
      </div>
      </div>
      <div className="ord-step" style={{ display: step === "trademark" ? "block" : "none" }}>
      <h4 className="tp-h">Trademark</h4>
      {tmHit
        ? <div className="rg-note grey" style={{ marginBottom: 8 }}>From the Trademarks app: <b>{tmHit.rec.status}</b>{tmHit.rec.app_no ? ` · application no. ${tmHit.rec.app_no}` : ""}{tmHit.rec.class_no ? ` · class ${tmHit.rec.class_no}` : ""} · {tmHit.rec.client}{tmHit.how === "close" ? <i> (closest match: {tmHit.rec.brand})</i> : null}{tmHit.rec.undertaking_name ? " · responsibility affidavit is on file" : ""}.{tmHit.clientDiffers ? <b style={{ color: "#b45309" }}> The client on record ({tmHit.rec.client}) is spelt differently from this party. Check it is the same one.</b> : null}</div>
        : <div className="rg-note amber" style={{ marginBottom: 8 }}>{!d.canIpr ? "You do not have access to the Trademarks app, so answer by hand." : f.tm_status ? `Last known status: ${f.tm_status}.` : (!f.brand_name.trim() ? "Choose the party and brand above; the trademark status is looked up from them." : d.iprThird.rows.length ? `No mark like “${f.brand_name || "…"}” among the ${d.iprThird.rows.filter((r) => !r.deleted_at).length} client brands in the Trademarks app (Third-party Brands). Answer by hand, or add it there.` : "The Trademarks list has not loaded. Reload the page, then answer by hand if it stays empty.")}</div>}
      <YesNo label="Trademark registered?" value={f.tm_registered} onChange={(v) => setTm("tm_registered", v)} />
      {f.tm_registered === "No" && <YesNo label="Trademark responsibility affidavit received?" value={f.tm_affidavit_received} onChange={(v) => setTm("tm_affidavit_received", v)} />}
      {f.tm_registered === "No" && f.tm_affidavit_received === "No" && <YesNo label="Informed the party to share it?" value={f.tm_party_informed} onChange={(v) => setTm("tm_party_informed", v)} />}
      {f.tm_registered === "No" && f.tm_affidavit_received === "No" && f.tm_party_informed === "No" && A("Reason (why the party was not informed)", "tm_reason")}
      {A("Remarks", "remarks")}
      {!isNew && <SuppliesList orderId={row.id} />}
      </div>
      <div className="ord-step" style={{ display: step === "production" ? "block" : "none" }}>
      <h4 className="tp-h">Production</h4>
      <div className="ord-flow">{PRODUCTION_FLOW.map((s, i) => { const at = PRODUCTION_FLOW.indexOf(f.batch_status); return <span key={s} className={"ord-flow-i" + (s === f.batch_status ? " now" : at > i ? " past" : "")}>{s}</span>; })}</div>
      <div className="form-grid">
        <Field label="Batch status" hint="An empty quantity or price does not stop you; the order keeps showing it as still to do. Production Done moves the order to Awaiting dispatch. Order Closed needs the dispatch details (next step)."><select className="form-inp" value={f.batch_status} onChange={(e) => (e.target.value === "Order Closed" && !isNew && row.batch_status !== "Order Closed" ? setCloseDlg(true) : e.target.value === URGENT ? setF((x) => ({ ...x, urgent: !x.urgent })) : set("batch_status")(e))}>{BATCH_STATUSES.map(([v]) => <option key={v}>{v}</option>)}<option value={URGENT}>{f.urgent ? "✕ Remove the urgent mark" : URGENT}</option></select>{f.urgent && <div style={{ marginTop: 6 }}><span className="tp-urgent">{URGENT}</span></div>}</Field>
      </div>
      </div>
      <div className="ord-step" style={{ display: step === "dispatch" ? "block" : "none" }}>
      <h4 className="tp-h">Dispatch</h4>
      {!isNew && <Consignments order={row} />}
      <div className="form-grid">{T("Expected dispatch date", "expected_dispatch_date", { type: "date" })}<Field label="Remarks on dispatch"><input className="form-inp" value={f.dispatch_remarks} onChange={set("dispatch_remarks")} /></Field></div>
      <div className="small-muted" style={{ margin: "6px 0" }}>When the goods leave: fill these three before the order can be closed.</div>
      <div className="form-grid">{T("Dispatch date (actual)", "dispatch_date", { type: "date" })}{T("Invoice number", "invoice_no")}<Field label="Dispatched quantity (pcs)"><input className="form-inp" inputMode="numeric" value={f.dispatched_qty} onChange={(e) => { const v = e.target.value; if (/[^0-9.,\s]/.test(v)) return; set("dispatched_qty")({ target: { value: v } }); }} /></Field></div>
      <div className="form-grid">{T("Transporter / courier", "transporter")}{T("LR / tracking number", "lr_no")}{T("Tracking link (optional)", "tracking_url", { placeholder: "https://…" })}{T("Delivered on", "delivered_date", { type: "date" })}</div>
      <Field label="Proof of delivery" hint="Photo of the signed receipt, or the courier's delivery PDF (JPG, PNG, WebP or PDF, up to 8 MB).">
        {isNew ? <div className="small-muted">Save the order first, then add the proof.</div> : <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          {f.proof_path && <button type="button" className="btn-ghost sm" onClick={openProof}>📎 Open proof</button>}
          <label className="btn-ghost sm" style={{ cursor: "pointer" }}>{upBusy ? "Uploading…" : f.proof_path ? "Replace file" : "⬆ Upload file"}<input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" capture={undefined} style={{ display: "none" }} disabled={upBusy} onChange={(e) => { pickProof(e.target.files[0]); e.target.value = ""; }} /></label>
          {f.tracking_url && /^https?:\/\//i.test(f.tracking_url) && <a className="btn-ghost sm" href={f.tracking_url} target="_blank" rel="noreferrer">🔎 Track shipment</a>}
        </div>}</Field>
      {/* the full order's own papers: orders without consignments; with consignments the papers are beside each consignment above, and older ones stay readable here */}
      {(!hasParts || f.invoice_path || f.bilty_path) && (() => { const box = <>
      <Field label="Invoice and bilty to share with the party" hint="Invoice: PDF. Bilty / LR copy: PDF or photo. Up to 8 MB each. Both go as attachments when you press “Send dispatch details by email”.">
        {isNew ? <div className="small-muted">Save the order first, then add the files.</div> : <div style={{ display: "flex", gap: 14, alignItems: "center", flexWrap: "wrap" }}>
          {[["invoice", "Invoice (PDF)", "application/pdf", f.invoice_path], ["bilty", "Bilty / LR copy", "application/pdf,image/jpeg,image/png,image/webp", f.bilty_path]].map(([k, t, acc, path]) => <div key={k} style={{ display: "flex", gap: 6, alignItems: "center" }}>
            <b style={{ fontSize: 13 }}>{path ? "✔" : "○"} {t}</b>
            {path && <button type="button" className="btn-ghost sm" onClick={() => openDoc(path)}>📎 Open</button>}
            <label className="btn-ghost sm" style={{ cursor: "pointer" }}>{upBusy ? "Uploading…" : path ? "Replace" : "⬆ Upload"}<input type="file" accept={acc} style={{ display: "none" }} disabled={upBusy} onChange={(e) => { pickDoc(k, e.target.files[0]); e.target.value = ""; }} /></label>
          </div>)}
        </div>}</Field>
      {!isNew && <TpSendToParty row={row} partyEmail={(tpoParties.rows.find((p) => p.id === row.party_id) || {}).email || ""} partyPhone={(tpoParties.rows.find((p) => p.id === row.party_id) || {}).phone || ""} />}
      </>; return hasParts ? <details style={{ margin: "8px 0" }}><summary className="small-muted" style={{ cursor: "pointer" }}>Papers saved on the full order (sent the earlier way). For a consignment use its own buttons above.</summary>{box}</details> : box; })()}
      </div>
      <div className="ord-step" style={{ display: step === "delivery" ? "block" : "none" }}>
      <h4 className="tp-h">Contact and delivery</h4>
      <div className="small-muted" style={{ marginBottom: 6 }}>Filled in from the party. Change it for this order if needed.</div>
      <div className="form-grid">{T("Email", "email_address")}{T("Contact no.", "contact_no")}{T("Delivery type", "delivery_type")}{T("Dispatch through", "dispatch_through")}</div>
      {A("Billing address", "billing_address")}{A("Delivery address", "delivery_address")}{T("Customer care info", "customer_care_info")}
      </div>
      {!isNew && <><h4 className="tp-h">Stages and due dates</h4><TpStages orderId={row.id} expectedDispatch={f.expected_dispatch_date} hands={hands} /></>}
      {!isNew && <><h4 className="tp-h">History of changes</h4><TpOrderLog orderId={row.id} lookup={Object.fromEntries(tpoEqProducts.rows.map((e) => [e.id, e.product_name]))} /></>}
      {stepNav}
      {dialog}
    </Modal>
  );
}

const COLS = { date: "order_date", orderdate: "order_date", advancereceiveddate: "advance_received_date", advancedate: "advance_received_date", dispatchdate: "expected_dispatch_date", expecteddispatchdate: "expected_dispatch_date",
  company: "company_name", companyname: "company_name", party: "company_name", brand: "brand_name", brandname: "brand_name", product: "brand_name", packsize: "pack_size", qty: "order_qty", quantity: "order_qty", orderqty: "order_qty",
  type: "order_type", ordertype: "order_type", category: "classification", classification: "classification", approvalno: "retention_approval_number", approvalnumber: "retention_approval_number", approval: "retention_approval_number",
  price: "order_price", orderprice: "order_price", value: "order_value", ordervalue: "order_value", mrp: "mrp", remarks: "remarks", dealinghand: "dealing_hand", gstno: "gst_no", batchstatus: "batch_status", orderstatus: "order_status" };
function ImportCsv({ onClose }) {
  const { tpoOrders, tpoParties, tpoProducts } = useData();
  const [rows, setRows] = useState(null); const [busy, setBusy] = useState(false); const [skipped, setSkipped] = useState([]);
  const load = async (file) => {
    const all = parseCsv((await file.text()).replace(/^\uFEFF/, "")); if (all.length < 2) { toast("The file has no rows.", "err"); return; }
    const head = all[0].map((h) => COLS[String(h).toLowerCase().replace(/[^a-z]/g, "")] || null);
    if (!head.includes("company_name") || !head.includes("brand_name")) { toast("The file needs a Company (party) column and a Brand column.", "err"); return; }
    const out = [], skip = [];
    all.slice(1).forEach((r, i) => {
      const o = {}; head.forEach((k, j) => { if (k && String(r[j] ?? "").trim()) o[k] = String(r[j]).trim(); });
      if (!o.company_name || !o.brand_name) { skip.push(`Row ${i + 2}: company or brand missing`); return; }
      const party = tpoParties.rows.find((x) => normName(x.name) === normName(o.company_name));
      const prods = tpoProducts.rows.filter((x) => normName(x.brand_name) === normName(o.brand_name));
      const prod = prods.find((x) => (x.party_legacy_ids || []).includes(party?.legacy_id)) || (prods.length === 1 ? prods[0] : null);
      const od = asDate(o.order_date), adv = asDate(o.advance_received_date);
      const sq = splitQty(o.order_qty); o.order_qty = sq.qty || undefined; if (sq.note) o.remarks = [o.remarks, sq.note].filter(Boolean).join(" · ");
      const body = { ...o, order_date: od, advance_received_date: adv, expected_dispatch_date: asDate(o.expected_dispatch_date), actual_order_date: actualOrderDate(od, adv), order_value: nm(o.order_value) ?? 0, qty: qtyOf(o.order_qty) || null,
        order_status: ORDER_STATUSES.includes(o.order_status) ? o.order_status : "New", batch_status: BATCH_STATUSES.some(([v]) => v === o.batch_status) ? o.batch_status : "No Status", urgent: o.batch_status === URGENT, party_id: party?.id || null, product_id: prod?.id || null };
      if (repeatedOrder(tpoOrders.rows, body)) { skip.push(`Row ${i + 2}: ${o.company_name} · ${o.brand_name} already exists`); return; }
      out.push(body);
    });
    setRows(out); setSkipped(skip);
  };
  const save = async () => {
    setBusy(true); let n = 0;
    for (let i = 0; i < rows.length; i += 100) { const r = await supabase.from("tpo_orders").insert(rows.slice(i, i + 100)); if (r.error) { setBusy(false); toast(`${n} saved, then: ${r.error.message}`, "err"); tpoOrders.reload(); return; } n += Math.min(100, rows.length - i); }
    setBusy(false); toast(`${n} orders imported`); tpoOrders.reload(); onClose();
  };
  return (
    <Modal wide title="Import orders from a CSV file" onClose={onClose} actions={<><button className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" onClick={save} disabled={busy || !rows?.length}>{busy ? "Saving…" : rows?.length ? `Import ${rows.length} orders` : "Import"}</button></>}>
      <div className="small-muted" style={{ marginBottom: 8 }}>Save the sheet as CSV. The first row must hold the column names. Needed: <b>Company</b> and <b>Brand</b>. Understood: Order date, Advance date, Dispatch date, Pack size, Qty, Type, Category, Approval no., Price, Value, MRP, Remarks, Batch status, Order status. Orders that already exist are skipped.</div>
      <input type="file" accept=".csv,text/csv" onChange={(e) => e.target.files[0] && load(e.target.files[0])} />
      {rows && <div className="rg-note green" style={{ marginTop: 10 }}>{rows.length} orders ready to import ({rows.filter((r) => r.party_id).length} matched to a party, {rows.filter((r) => r.product_id).length} to a product).</div>}
      {skipped.length > 0 && <div className="rg-note amber" style={{ marginTop: 8, maxHeight: 140, overflow: "auto" }}><b>{skipped.length} skipped</b><br />{skipped.slice(0, 20).join("\n").split("\n").map((x, i) => <div key={i}>{x}</div>)}</div>}
    </Modal>
  );
}
