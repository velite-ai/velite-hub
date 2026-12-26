import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "../supabase";
import { useData, run } from "../lib/data";
import { Modal, Field, Empty } from "../components/ui";
import { stateOf, STATE_LABEL, STATE_COLOR, fmtM } from "../lib/qc";
import { FIRM_COLORS } from "./compliance/common";
import { downloadCsv } from "../lib/csv";
import { TraceBatch, TraceLot, TraceReports } from "./ProdTrace";
import { logCsv, suggestBom, toQuery } from "../lib/prodLog";

// The log of every batch and product, with search. The server decides what each person gets: in an ingredient search everybody
// but an owner receives batch and product names only.
const rpc = (n, a) => run(supabase.rpc(n, a));
const today = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
const Firm = ({ id }) => (id ? <span className="tk-firm" style={{ background: FIRM_COLORS[id] }}>{id}</span> : null);
const Qc = ({ q, stage }) => { const s = q ? stateOf({ ...q, stage: q.stage || stage }) : null; return s ? <span className="qc-pill" style={{ background: STATE_COLOR[s] }}>{STATE_LABEL[s]}</span> : <span className="small-muted">No entry</span>; };
const Source = ({ s }) => (s === "made" ? <span style={{ color: "#15803d", fontWeight: 600 }}>✔ Formula used</span> : s === "bom" ? <span style={{ color: "#b45309" }}>From BOM</span> : null);
const EMPTY = { q: "", in: "all", ing: "", rm: null, firm: "", from: "", to: "", stage: "", made: false, party: "", view: "batches" };
const n = (v) => Number(v || 0).toLocaleString("en-IN");
const qty = (r) => [r.pieces != null ? `${n(r.pieces)} pcs` : null, r.kg != null ? `${Number(r.kg)} ${r.unit || ""}`.trim() : null].filter(Boolean).join(" · ");

export default function BatchLog() {
  const { isOwner, me } = useData(); const planner = isOwner || !!me.production_plan_access;
  const [mode, setMode] = useState("log"); const [open, setOpen] = useState(null);
  if (mode === "links") return <LinkProducts onBack={() => setMode("log")} />;
  return (
    <div className="qcp">
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 12 }}>{[["log", "🔎 All batches"], ["lot", "🧪 Trace a raw material lot"], ...(planner ? [["reports", "📊 Reports"]] : [])].map(([k, l]) => <button key={k} className={mode === k ? "btn-primary sm" : "btn-ghost sm"} onClick={() => setMode(k)}>{l}</button>)}</div>
      {mode === "log" ? <Log isOwner={isOwner} onLinks={planner ? () => setMode("links") : null} /> : mode === "lot" ? <TraceLot onOpen={setOpen} /> : <TraceReports />}
      {open && <LogDetail row={open} trace onClose={() => setOpen(null)} />}
    </div>);
}

