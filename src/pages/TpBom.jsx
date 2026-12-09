import { Fragment, useMemo, useState } from "react";
import { supabase } from "../supabase";
import { useData, useTable, run, toast } from "../lib/data";
import { Empty, SearchBox } from "../components/ui";
import { isOpen } from "../lib/tpOrders";
import { keyOf, suggest, confident, computeNeed, groupOrders } from "../lib/bomNeed";

// Raw material needed for the pending third-party orders: BOM formulas (read-only copy) x ordered pieces. No wastage.
const kg = (n) => Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 });
const inr = (n) => `₹${Math.round(Number(n || 0)).toLocaleString("en-IN")}`;
const Badge = ({ ok }) => <span className="nx-chip" style={ok ? { color: "#15803d", background: "#dcfce7", borderColor: "#86efac" } : { color: "#b45309", background: "#fef3c7", borderColor: "#fcd34d" }}>{ok ? "Validated" : "Not validated"}</span>;

function download(name, rows) {
  const esc = (v) => { let s = String(v ?? ""); if (/^[=+\-@]/.test(s)) s = "'" + s; return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const blob = new Blob(["﻿" + rows.map((r) => r.map(esc).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

export default function TpBom() {
  const { tpoOrders } = useData();
  const formulas = useTable("bom_formulas", { order: "code", ascending: true });
  const rms = useTable("bom_raw_materials", { order: "name", ascending: true });
  const pms = useTable("bom_packing_items", { order: "name", ascending: true });
  const maps = useTable("tpo_product_formula", { order: "brand_name", ascending: true });
  const log = useTable("bom_sync_log", { order: "synced_at", ascending: false });
  const [tab, setTab] = useState("need"); const [off, setOff] = useState([]);
  const open = useMemo(() => tpoOrders.rows.filter(isOpen), [tpoOrders.rows]);
  const statuses = useMemo(() => [...new Set(open.map((o) => o.batch_status || "No Status"))].sort(), [open]);
  const used = useMemo(() => open.filter((o) => !off.includes(o.batch_status || "No Status")), [open, off]);
  const groups = useMemo(() => groupOrders(used), [used]);
  const map = useMemo(() => Object.fromEntries(maps.rows.filter((m) => m.formula_code).map((m) => [m.product_key, m.formula_code])), [maps.rows]);
  const need = useMemo(() => computeNeed(groups, map, formulas.rows, rms.rows, pms.rows), [groups, map, formulas.rows, rms.rows, pms.rows]);
  const loading = formulas.loading || maps.loading;
  const empty = !loading && formulas.rows.length === 0;
  const unmatched = groups.filter((g) => !map[g.key]).length;

  return (
    <div>
      <div className="nx-tabs">
        {[["need", "🧪 Raw material needed"], ["match", `🔗 Match products${unmatched ? ` (${unmatched} to do)` : ""}`], ["data", "⬆️ BOM data"]].map(([k, l]) => <button key={k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{l}</button>)}
      </div>
      {loading ? <div className="loading">Loading…</div>
        : empty && tab !== "data" ? <div className="nx-soon"><b>The BOM data has not been loaded yet</b><p>Open the “BOM data” tab and load the export file from the BOM app.</p><button className="nx-new" onClick={() => setTab("data")}>Go to BOM data</button></div>
        : tab === "data" ? <Data formulas={formulas} rms={rms} pms={pms} log={log} />
        : tab === "match" ? <Match groups={groups} map={map} maps={maps} formulas={formulas.rows} />
        : <Need need={need} groups={groups} statuses={statuses} off={off} setOff={setOff} unmatched={unmatched} goMatch={() => setTab("match")} nOrders={used.length} />}
    </div>
  );
}

function Need({ need, groups, statuses, off, setOff, unmatched, goMatch, nOrders }) {
  const [openRow, setOpenRow] = useState(null);
  const toggle = (s) => setOff(off.includes(s) ? off.filter((x) => x !== s) : [...off, s]);
  const exportCsv = () => download("raw-material-needed.csv", [
    ["Type", "Item", "Needed (prorated)", "Unit", "If full batches are made", "Rate", "Cost (prorated)", "Cost (full batches)", "From validated formulas only?"],
    ...need.rm.map((x) => ["Raw material", x.name, x.prorated, "kg", x.full, x.rate, x.cost, x.fullCost, x.unvalidated ? "No" : "Yes"]),
    ...need.pm.map((x) => ["Packing", x.name, x.prorated, x.unit || "pcs", x.full, x.rate, x.cost, x.fullCost, x.unvalidated ? "No" : "Yes"])]);
  const Tbl = ({ title, rows, unit, kind, cost, fullCost }) => (
    <div className="nx-panel"><h3>{title} <small>{rows.length} items · {inr(cost)} (full batches {inr(fullCost)})</small></h3>
      {rows.length === 0 ? <Empty>Nothing yet.</Empty> : <div className="table-wrap"><table className="tbl nx-tbl"><thead><tr><th>Item</th><th style={{ textAlign: "right" }}>Needed</th><th style={{ textAlign: "right" }}>If full batches</th><th style={{ textAlign: "right" }}>Rate</th><th style={{ textAlign: "right" }}>Cost</th><th>Based on</th></tr></thead>
        <tbody>{rows.map((x) => { const k = kind + x.id; return (<Fragment key={k}>
          <tr className="clickable" onClick={() => setOpenRow(openRow === k ? null : k)}><td><b>{x.name}</b></td><td style={{ textAlign: "right" }}><b>{kg(x.prorated)}</b> {x.unit || unit}</td><td style={{ textAlign: "right", color: "#64748b" }}>{kg(x.full)} {x.unit || unit}</td><td style={{ textAlign: "right" }}>{x.rate ? inr(x.rate) : "—"}</td><td style={{ textAlign: "right" }}>{inr(x.cost)}</td><td><Badge ok={!x.unvalidated} /></td></tr>
          {openRow === k && <tr><td colSpan={6} style={{ background: "#f8fafc" }}><div className="small-muted" style={{ marginBottom: 4 }}>Needed for:</div>{x.used.map((u, i) => <div key={i} style={{ display: "flex", gap: 12, justifyContent: "space-between", maxWidth: 640 }}><span>{u.product} {!u.validated && <em style={{ color: "#b45309" }}>(not validated)</em>}</span><span>{kg(u.qty)} <small style={{ color: "#64748b" }}>· full batch {kg(u.full)}</small></span></div>)}</td></tr>}</Fragment>); })}</tbody></table></div>}
    </div>);
  return (<>
    <div className="nx-bar">
      <b style={{ fontSize: 13 }}>Pending orders with batch status:</b>
      {statuses.map((s) => <button key={s} className={`btn-ghost sm`} style={off.includes(s) ? { opacity: 0.45, textDecoration: "line-through" } : { fontWeight: 700, borderColor: "#4f46e5", color: "#4338ca" }} onClick={() => toggle(s)}>{s}</button>)}
      <span style={{ flex: 1 }} /><button className="btn-primary sm" onClick={exportCsv} disabled={!need.rm.length}>⬇ Download for Excel</button>
    </div>
    <div className="nx-stats">
      <div className="nx-stat" style={{ borderTop: "4px solid #4f46e5" }}><div><small>Pending orders</small><b>{nOrders}</b><small>{groups.length} products</small></div><span style={{ background: "#e0e7ff" }}>📋</span></div>
      <div className="nx-stat" style={{ borderTop: "4px solid #16a34a" }}><div><small>Worked out</small><b>{need.products.length}</b><small>{need.products.length - need.unvalidated} validated · {need.unvalidated} not</small></div><span style={{ background: "#dcfce7" }}>🧪</span></div>
      <div className="nx-stat" style={{ borderTop: "4px solid #dc2626" }}><div><small>Cannot work out</small><b>{need.skipped.length}</b><small>{unmatched} have no formula chosen</small></div><span style={{ background: "#fee2e2" }}>⚠️</span></div>
      <div className="nx-stat" style={{ borderTop: "4px solid #9333ea" }}><div><small>Material cost</small><b style={{ fontSize: 24 }}>{inr(need.rmCost + need.pmCost)}</b><small>raw {inr(need.rmCost)} · packing {inr(need.pmCost)}</small></div><span style={{ background: "#f3e8ff" }}>₹</span></div>
    </div>
    <div className="small-muted" style={{ marginBottom: 10 }}>“Needed” is the exact amount for the ordered pieces (formula × pieces ÷ batch pieces). “If full batches” is what is used when whole batches are made. No wastage is added. Click a row to see which products need it. Costs use the BOM’s current rates.</div>
    {unmatched > 0 && <div className="nx-panel" style={{ borderLeft: "4px solid #dc2626" }}><b>{unmatched} {unmatched === 1 ? "product has" : "products have"} no formula chosen yet.</b> They are not in the totals. <button className="btn-primary sm" onClick={goMatch}>Match them now</button></div>}
    {need.unvalidated > 0 && <div className="nx-panel" style={{ borderLeft: "4px solid #f59e0b" }}>{need.unvalidated} of the {need.products.length} products use a formula that is <b>not validated</b> in the BOM app. Their rows are marked “Not validated”.</div>}
    <Tbl title="🧪 Raw materials" rows={need.rm} unit="kg" kind="r" cost={need.rmCost} fullCost={need.rmFullCost} />
    <Tbl title="📦 Packing materials" rows={need.pm} unit="pcs" kind="p" cost={need.pmCost} fullCost={need.pmFullCost} />
    <div className="nx-panel"><h3>Product by product <small>{need.products.length}</small></h3>
      <div className="table-wrap"><table className="tbl nx-tbl"><thead><tr><th>Product</th><th style={{ textAlign: "right" }}>Ordered</th><th>Formula</th><th style={{ textAlign: "right" }}>Batch</th><th style={{ textAlign: "right" }}>Batches</th><th>Status</th></tr></thead>
        <tbody>{need.products.map((p) => <tr key={p.key}><td><b>{p.label}</b>{p.noQty > 0 && <small style={{ color: "#b45309" }}> · {p.noQty} order(s) without quantity</small>}</td><td style={{ textAlign: "right" }}>{p.qty.toLocaleString("en-IN")}</td><td>{p.formulaName} <small style={{ color: "#64748b" }}>({p.code})</small></td><td style={{ textAlign: "right" }}>{p.batchPcs.toLocaleString("en-IN")} pcs</td><td style={{ textAlign: "right" }}>{kg(p.share)} <small style={{ color: "#64748b" }}>({p.batches} full)</small></td><td><Badge ok={p.validated} /></td></tr>)}</tbody></table></div></div>
    {need.skipped.length > 0 && <div className="nx-panel"><h3>Not in the totals <small>{need.skipped.length}</small></h3>
      {need.skipped.map((s) => <div key={s.key} className="nx-li" style={{ cursor: "default" }}><span><b>{s.label}</b><small>{s.qty ? `${s.qty.toLocaleString("en-IN")} pcs` : "no quantity"}</small></span><span style={{ color: "#dc2626" }}>{s.reason}</span></div>)}</div>}
  </>);
}

function Match({ groups, map, maps, formulas }) {
  const [q, setQ] = useState(""); const [onlyTodo, setOnlyTodo] = useState(true); const [busy, setBusy] = useState(false);
  const rows = useMemo(() => groups.map((g) => ({ ...g, sug: suggest(g.brand, g.pack, formulas) })), [groups, formulas]);
  const list = rows.filter((r) => (!onlyTodo || !map[r.key]) && (!q.trim() || r.label.toLowerCase().includes(q.trim().toLowerCase())));
  const save = async (g, code) => {
    const body = { product_key: g.key, brand_name: g.brand, pack_size: g.pack, formula_code: code || null };
    const r = await supabase.from("tpo_product_formula").upsert(body, { onConflict: "product_key" });
    if (r.error) toast(r.error.message, "err"); else maps.reload();
  };
  const sure = rows.filter((r) => !map[r.key] && confident(r.sug));
  const confirmAll = async () => {
    setBusy(true);
    const r = await supabase.from("tpo_product_formula").upsert(sure.map((g) => ({ product_key: g.key, brand_name: g.brand, pack_size: g.pack, formula_code: g.sug[0].code })), { onConflict: "product_key" });
    setBusy(false); if (r.error) toast(r.error.message, "err"); else { toast(`${sure.length} products matched`); maps.reload(); }
  };
  return (<>
    <div className="nx-bar">
      <div className="rg-search" style={{ flex: 1, minWidth: 220 }}><SearchBox value={q} onChange={setQ} placeholder="🔎 Search products" /></div>
      <label className="chk"><input type="checkbox" checked={onlyTodo} onChange={(e) => setOnlyTodo(e.target.checked)} /> Only those still to match</label>
      <button className="btn-primary sm" disabled={!sure.length || busy} onClick={confirmAll}>✔ Confirm {sure.length} clear matches</button>
    </div>
    <div className="small-muted" style={{ marginBottom: 8 }}>Choose the BOM formula for each product once; it is remembered. “Clear matches” are products whose name and pack size agree with exactly one formula — check them, then confirm. If a product is not in the BOM, leave it blank.</div>
    {list.length === 0 ? <Empty>{onlyTodo ? "Every product has a formula chosen. 🎉" : "Nothing matches."}</Empty> : (
      <div className="table-wrap"><table className="tbl nx-tbl"><thead><tr><th>Order product</th><th style={{ textAlign: "right" }}>Pending pcs</th><th>BOM formula</th><th>Best guess</th></tr></thead>
        <tbody>{list.map((r) => { const cur = map[r.key] || ""; const known = formulas.find((f) => f.code === cur); return (
          <tr key={r.key}><td><b>{r.brand}</b><small style={{ color: "#64748b" }}> · {r.pack || "no size"}</small></td><td style={{ textAlign: "right" }}>{r.qty.toLocaleString("en-IN")}</td>
            <td><select className="form-inp" style={{ minWidth: 300 }} value={cur} onChange={(e) => save(r, e.target.value)}><option value="">— not chosen —</option>
              {r.sug.length > 0 && <optgroup label="Suggested">{r.sug.map((s) => <option key={"s" + s.code} value={s.code}>{s.name} ({s.code}){s.validated ? " ✔" : ""}</option>)}</optgroup>}
              <optgroup label="All formulas">{formulas.map((f) => <option key={f.code} value={f.code}>{f.name} ({f.code})</option>)}</optgroup></select>
              {known && <> <Badge ok={!!known.validated_at} /></>}</td>
            <td>{!cur && r.sug[0] ? <button className="btn-ghost sm" onClick={() => save(r, r.sug[0].code)} title="Use this formula">{r.sug[0].name} · {Math.round(r.sug[0].score * 100)}%</button> : <span className="small-muted">{cur ? "chosen" : "no similar formula"}</span>}</td></tr>); })}</tbody></table></div>)}
  </>);
}

function Data({ formulas, rms, pms, log }) {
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
      for (const [table, rows, key] of [["bom_raw_materials", R, "id"], ["bom_packing_items", P, "id"], ["bom_formulas", F, "code"]]) {
        for (let i = 0; i < rows.length; i += 100) {
          setMsg(`Saving ${table.replace("bom_", "").replace("_", " ")} ${Math.min(i + 100, rows.length)} of ${rows.length}…`);
          const r = await supabase.from(table).upsert(rows.slice(i, i + 100), { onConflict: key }); if (r.error) throw new Error(r.error.message);
        }
      }
      await supabase.from("bom_sync_log").insert({ by_name: me?.full_name || null, exported_at: d.exported_at || null, formulas: F.length, raw_materials: R.length, packing_items: P.length });
      setMsg(`Done: ${F.length} formulas, ${R.length} raw materials, ${P.length} packing items.`); toast("BOM data loaded");
      formulas.reload(); rms.reload(); pms.reload(); log.reload();
    } catch (e) { setMsg(""); toast(e.message || "Could not read the file", "err"); }
    setBusy(false);
  };
  const validated = formulas.rows.filter((f) => f.validated_at).length;
  return (
    <div className="nx-panel">
      <h3>BOM data <small>a read-only copy of the BOM app (bom.velite.in)</small></h3>
      <div className="nx-facts">
        <div><small>Formulas</small><b>{formulas.rows.length}</b></div><div><small>Validated</small><b>{validated}</b></div>
        <div><small>Raw materials</small><b>{rms.rows.length}</b></div><div><small>Packing items</small><b>{pms.rows.length}</b></div>
        <div><small>Last loaded</small><b>{last ? new Date(last.synced_at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "never"}</b>{last?.by_name && <small>by {last.by_name}</small>}</div>
      </div>
      <p>To refresh the formulas and rates, download the export file from the BOM app and choose it here. Nothing in the BOM app is changed.</p>
      <label className="btn-primary" style={{ display: "inline-block", cursor: busy ? "wait" : "pointer", opacity: busy ? 0.6 : 1 }}>⬆ Choose BOM export file (bom-export.json)
        <input type="file" accept=".json,application/json" style={{ display: "none" }} disabled={busy} onChange={(e) => { load(e.target.files?.[0]); e.target.value = ""; }} /></label>
      {msg && <div style={{ marginTop: 10 }}>{msg}</div>}
    </div>
  );
}
