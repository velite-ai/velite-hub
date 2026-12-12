import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "../supabase";
import { useData, useTable, run, toast } from "../lib/data";
import { Empty, SearchBox } from "../components/ui";
import { isPlanning } from "../lib/tpOrders";
import TpPackLinks from "./TpPackLinks";
import { useFormulas } from "../lib/formulas";
import { findFormulas, keyOf, suggest, confident, computeNeed, groupOrders, approvalHint, disagrees } from "../lib/bomNeed";

// Raw material needed for the pending third-party orders: BOM formulas (read-only copy) x ordered pieces. No wastage.
const kg = (n) => Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 });
const inr = (n) => `₹${Math.round(Number(n || 0)).toLocaleString("en-IN")}`;
const Badge = ({ ok }) => <span className="nx-chip" style={ok ? { color: "#15803d", background: "#dcfce7", borderColor: "#86efac" } : { color: "#b45309", background: "#fef3c7", borderColor: "#fcd34d" }}>{ok ? "Validated" : "Not validated"}</span>;

function download(name, rows) {
  const esc = (v) => { let s = String(v ?? ""); if (/^[=+\-@]/.test(s)) s = "'" + s; return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const blob = new Blob(["﻿" + rows.map((r) => r.map(esc).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

export default function TpBom({ readOnly = false, focus = null, openOrder = null }) {
  const { tpoOrders } = useData();
  const formulas = useFormulas();
  const rms = useTable(readOnly ? "bom_raw_materials_lite" : "bom_raw_materials", { order: "name", ascending: true });
  const pms = useTable(readOnly ? "bom_packing_items_lite" : "bom_packing_items", { order: "name", ascending: true });
  const aps = useTable("bom_approvals", { order: "approval_no", ascending: true });
  const maps = useTable("tpo_product_formula", { order: "brand_name", ascending: true });
  const log = useTable("bom_sync_log", { order: "synced_at", ascending: false });
  const [tab, setTab] = useState(focus?.tab || "need"); const [off, setOff] = useState([]); const [matchQ, setMatchQ] = useState(focus?.q || "");
  useEffect(() => { if (focus && !readOnly) { setTab(focus.tab || "need"); setMatchQ(focus.q || ""); } }, [focus]); // eslint-disable-line react-hooks/exhaustive-deps
  const open = useMemo(() => tpoOrders.rows.filter(isPlanning), [tpoOrders.rows]);
  const statuses = useMemo(() => [...new Set(open.map((o) => o.batch_status || "No Status"))].sort(), [open]);
  const used = useMemo(() => open.filter((o) => !off.includes(o.batch_status || "No Status")), [open, off]);
  const groups = useMemo(() => groupOrders(used), [used]);
  const map = useMemo(() => Object.fromEntries(maps.rows.filter((m) => m.formula_code).map((m) => [m.product_key, m.formula_code])), [maps.rows]);
  const need = useMemo(() => computeNeed(groups, map, formulas.rows, rms.rows, pms.rows), [groups, map, formulas.rows, rms.rows, pms.rows]);
  const loading = formulas.loading || maps.loading;
  const empty = !loading && formulas.rows.length === 0;
  const unmatched = groups.filter((g) => !map[g.key]).length;
  // copy the BOM data by itself when this page is opened and the copy is more than an hour old
  const auto = useRef(false);
  useEffect(() => {
    if (readOnly || auto.current || log.loading) return; auto.current = true;
    const last = log.rows[0]?.synced_at;
    if (last && Date.now() - new Date(last).getTime() < 60 * 60 * 1000) return;
    supabase.functions.invoke("bom-sync", { method: "POST", body: {} }).then(({ data, error }) => {
      if (!error && data?.ok) { formulas.reload(); rms.reload(); pms.reload(); aps.reload(); log.reload(); }
    }).catch(() => {});
  }, [log.loading]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div>
      <div className="nx-tabs">
        {(readOnly ? [["need", "🧪 Raw material needed"]] : [["need", "🧪 Raw material needed"], ["match", `🔗 Match products${unmatched ? ` (${unmatched} to do)` : ""}`], ["packlinks", "📦 Match packing items"], ["data", "⬆️ BOM data"]]).map(([k, l]) => <button key={k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{l}</button>)}
      </div>
      {loading ? <div className="loading">Loading…</div>
        : empty && tab !== "data" ? <div className="nx-soon"><b>The BOM data has not been loaded yet</b>{readOnly ? <p>Ask the owner to load it.</p> : <><p>Open the “BOM data” tab and load the export file from the BOM app.</p><button className="nx-new" onClick={() => setTab("data")}>Go to BOM data</button></>}</div>
        : tab === "data" ? <Data formulas={formulas} rms={rms} pms={pms} aps={aps} log={log} />
        : tab === "packlinks" ? <TpPackLinks pms={pms} neededIds={new Set(need.pm.map((x) => x.id))} />
        : tab === "match" ? <Match key={matchQ} initialQ={matchQ} groups={groups} map={map} maps={maps} formulas={formulas.rows} aps={aps.rows} />
        : !formulas.can ? <div className="nx-soon"><b>🔒 Formulas and calculations are private</b><p>Only the people the owner has allowed can see the Raw material needed report. Ask the owner if you need it.</p></div>
        : <Need need={need} groups={groups} statuses={statuses} off={off} setOff={setOff} unmatched={unmatched} goMatch={readOnly ? null : (q) => { setMatchQ(typeof q === "string" ? q : ""); setTab("match"); }} nOrders={used.length} readOnly={readOnly} openOrder={openOrder} />}
    </div>
  );
}

function Need({ need, groups, statuses, off, setOff, unmatched, goMatch, nOrders, readOnly, openOrder }) {
  const [openRow, setOpenRow] = useState(null);
  const noFormula = need.skipped.filter((x) => /formula/i.test(x.reason)).length, noQty = need.skipped.filter((x) => /quantity/i.test(x.reason)).length;
  const toggle = (s) => setOff(off.includes(s) ? off.filter((x) => x !== s) : [...off, s]);
  const strip = (r) => (readOnly ? r.filter((_, i) => ![5, 6, 7].includes(i)) : r); // view-only people get no rates or costs
  const exportCsv = () => download("raw-material-needed.csv", [
    ...[["Type", "Item", "Needed (prorated)", "Unit", "If full batches are made", "Rate", "Cost (prorated)", "Cost (full batches)", "From validated formulas only?"]].map(strip),
    ...need.rm.map((x) => strip(["Raw material", x.name, x.prorated, "kg", x.full, x.rate, x.cost, x.fullCost, x.unvalidated ? "No" : "Yes"])),
    ...need.pm.map((x) => strip(["Packing", x.name, x.prorated, x.unit || "pcs", x.full, x.rate, x.cost, x.fullCost, x.unvalidated ? "No" : "Yes"]))]);
  const Tbl = ({ title, rows, unit, kind, cost, fullCost }) => (
    <div className="nx-panel"><h3>{title} <small>{rows.length} items{readOnly ? "" : ` · ${inr(cost)} (full batches ${inr(fullCost)})`}</small></h3>
      {rows.length === 0 ? <Empty>Nothing yet.</Empty> : <div className="table-wrap"><table className="tbl nx-tbl"><thead><tr><th>Item</th><th style={{ textAlign: "right" }}>Needed</th><th style={{ textAlign: "right" }}>If full batches</th>{!readOnly && <><th style={{ textAlign: "right" }}>Rate</th><th style={{ textAlign: "right" }}>Cost</th></>}</tr></thead>
        <tbody>{rows.map((x) => { const k = kind + x.id; return (<Fragment key={k}>
          <tr className="clickable" onClick={() => setOpenRow(openRow === k ? null : k)}><td><b>{x.name}</b></td><td style={{ textAlign: "right" }}><b>{kg(x.prorated)}</b> {x.unit || unit}</td><td style={{ textAlign: "right", color: "#64748b" }}>{kg(x.full)} {x.unit || unit}</td>{!readOnly && <><td style={{ textAlign: "right" }}>{x.rate ? inr(x.rate) : "—"}</td><td style={{ textAlign: "right" }}>{inr(x.cost)}</td></>}</tr>
          {openRow === k && <tr><td colSpan={readOnly ? 3 : 5} style={{ background: "#f8fafc" }}><div className="small-muted" style={{ marginBottom: 4 }}>Needed for:</div>{x.used.map((u, i) => <div key={i} style={{ display: "flex", gap: 12, justifyContent: "space-between", maxWidth: 640 }}><span>{u.product}</span><span>{kg(u.qty)} <small style={{ color: "#64748b" }}>· full batch {kg(u.full)}</small></span></div>)}</td></tr>}</Fragment>); })}</tbody></table></div>}
    </div>);
  return (<>
    <div className="nx-bar">
      <b style={{ fontSize: 13 }}>Pending orders with batch status:</b>
      {statuses.map((s) => <button key={s} className={`btn-ghost sm`} style={off.includes(s) ? { opacity: 0.45, textDecoration: "line-through" } : { fontWeight: 700, borderColor: "#4f46e5", color: "#4338ca" }} onClick={() => toggle(s)}>{s}</button>)}
      <span style={{ flex: 1 }} /><button className="btn-primary sm" onClick={exportCsv} disabled={!need.rm.length}>⬇ Download for Excel</button>
    </div>
    <div className="nx-stats">
      <div className="nx-stat" style={{ borderTop: "4px solid #4f46e5" }}><div><small>Open orders</small><b>{nOrders}</b><small>for {groups.length} different products</small><em>Orders not yet closed, with the batch statuses ticked above</em></div><span style={{ background: "#e0e7ff" }}>📋</span></div>
      <div className="nx-stat" style={{ borderTop: "4px solid #16a34a" }}><div><small>Products worked out</small><b>{need.products.length} <i>of {groups.length}</i></b><small>{need.products.length - need.unvalidated} formula validated · {need.unvalidated} not yet validated</small><em>Formula chosen and quantity known. These make up the totals below.</em></div><span style={{ background: "#dcfce7" }}>🧪</span></div>
      <div className="nx-stat" style={{ borderTop: need.skipped.length ? "4px solid #dc2626" : "4px solid #16a34a" }}><div><small>Products left out</small><b>{need.skipped.length}</b>{need.skipped.length ? <small>{noFormula} without a formula · {noQty} without a quantity</small> : <small>None. Every product is counted.</small>}<em>{need.skipped.length ? "Listed at the bottom with the reason. Fix it and they join the totals." : "Nothing is missing from the totals."}</em></div><span style={{ background: "#fee2e2" }}>⚠️</span></div>
      {!readOnly && <div className="nx-stat" style={{ borderTop: "4px solid #9333ea" }}><div><small>Material cost</small><b style={{ fontSize: 24 }}>{inr(need.rmCost + need.pmCost)}</b><small>raw {inr(need.rmCost)} · packing {inr(need.pmCost)}</small><em>Amount needed for the ordered pieces, at the BOM’s current rates</em></div><span style={{ background: "#f3e8ff" }}>₹</span></div>}
    </div>
    <div className="small-muted" style={{ marginBottom: 10 }}>“Needed” is the exact amount for the ordered pieces (formula × pieces ÷ batch pieces). “If full batches” is what is used when whole batches are made. No wastage is added. Click a row to see which products need it.{readOnly ? "" : " Costs use the BOM’s current rates."}</div>
    {unmatched > 0 && <div className="nx-panel" style={{ borderLeft: "4px solid #dc2626" }}><b>{unmatched} {unmatched === 1 ? "product has" : "products have"} no formula chosen yet.</b> They are not in the totals. {goMatch && <button className="btn-primary sm" onClick={goMatch}>Match them now</button>}</div>}
    <Tbl title="🧪 Raw materials" rows={need.rm} unit="kg" kind="r" cost={need.rmCost} fullCost={need.rmFullCost} />
    <Tbl title="📦 Packing materials" rows={need.pm} unit="pcs" kind="p" cost={need.pmCost} fullCost={need.pmFullCost} />
    <div className="nx-panel"><h3>Product by product <small>{need.products.length}</small></h3>
      <div className="table-wrap"><table className="tbl nx-tbl"><thead><tr><th>Product</th><th style={{ textAlign: "right" }}>Ordered</th><th>Formula</th><th style={{ textAlign: "right" }}>Batch</th><th style={{ textAlign: "right" }}>Batches</th><th>Status</th></tr></thead>
        <tbody>{need.products.map((p) => <tr key={p.key}><td><b>{p.label}</b>{p.noQty > 0 && <small style={{ color: "#b45309" }}> · {p.noQty} order(s) without quantity</small>}</td><td style={{ textAlign: "right" }}>{p.qty.toLocaleString("en-IN")}</td><td>{p.formulaName} <small style={{ color: "#64748b" }}>({p.code})</small></td><td style={{ textAlign: "right" }}>{p.batchPcs.toLocaleString("en-IN")} pcs</td><td style={{ textAlign: "right" }}>{kg(p.share)} <small style={{ color: "#64748b" }}>({p.batches} full)</small></td><td><Badge ok={p.validated} /></td></tr>)}</tbody></table></div></div>
    {need.skipped.length > 0 && <div className="nx-panel"><h3>Not in the totals <small>{need.skipped.length}</small></h3>
      {need.skipped.map((s) => <div key={s.key} className="nx-li" style={{ cursor: "default" }}><span><b>{s.label}</b><small>{s.qty ? `${s.qty.toLocaleString("en-IN")} pcs` : "no quantity"}</small></span><span style={{ color: "#dc2626" }}>{s.reason}{!readOnly && (/formula/i.test(s.reason) && goMatch ? <button className="btn-primary sm" style={{ marginLeft: 8 }} onClick={() => goMatch(s.label)}>Choose formula →</button> : /quantity/i.test(s.reason) && openOrder && s.orders?.[0] ? <button className="btn-primary sm" style={{ marginLeft: 8 }} onClick={() => openOrder(s.orders[0])}>Add quantity →</button> : null)}</span></div>)}</div>}
  </>);
}

function Match({ groups, map, maps, formulas, aps, initialQ = "" }) {
  const [q, setQ] = useState(initialQ); const [mode, setMode] = useState("todo"); const [busy, setBusy] = useState(false);
  const rows = useMemo(() => groups.map((g) => ({ ...g, sug: suggest(g.brand, g.pack, formulas), hint: approvalHint(g, aps, formulas) })), [groups, formulas, aps]);
  // confirmed = a person marked the chosen formula as correct; it counts only while it is still the chosen formula
  const confirmed = useMemo(() => new Set(maps.rows.filter((m) => m.formula_code && m.confirmed_formula === m.formula_code).map((m) => m.product_key)), [maps.rows]);
  const bad = useMemo(() => rows.filter((r) => map[r.key] && !confirmed.has(r.key) && disagrees(r.hint, map[r.key], formulas)), [rows, map, formulas, confirmed]);
  const todo = rows.filter((r) => !map[r.key]).length;
  const list = rows.filter((r) => (mode === "all" || (mode === "todo" ? !map[r.key] : bad.includes(r))) && (!q.trim() || r.label.toLowerCase().includes(q.trim().toLowerCase())));
  const save = async (g, code) => {
    const body = { product_key: g.key, brand_name: g.brand, pack_size: g.pack, formula_code: code || null };
    const r = await supabase.from("tpo_product_formula").upsert(body, { onConflict: "product_key" });
    if (r.error) toast(r.error.message, "err"); else maps.reload();
  };
  const confirmCorrect = async (g, on) => {
    const r = await supabase.from("tpo_product_formula").update({ confirmed_formula: on ? map[g.key] : null }).eq("product_key", g.key);
    if (r.error) toast(r.error.message, "err"); else { toast(on ? "Marked as correct" : "Mark removed"); maps.reload(); }
  };
  // clear = the approval's formula in the right pack size, or one name+size match that is clearly ahead
  const pick = (r) => (r.hint?.code && r.hint.sizeOk ? r.hint.code : confident(r.sug) ? r.sug[0].code : null);
  const sure = rows.filter((r) => !map[r.key] && pick(r));
  const confirmAll = async () => {
    setBusy(true);
    const r = await supabase.from("tpo_product_formula").upsert(sure.map((g) => ({ product_key: g.key, brand_name: g.brand, pack_size: g.pack, formula_code: pick(g) })), { onConflict: "product_key" });
    setBusy(false); if (r.error) toast(r.error.message, "err"); else { toast(`${sure.length} products matched`); maps.reload(); }
  };
  const linked = aps.filter((a) => a.formula_code).length;
  return (<>
    <div className="nx-bar">
      <div className="rg-search" style={{ flex: 1, minWidth: 220 }}><SearchBox value={q} onChange={setQ} placeholder="🔎 Search products" /></div>
      {[["todo", `Still to match (${todo})`], ["check", `Needs a check (${bad.length})`], ["all", "All"]].map(([k, l]) => <button key={k} className="btn-ghost sm" style={mode === k ? { fontWeight: 700, borderColor: "#4f46e5", color: "#4338ca" } : undefined} onClick={() => setMode(k)}>{l}</button>)}
      <button className="btn-primary sm" disabled={!sure.length || busy} onClick={confirmAll}>✔ Confirm {sure.length} clear matches</button>
    </div>
    <div className="small-muted" style={{ marginBottom: 8 }}>Choose the BOM formula for each product once; it is remembered. “Clear matches” are products whose approval number points to a formula in the right pack size, or whose name and pack size agree with exactly one formula — check them, then confirm. “Needs a check” lists products whose chosen formula disagrees with their approval number. {aps.length ? `${linked} of ${aps.length} BOM approvals have a formula linked.` : "The BOM approvals have not been loaded yet — load a new export on the BOM data tab."}</div>
    {list.length === 0 ? <Empty>{mode === "todo" ? "Every product has a formula chosen. 🎉" : mode === "check" ? "No chosen formula disagrees with its approval number." : "Nothing matches."}</Empty> : (
      <div className="table-wrap"><table className="tbl nx-tbl"><thead><tr><th>Order product</th><th style={{ textAlign: "right" }}>Pending pcs</th><th>BOM formula</th></tr></thead>
        <tbody>{list.map((r) => { const cur = map[r.key] || ""; const known = formulas.find((f) => f.code === cur); const ok = confirmed.has(r.key); const wrong = cur && !ok && disagrees(r.hint, cur, formulas); return (
          <tr key={r.key} style={wrong ? { background: "#fef2f2" } : undefined}><td><b>{r.brand}</b><small style={{ color: "#64748b" }}> · {r.pack || "no size"}</small>
            {r.hint && <div style={{ fontSize: 12, color: "#475569", marginTop: 2 }}>Approval <b>{r.hint.approvalNo}</b>{r.hint.names ? <> · covers {r.hint.names.slice(0, 110)}{r.hint.names.length > 110 ? "…" : ""}</> : null}{!r.hint.code && <em style={{ color: "#94a3b8" }}> · no formula linked in the BOM</em>}</div>}</td>
            <td style={{ textAlign: "right" }}>{r.qty.toLocaleString("en-IN")}</td>
            <td><FormulaPick formulas={formulas} cur={cur} known={known} hint={r.hint} sug={r.sug} onPick={(code) => save(r, code)} />
              {known && <> <Badge ok={!!known.validated_at} /></>}
              {wrong && <div style={{ marginTop: 4 }}><button className="btn-ghost sm" style={{ color: "#15803d", borderColor: "#86efac" }} title="The approval points to a different formula, but the chosen one is right" onClick={() => confirmCorrect(r, true)}>✔ Confirmed correct</button></div>}
              {ok && <div style={{ marginTop: 4 }}><span className="nx-chip" style={{ color: "#15803d", background: "#dcfce7", borderColor: "#86efac" }}>✔ Confirmed correct</span> <button className="btn-ghost sm" onClick={() => confirmCorrect(r, false)}>Undo</button></div>}</td>
</tr>); })}</tbody></table></div>)}
  </>);
}

// Search box for a formula. Nothing is saved until a formula is clicked (a plain drop-down saved the first name starting with the typed letters)
function FormulaPick({ formulas, cur, known, hint, sug, onPick }) {
  const [open, setOpen] = useState(false), [q, setQ] = useState("");
  const found = q.trim() ? findFormulas(q, formulas) : [];
  const sugg = [hint?.code && { code: hint.code, name: hint.name, tag: "from approval" }, ...sug.filter((x) => x.code !== hint?.code).map((x) => ({ code: x.code, name: x.name, tag: `${Math.round(x.score * 100)}%` }))].filter(Boolean);
  const list = q.trim() ? found.map((f) => ({ code: f.code, name: f.name })) : sugg;
  const choose = (code) => { setOpen(false); setQ(""); onPick(code); };
  if (!open) return (<><button className="form-inp" style={{ minWidth: 300, textAlign: "left", cursor: "pointer" }} onClick={() => setOpen(true)}>{known ? `${known.name} (${known.code})` : cur ? `${cur} (not in BOM copy)` : "— not chosen — click to choose"}</button></>);
  return (<div style={{ minWidth: 300 }}>
    <input className="form-inp" autoFocus placeholder="Type part of the name, e.g. uv prime" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Escape" && setOpen(false)} style={{ width: "100%" }} />
    <div style={{ maxHeight: 220, overflow: "auto", border: "1px solid #e2e8f0", borderRadius: 6, marginTop: 4, background: "#fff" }}>
      {!q.trim() && <div className="small-muted" style={{ padding: "4px 8px" }}>{sugg.length ? "Suggested — click one, or type to search" : "Type to search all formulas"}</div>}
      {list.map((f) => <div key={f.code} onClick={() => choose(f.code)} style={{ padding: "5px 8px", cursor: "pointer", fontSize: 13 }} onMouseEnter={(e) => (e.currentTarget.style.background = "#eef2ff")} onMouseLeave={(e) => (e.currentTarget.style.background = "")}>{f.name} <small style={{ color: "#64748b" }}>({f.code}){f.tag ? ` · ${f.tag}` : ""}</small></div>)}
      {q.trim() && !list.length && <div className="small-muted" style={{ padding: "4px 8px" }}>No formula has all these words</div>}
      {cur && <div onClick={() => choose("")} style={{ padding: "5px 8px", cursor: "pointer", fontSize: 13, color: "#b91c1c", borderTop: "1px solid #e2e8f0" }}>Clear the choice</div>}
    </div>
    <button className="btn-ghost sm" style={{ marginTop: 4 }} onClick={() => { setOpen(false); setQ(""); }}>Cancel</button>
  </div>);
}

function Data({ formulas, rms, pms, aps, log }) {
  const { me } = useData();
  const [busy, setBusy] = useState(false); const [msg, setMsg] = useState("");
  const last = log.rows[0];
  const load = async (file) => {
    if (!file) return; setBusy(true); setMsg("Reading the file…");
    try {
      const d = JSON.parse(await file.text());
      if (!Array.isArray(d.formulas) || !Array.isArray(d.raw_materials)) throw new Error("This is not a BOM export file (no formulas found). Download it again from the BOM app.");
      const num = (v) => (v == null || v === "" ? null : Number(v));
      const F = d.formulas.map((f) => ({ code: f.code, name: f.name, brand: f.brand || null, fill_ml: num(f.fill_ml), fill_unit: f.fill_unit || null, batch_kg: num(f.batch_kg) ?? 100, batch_pcs: num(f.batch_pcs), ingredients: f.ingredients || [], packing: f.packing || [], wastage_pct: num(f.wastage_pct), version: f.version ?? null, validated_at: f.validated_at || null, validated_by: f.validated_by || null, validated_version: f.validated_version ?? null, bom_updated_at: f.updated_at || null, synced_at: new Date().toISOString() }));
      const R = d.raw_materials.map((x) => ({ id: x.id, name: x.name, inci: x.inci || null, fn: x.fn || null, phase: x.phase || null, current_rate: num(x.current_rate), moq: num(x.moq), synced_at: new Date().toISOString() }));
      const P = (d.packing_materials || []).map((x) => ({ id: x.id, name: x.name, category: x.category || null, unit: x.unit || null, current_rate: num(x.current_rate), moq: num(x.moq), synced_at: new Date().toISOString() }));
      const A = (d.approvals || []).map((x) => ({ approval_no: x.approval_no, entity: x.entity || null, cosmetic_name: x.cosmetic_name || null, product_name: x.product_name || null, category: x.category || null, formula_code: x.formula_code || null, synced_at: new Date().toISOString() }));
      for (const [table, rows, key] of [["bom_raw_materials", R, "id"], ["bom_packing_items", P, "id"], ["bom_formulas", F, "code"], ["bom_approvals", A, "approval_no"]]) {
        for (let i = 0; i < rows.length; i += 100) {
          setMsg(`Saving ${table.replace("bom_", "").replace("_", " ")} ${Math.min(i + 100, rows.length)} of ${rows.length}…`);
          const r = await supabase.from(table).upsert(rows.slice(i, i + 100), { onConflict: key }); if (r.error) throw new Error(r.error.message);
        }
      }
      await supabase.from("bom_sync_log").insert({ by_name: me?.full_name || null, exported_at: d.exported_at || null, formulas: F.length, raw_materials: R.length, packing_items: P.length, approvals: A.length });
      setMsg(`Done: ${F.length} formulas, ${R.length} raw materials, ${P.length} packing items${A.length ? `, ${A.length} approvals (${A.filter((x) => x.formula_code).length} linked to a formula)` : " — no approvals in this file, download a new export"}.`); toast("BOM data loaded");
      formulas.reload(); rms.reload(); pms.reload(); aps.reload(); log.reload();
    } catch (e) { setMsg(""); toast(e.message || "Could not read the file", "err"); }
    setBusy(false);
  };
  const refresh = async () => {
    setBusy(true); setMsg("Asking the BOM app for the latest data…");
    const { data, error } = await supabase.functions.invoke("bom-sync", { method: "POST", body: {} });
    let err = data?.error || error?.message;
    if (error?.context?.json) { try { err = (await error.context.json())?.error || err; } catch { /* keep message */ } }
    if (err) { setMsg(""); toast(err, "err"); }
    else { setMsg(`Done: ${data.formulas} formulas, ${data.raw_materials} raw materials, ${data.packing_items} packing items, ${data.approvals} approvals (${data.linked} linked to a formula).`); toast("BOM data refreshed");
      formulas.reload(); rms.reload(); pms.reload(); aps.reload(); log.reload(); }
    setBusy(false);
  };
  const validated = formulas.rows.filter((f) => f.validated_at).length;
  return (
    <div className="nx-panel">
      <h3>BOM data <small>a read-only copy of the BOM app (bom.velite.in)</small></h3>
      <div className="nx-facts">
        <div><small>Formulas</small><b>{formulas.rows.length}</b></div><div><small>Validated</small><b>{validated}</b></div>
        <div><small>Raw materials</small><b>{rms.rows.length}</b></div><div><small>Packing items</small><b>{pms.rows.length}</b></div><div><small>Approvals</small><b>{aps.rows.length}</b><small>{aps.rows.filter((a) => a.formula_code).length} linked to a formula</small></div>
        <div><small>Last loaded</small><b>{last ? new Date(last.synced_at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "never"}</b>{last?.by_name && <small>by {last.by_name}</small>}</div>
      </div>
      <p>Hub copies the BOM data by itself when this page is opened (at most once an hour). To get a new formula or rate at once, press the button. Nothing in the BOM app is changed.</p>
      <button className="btn-primary" disabled={busy} onClick={refresh} style={{ marginRight: 10 }}>🔄 Refresh from the BOM app now</button>
      <span className="small-muted">If that does not work, you can still load an export file: </span>
      <label className="btn-primary" style={{ display: "inline-block", cursor: busy ? "wait" : "pointer", opacity: busy ? 0.6 : 1 }}>⬆ Choose a BOM export file
        <input type="file" accept=".json,application/json" style={{ display: "none" }} disabled={busy} onChange={(e) => { load(e.target.files?.[0]); e.target.value = ""; }} /></label>
      {msg && <div style={{ marginTop: 10 }}>{msg}</div>}
    </div>
  );
}