function Log({ isOwner, onLinks }) {
  const [f, setF] = useState(EMPTY); const [res, setRes] = useState(null); const [busy, setBusy] = useState(false); const [err, setErr] = useState(""); const [open, setOpen] = useState(null); const seq = useRef(0);
  const set = (p) => setF((x) => ({ ...x, ...p })); const short = !f.rm && f.ing.trim() !== "" && f.ing.replace(/[^a-z0-9]/gi, "").length < 3;
  const p = useMemo(() => toQuery(f), [f]); const key = JSON.stringify(p);
  // a moment after the last key press; an older answer never replaces a newer one
  useEffect(() => {
    if (short) return undefined; const my = ++seq.current; setBusy(true);
    const t = setTimeout(async () => { const { data, error } = await supabase.rpc("prod_log_search", { p }); if (my !== seq.current) return; setBusy(false); setErr(error ? error.message : ""); if (!error) setRes({ ...data, view: p.view }); }, 350);
    return () => clearTimeout(t);
  }, [key, short]); // eslint-disable-line
  const more = async () => { const my = seq.current, v = res.view; setBusy(true); const r = await rpc("prod_log_search", { p, p_offset: (v === "products" ? res.products : res.rows).length }); if (my !== seq.current) return; setBusy(false); if (r.ok) setRes((x) => ({ ...x, rows: [...x.rows, ...r.data.rows], products: x.products && [...x.products, ...(r.data.products || [])] })); };
  const excel = async () => { setBusy(true); const r = await rpc("prod_log_export", { p }); setBusy(false); if (r.ok) downloadCsv(`Batch-log-${today()}.csv`, logCsv(r.data, p.view)); };
  const prods = res?.view === "products", list = res ? (prods ? res.products : res.rows) : [], total = res ? (prods ? res.products_total : res.total) : 0, names = res?.names_only, ingr = res?.unknown != null;
  const dirty = JSON.stringify({ ...f, view: "" }) !== JSON.stringify({ ...EMPTY, view: "" });
  return (
    <div className="qcp">
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 8 }}>
        <select className="inp" aria-label="Search in" value={f.in} onChange={(e) => set({ in: e.target.value })}><option value="all">Search everything</option><option value="product">Product</option><option value="batch">Batch number</option><option value="generic">Generic name</option><option value="approval">Approval number</option></select>
        <input className="inp" style={{ flex: "1 1 240px", minWidth: 0 }} placeholder="Product, batch number, generic name or approval number…" value={f.q} onChange={(e) => set({ q: e.target.value })} />
        <input className="inp" style={{ flex: "1 1 200px", minWidth: 0 }} placeholder="Ingredient, for example niacinamide…" value={f.rm ? f.rm.name : f.ing} onChange={(e) => set({ ing: e.target.value, rm: null })} />
      </div>
      <div className="qc-filters" style={{ marginBottom: 8, display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <select className="inp inp-filter" aria-label="Company" value={f.firm} onChange={(e) => set({ firm: e.target.value })}><option value="">VP and VH</option><option>VP</option><option>VH</option></select>
        <label className="small-muted">Made from <input className="inp" type="month" value={f.from} onChange={(e) => set({ from: e.target.value })} /></label>
        <label className="small-muted">to <input className="inp" type="month" value={f.to} onChange={(e) => set({ to: e.target.value })} /></label>
        <select className="inp inp-filter" aria-label="Stage" value={f.stage} onChange={(e) => set({ stage: e.target.value })}><option value="">Made and planned</option><option value="made">Made</option><option value="planned">Planned</option></select>
        {isOwner && <input className="inp" style={{ width: 170 }} placeholder="Party (owners only)" value={f.party} onChange={(e) => set({ party: e.target.value })} />}
        {dirty && <button className="btn-ghost sm" onClick={() => setF({ ...EMPTY, view: f.view })}>Clear</button>}
      </div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 10 }}>
        {[["batches", "By batch"], ["products", "By product"]].map(([k, l]) => <button key={k} className={f.view === k ? "btn-primary sm" : "btn-ghost sm"} onClick={() => set({ view: k })}>{l}</button>)}
        <span className="small-muted" style={{ flex: 1 }}>{res && <>{n(total)} {prods ? "product" : "batch"}{total === 1 ? "" : prods ? "s" : "es"}</>}{busy && " · searching…"}</span>
        {onLinks && <button className="btn-ghost sm" onClick={onLinks}>🔗 Link old products</button>}
        {isOwner && <button className="btn-ghost sm" disabled={busy || short || !total} onClick={excel}>⬇ Excel</button>}
      </div>
      {short && <div className="small-muted" style={{ marginBottom: 8 }}>Type at least 3 letters of the ingredient.</div>}
      {err && <div className="rg-note amber" style={{ marginBottom: 8 }}>{err}</div>}
      {ingr && !short && <div className="rg-note" style={{ marginBottom: 10 }}>
        {res.ingredients?.length ? <>Raw materials searched: {res.ingredients.slice(0, 12).map((i) => <button key={i.id} className="fx-mini" title="Search only this one" onClick={() => set({ rm: i })}>{i.name}</button>)}{res.ingredients.length > 12 && ` and ${res.ingredients.length - 12} more`}</> : <>No raw material has that name.</>}
        <div style={{ marginTop: 6 }}>{n(res.made_count)} of these batches: from the formula used in Production. The others: from the BOM app, which can differ from the formula actually made.</div>
        {res.unknown > 0 && <div style={{ marginTop: 4, color: "#b45309", fontWeight: 600 }}>⚠ {n(res.unknown)} of {n(res.scope)} batches could not be checked: their ingredients are not known. They may also contain it.</div>}
        <label style={{ display: "block", marginTop: 6 }}><input type="checkbox" checked={f.made} onChange={(e) => set({ made: e.target.checked })} /> Only batches checked against the formula used</label>
        {names && <div className="small-muted" style={{ marginTop: 4 }}>In an ingredient search you see batch and product names only.</div>}
      </div>}
      {!res ? <Empty>{err ? "The log could not be opened." : "Loading…"}</Empty> : list.length === 0 ? <Empty>Nothing matches.</Empty> : (
        <div className="table-wrap" style={{ opacity: busy ? 0.6 : 1 }}><table className="tbl qc-tbl">
          {prods ? <><thead><tr><th>Product</th>{!names && <><th>Generic name</th><th>Approval no.</th></>}{isOwner && <th>Party</th>}<th>Batches</th><th>First made</th><th>Last made</th>{ingr && <th>Known from</th>}<th></th></tr></thead>
            <tbody>{list.map((r) => <tr key={`${r.firm}|${r.product}`}><td data-label="Product"><Firm id={r.firm} /> <b>{r.product}</b></td>{!names && <><td data-label="Generic name">{r.generic || "—"}</td><td data-label="Approval no.">{r.approval || "—"}</td></>}{isOwner && <td data-label="Party">{r.party || "—"}</td>}
              <td data-label="Batches">{n(r.batches)}</td><td data-label="First made">{fmtM(r.first)}</td><td className="nowrap" data-label="Last made">{fmtM(r.last)}<small className="qc-sub"> {r.last_no}</small></td>{ingr && <td data-label="Known from"><Source s={r.ing_src} /></td>}
              <td><button className="fx-mini" onClick={() => set({ view: "batches", in: "product", q: r.product, firm: r.firm || "" })}>Batches</button></td></tr>)}</tbody></>
            : <><thead><tr><th>Batch</th><th>Product</th>{!names && <><th>Generic name</th><th>Approval no.</th></>}{isOwner && <th>Party</th>}<th>Mfg</th>{!names && <><th>Exp</th><th>Quantity</th><th>Stage</th></>}{ingr && <th>Known from</th>}</tr></thead>
            <tbody>{list.map((r) => <tr key={r.src + r.id} className="qc-tr" onClick={() => setOpen(r)}>
              <td className="nowrap" data-label="Batch"><Firm id={r.firm} /> <b>{r.batch_no || "No number yet"}</b>{r.src === "bulk" ? <small className="qc-sub"> bulk</small> : r.bulk_no ? <small className="qc-sub"> from bulk {r.bulk_no}</small> : null}</td>
              <td data-label="Product">{r.product}{r.flagged && <span className="qc-flag" title="Still to be checked in Batch Detail, under Import & check">⚠</span>}</td>
              {!names && <><td data-label="Generic name">{r.generic || "—"}</td><td data-label="Approval no.">{r.approval || "—"}</td></>}{isOwner && <td data-label="Party">{r.party || "—"}</td>}
              <td className="nowrap" data-label="Mfg">{fmtM(r.mfg)}</td>{!names && <><td className="nowrap" data-label="Exp">{r.exp ? fmtM(r.exp) : "—"}</td><td className="nowrap" data-label="Quantity">{qty(r) || "—"}</td><td data-label="Stage">{r.stage === "made" ? "Made" : "Planned"}</td></>}{ingr && <td data-label="Known from"><Source s={r.ing_src} /></td>}</tr>)}</tbody></>}
        </table></div>)}
      {list.length < total && list.length > 0 && <div style={{ textAlign: "center", marginTop: 12 }}><button className="btn-ghost" disabled={busy} onClick={more}>Show more ({n(total - list.length)} left)</button></div>}
      {open && <LogDetail row={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

function LogDetail({ row, trace = false, onClose }) {
  const [d, setD] = useState(null); const [tab, setTab] = useState(trace);
  useEffect(() => { rpc("prod_log_open", { p_id: row.id, p_src: row.src }).then((r) => (r.ok ? setD(r.data) : onClose())); }, []); // eslint-disable-line
  if (!d) return <Modal title={row.batch_no || row.product} onClose={onClose}><Empty>Loading…</Empty></Modal>;
  const facts = [["Generic name", d.generic], ["Approval number", d.approval], ["Party", d.party], ["Mfg", d.mfg && fmtM(d.mfg)], ["Exp", d.exp && fmtM(d.exp)], ["Quantity", qty(d)], ["Stage", d.stage === "made" ? "Made" : "Planned"],
    ["Production", d.plan && `${d.plan.is_bulk && d.src === "batch" ? `bulk ${d.bulk_no}, ` : ""}planned ${d.plan.date}, formula version ${d.plan.version}`]].filter(([, v]) => v);
  return (
    <Modal title={`${d.batch_no || "No number yet"} · ${d.product}`} onClose={onClose} wide actions={<button className="btn-ghost" onClick={onClose}>Close</button>}>
      <div style={{ display: "flex", gap: 6, marginBottom: 10 }}>{[[false, "Details"], [true, "Trace"]].map(([k, l]) => <button key={l} className={tab === k ? "btn-primary sm" : "btn-ghost sm"} onClick={() => setTab(k)}>{l}</button>)}</div>
      {tab ? <TraceBatch id={d.id} src={d.src} /> : <><Firm id={d.firm} />{d.flagged && <span className="small-muted"> ⚠ still to be checked under Batch Detail → Import &amp; check</span>}
      <table className="tbl" style={{ margin: "8px 0 14px" }}><tbody>{facts.map(([k, v]) => <tr key={k}><td className="small-muted" style={{ width: 150 }}>{k}</td><td>{v}</td></tr>)}
        {d.src === "batch" && <tr><td className="small-muted">Finished pack QC</td><td><Qc q={d.qc} stage="fp" /></td></tr>}{d.plan?.is_bulk && <tr><td className="small-muted">Bulk QC</td><td><Qc q={d.bulk_qc} stage="bulk" /></td></tr>}</tbody></table>
      {d.family && <><b>{d.plan?.is_bulk ? "Brands of this bulk" : "Split batch: made together"}</b><div style={{ margin: "6px 0 14px" }}>{d.family.map((x) => <div key={x.batch_no + x.product} style={x.me ? { fontWeight: 700 } : undefined}>{x.batch_no} · {x.product}{x.status === "planned" && <span className="small-muted"> · planned</span>}</div>)}</div></>}
      {d.owner && <><b>Ingredients</b> {d.ing_src === "made" ? <span className="small-muted">(owners only) kg per 100 kg, from the formula version this batch was planned with</span> : d.ing_src === "bom" ? <span className="small-muted">(owners only) from the BOM app: {(d.bom || []).join(" · ")}. The formula actually made can differ.</span> : <span className="small-muted">not known: link this product under “Link old products”</span>}
        <div style={{ marginTop: 6 }}>{(d.ingredients || []).map((i, k) => <div key={k}>{i.name}{i.per100 != null && <span className="small-muted"> · {i.per100}{i.last ? " · added for this brand at the last step" : ""}</span>}</div>)}</div></>}</>}
    </Modal>
  );
}

// Old batches are linked by product, not one by one: one link covers every batch of that product.
function LinkProducts({ onBack }) {
  const [d, setD] = useState(null); const [show, setShow] = useState("todo"); const [q, setQ] = useState(""); const [edit, setEdit] = useState(null); const [busy, setBusy] = useState(false); const [max, setMax] = useState(50);
  const load = useCallback(async () => { const r = await rpc("prod_log_links_list"); if (r.ok) setD(r.data); else onBack(); }, []); // eslint-disable-line
  useEffect(() => { load(); }, [load]);
  const all = useMemo(() => d?.products || [], [d]), s = q.trim().toLowerCase();
  const pick = { todo: (p) => !p.linked && !p.ing, auto: (p) => !p.linked && p.ing, linked: (p) => p.linked };
  const list = all.filter((p) => pick[show](p) && (!s || p.product.toLowerCase().includes(s))), page = list.slice(0, max);
  const sug = useMemo(() => new Map(d && show === "todo" ? page.map((p) => [`${p.firm}|${p.key}`, suggestBom(p.product, p.firm, d.bom)]) : []), [d, show, q, max]); // eslint-disable-line
  const link = async (p, a) => { setBusy(true); const r = await run(supabase.rpc("prod_log_link_set", { p_firm: p.firm, p_key: p.key, p_bom: null, p_approval: null, ...a }), "Saved"); if (r.ok) { setEdit(null); await load(); } setBusy(false); };
  const undo = async (p) => { if (!window.confirm(`Take back the link of ${p.product}?`)) return; setBusy(true); const r = await run(supabase.rpc("prod_log_link_clear", { p_firm: p.firm, p_key: p.key }), "Link removed"); if (r.ok) await load(); setBusy(false); };
  const sum = (k) => all.filter(pick[k]).reduce((t, p) => t + p.n, 0);
  if (!d) return <Empty>Loading…</Empty>;
  return (
    <div className="qcp">
      <button className="btn-ghost sm" onClick={onBack}>← Back to the log</button>
      <p className="small-muted" style={{ margin: "10px 0" }}>A link tells the search which BOM product a Batch Detail product is, so its batches can be found by ingredient and approval number. The batches themselves are not changed. If you are not sure, leave it: a wrong link gives wrong search results.</p>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
        {[["todo", "To link"], ["auto", "Same name in the BOM"], ["linked", "Linked by a person"]].map(([k, l]) => <button key={k} className={show === k ? "btn-primary sm" : "btn-ghost sm"} onClick={() => { setShow(k); setMax(50); }}>{l} ({all.filter(pick[k]).length} products, {n(sum(k))} batches)</button>)}
        <input className="inp" style={{ flex: "1 1 200px", minWidth: 0 }} placeholder="Find a product…" value={q} onChange={(e) => { setQ(e.target.value); setMax(50); }} /></div>
      {list.length === 0 ? <Empty>Nothing here.</Empty> : <div className="table-wrap"><table className="tbl qc-tbl"><thead><tr><th>Product in Batch Detail</th><th>Batches</th><th>Approval no.</th><th>{show === "todo" ? "Looks like (press to link)" : "BOM product"}</th><th></th></tr></thead>
        <tbody>{page.map((p) => { const k = `${p.firm}|${p.key}`; return (
          <tr key={k}><td data-label="Product"><Firm id={p.firm} /> <b>{p.product}</b></td><td data-label="Batches">{n(p.n)}<small className="qc-sub"> last {fmtM(p.last)}</small></td><td data-label="Approval no.">{p.approval || "—"}</td>
            <td data-label="BOM product">{show === "todo" ? ((sug.get(k) || []).length ? sug.get(k).map((x) => <div key={x.code} style={{ marginBottom: 4 }}><button className="fx-mini" disabled={busy} onClick={() => link(p, { p_bom: x.code })}>{x.name}</button></div>) : <span className="small-muted">No similar name</span>) : <>{p.not_found ? "Not in the BOM" : p.bom || "—"}{p.linked && <small className="qc-sub"> by {p.by}</small>}</>}</td>
            <td className="nowrap"><button className="fx-mini" disabled={busy} onClick={() => setEdit(p)}>{show === "todo" ? "Choose…" : "Change"}</button> {show === "todo" && <button className="fx-mini" disabled={busy} onClick={() => link(p, { p_none: true })}>Not in BOM</button>}{p.linked && <button className="fx-mini" disabled={busy} onClick={() => undo(p)}>Take back</button>}</td></tr>); })}</tbody></table></div>}
      {list.length > max && <div style={{ textAlign: "center", marginTop: 12 }}><button className="btn-ghost" onClick={() => setMax((x) => x + 100)}>Show more ({list.length - max} left)</button></div>}
      {edit && <LinkForm p={edit} d={d} busy={busy} onClose={() => setEdit(null)} onSave={(a) => link(edit, a)} />}
    </div>
  );
}

function LinkForm({ p, d, busy, onClose, onSave }) {
  const [b, setB] = useState(""); const [a, setA] = useState("");
  const label = (x) => `${x.name} · ${x.code}`, bom = d.bom.find((x) => label(x).toLowerCase() === b.trim().toLowerCase()), bad = b.trim() !== "" && !bom;
  return (
    <Modal title={`Link ${p.product}`} onClose={onClose} actions={<><button className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy || bad || (!bom && !a.trim())} onClick={() => onSave({ p_bom: bom?.code || null, p_approval: a.trim() || null })}>Save</button></>}>
      <p className="small-muted" style={{ marginTop: 0 }}>Covers {n(p.n)} batch{p.n === 1 ? "" : "es"} of {p.firm}.</p>
      <Field label="BOM product" hint="Gives the ingredients and, where the BOM has it, the approval number."><input className="inp" list="log-bom" style={{ width: "100%", boxSizing: "border-box", borderColor: bad ? "crimson" : undefined }} placeholder="Type and choose from the list" value={b} onChange={(e) => setB(e.target.value)} /></Field>
      <datalist id="log-bom">{d.bom.map((x) => <option key={x.code} value={label(x)} />)}</datalist>
      <Field label="Approval number (optional)" hint="Only if the BOM does not have it, or has the wrong one."><input className="inp" list="log-app" value={a} onChange={(e) => setA(e.target.value)} /></Field>
      <datalist id="log-app">{d.approvals.filter((x) => x.firm === p.firm).map((x) => <option key={x.no} value={x.no}>{x.name}</option>)}</datalist>
    </Modal>
  );
}
