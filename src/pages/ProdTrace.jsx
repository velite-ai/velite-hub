import { useCallback, useEffect, useId, useState } from "react";
import { supabase } from "../supabase";
import { run } from "../lib/data";
import { Modal, Field, Empty } from "../components/ui";
import { STATE_LABEL, STATE_COLOR, STAGES, fmtD, fmtM } from "../lib/qc";
import { FIRM_COLORS } from "./compliance/common";
import { downloadCsv } from "../lib/csv";
import { bulkYield, gaps, lotsFor, lotWarning, qcState, recallCsv, releasedOn, yieldTotals } from "../lib/prodTrace";

// Traceability: one batch through the whole chain, one raw material lot through all its batches, and the production reports.
const rpc = (n, a) => run(supabase.rpc(n, a));
const n = (v) => Number(v || 0).toLocaleString("en-IN");
const day = (t) => (t ? new Date(t).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric" }) : "");
const today = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
const Firm = ({ id }) => (id ? <span className="tk-firm" style={{ background: FIRM_COLORS[id] }}>{id}</span> : null);
const APPS = [["qc", "QC Release"], ["materials", "Materials"], ["tpo", "Third-Party Orders"], ["dispatch", "Dispatch"], ["export", "Export"]];
const COLOR = { bad: "#b91c1c", warn: "#b45309", info: "#475569" };
export const Qc = ({ q, stage }) => { const s = qcState(q, stage); return s ? <><span className="qc-pill" style={{ background: STATE_COLOR[s] }}>{STATE_LABEL[s]}</span>{s === "released" && releasedOn(q) && <small className="qc-sub"> {fmtD(releasedOn(q))}</small>}</> : <span className="small-muted">No QC entry</span>; };
const Step = ({ icon, title, children }) => <div style={{ borderLeft: "3px solid #94a3b8", padding: "2px 0 14px 14px", marginLeft: 6 }}><b>{icon} {title}</b><div style={{ marginTop: 4 }}>{children}</div></div>;
const None = ({ children }) => <span className="small-muted">{children}</span>;

// the lots of a raw material while dispensing: choose one of QC Release or type any other
export function useLots(on) { const [lots, setLots] = useState([]); useEffect(() => { if (on) supabase.rpc("prod_lot_list").then(({ data }) => setLots(data || [])); }, [on]); return lots; }
export function LotInput({ name, lots, value, onChange }) {
  const id = useId(), mine = lotsFor(name, lots), warn = lotWarning(value, name, lots);
  return <span><input placeholder={mine.length ? "lot: choose or type" : "lot number"} aria-label={`lot ${name}`} list={mine.length ? id : undefined} maxLength={60} style={{ width: 150 }} value={value ?? ""} onChange={(e) => onChange(e.target.value)} />
    {mine.length > 0 && <datalist id={id}>{mine.map((l, i) => <option key={i} value={l.lot}>{l.item} · {STATE_LABEL[qcState(l, "raw")]}</option>)}</datalist>}{warn && <small style={{ display: "block", color: COLOR.warn }}>⚠ {warn}</small>}</span>;
}

export function TraceBatch({ id, src }) {
  const [t, setT] = useState(null); const [err, setErr] = useState(false); const [link, setLink] = useState(null); const [busy, setBusy] = useState(false);
  const load = useCallback(async () => { const r = await rpc("prod_trace_batch", { p_id: id, p_src: src }); if (r.ok) setT(r.data); else setErr(true); }, [id, src]);
  useEffect(() => { load(); }, [load]);
  if (err) return <Empty>The trace could not be opened.</Empty>; if (!t) return <Empty>Loading the trace…</Empty>;
  const m = t.made, g = gaps(t), many = t.batches.length > 1;
  const unlink = async (o) => { const why = window.prompt("Why take this order link back?"); if (!why?.trim()) return; setBusy(true); const r = await run(supabase.rpc("prod_batch_order_clear", { p_batch: o.batch_id, p_order: o.order_id, p_reason: why }), "Link removed"); if (r.ok) await load(); setBusy(false); };
  return (
    <div>
      {g.length > 0 ? <div className="rg-note" style={{ marginBottom: 14 }}><b>What is missing or needs attention</b>{g.map((x) => <div key={x.text} style={{ color: COLOR[x.level], fontWeight: x.level === "bad" ? 700 : 400 }}>{x.level === "bad" ? "⛔" : "⚠"} {x.text}</div>)}</div> : t.batches.length > 0 && <div className="rg-note" style={{ marginBottom: 14, color: "#15803d" }}>✔ Nothing is missing in this chain.</div>}
      <Step icon="🧪" title="Raw materials">{!m ? <None>Not recorded</None> : <>{m.dispensed} of {m.ingredients} dispensed · {m.with_lot} with a lot number
        {t.raw && <div className="table-wrap" style={{ marginTop: 6 }}><table className="tbl"><thead><tr><th>Raw material</th><th>Lot</th><th>kg</th><th>Dispensed</th><th>QC of the lot</th></tr></thead><tbody>{t.raw.map((r, i) => <tr key={i}><td>{r.ingredient}{r.last && <small className="qc-sub"> last step, {r.batch_no} only</small>}</td><td>{r.lot || <None>—</None>}</td><td>{r.kg ?? "—"}</td><td>{r.by}<small className="qc-sub"> {day(r.at)}</small></td>
          <td>{r.qc ? r.qc.map((q, k) => <div key={k}><Qc q={q} stage="raw" /><small className="qc-sub"> {[q.lot && `lot ${q.lot}`, q.item, q.supplier, q.bill && `bill ${q.bill}`].filter(Boolean).join(" · ")}</small></div>) : <None>{r.lot ? "Lot not in QC Release" : "—"}</None>}</td></tr>)}</tbody></table></div>}</>}</Step>
      <Step icon="🏭" title={m?.is_bulk ? `Bulk ${m.bulk_no}` : "Production"}>{!m ? <None>Not planned in Production</None> : <>{m.finished_at ? `Finished ${day(m.finished_at)}${m.chemist ? ` by ${m.chemist}` : ""}` : m.started_at ? `Started ${day(m.started_at)}` : `Planned for ${fmtD(m.plan_date)}`}{m.machine ? ` · ${m.machine}` : ""}{m.final_ph != null ? ` · final pH ${m.final_ph}` : ""}{m.is_bulk && <div>Bulk QC: <Qc q={t.bulk_qc} stage="bulk" /></div>}</>}</Step>
      <Step icon="🧴" title={many ? "Brands" : "Finished batch"}>{t.batches.length === 0 ? <None>No Batch Detail entry</None> : t.batches.map((b) => <div key={b.id}><b>{b.batch_no}</b> {b.product} · {fmtM(b.mfg)}{b.pieces != null ? ` · ${n(b.pieces)} pcs` : ""} · {b.status === "made" ? <Qc q={b.qc} stage="fp" /> : <None>planned</None>}</div>)}</Step>
      <Step icon="📦" title="Packing">{t.packing.length === 0 ? <None>No packing job is linked to this batch</None> : t.packing.map((p, i) => <div key={i}>{many && <b>{p.batch_no} </b>}{fmtD(p.date)} · {p.pack} · {p.status.replace("_", " ")}{p.packed != null ? ` · packed ${n(p.packed)}` : ""}{p.rejected ? ` · rejected ${n(p.rejected)}` : ""}</div>)}</Step>
      <Step icon="🚚" title="Orders and dispatch">
        {t.orders.map((o) => <div key={o.batch_id + o.order_id} style={{ marginBottom: 6 }}>{many && <b>{o.batch_no} → </b>}<b>{o.brand} {o.pack}</b>{o.party ? ` · ${o.party}` : ""} · ordered {fmtD(o.order_date)}{o.pieces ? ` · ${n(o.pieces)} pcs of this batch` : ""} <small className="qc-sub">{o.how.includes("packing") ? "from the packing job" : `linked by ${o.by}`}</small>{o.how.includes("person") && t.can_link && <> <button className="fx-mini" disabled={busy} onClick={() => unlink(o)}>Take back</button></>}
          {o.sent.length ? o.sent.map((s, i) => <div key={i} style={{ paddingLeft: 14 }}>Sent {fmtD(s.date)}{[s.cases && `${n(s.cases)} cases`, s.units && `${n(s.units)} units`, s.transporter, s.lr && `LR ${s.lr}`].filter(Boolean).map((x) => ` · ${x}`)}</div>) : <div className="small-muted" style={{ paddingLeft: 14 }}>No dispatch recorded</div>}</div>)}
        {t.exports.map((e, i) => <div key={i}>🌍 {many && <b>{e.batch_no} → </b>}Export to {e.country} · {e.status}{e.invoice ? ` · invoice ${e.invoice}` : ""}{e.qty ? ` · ${n(e.qty)} pcs` : ""}</div>)}
        {!t.orders.length && !t.exports.length && <None>Not recorded</None>}
        {t.orders.length > 0 && <div className="small-muted">Dispatch is recorded per order. If an order was filled from more than one batch, the quantities are for the whole order.</div>}
        {t.can_link && <div style={{ marginTop: 6, display: "flex", gap: 6, flexWrap: "wrap" }}>{t.batches.map((b) => <button key={b.id} className="btn-ghost sm" onClick={() => setLink(b)}>＋ Link an order{many ? ` to ${b.batch_no}` : ""}</button>)}</div>}
      </Step>
      {t.owner && <div className="small-muted">Open in a new window: {APPS.map(([k, l]) => <a key={k} href={`#${k}`} target="_blank" rel="noreferrer" style={{ marginRight: 12 }}>{l}</a>)}</div>}
      {link && <LinkOrder b={link} owner={t.owner} onClose={(done) => { setLink(null); if (done) load(); }} />}
    </div>
  );
}

function LinkOrder({ b, owner, onClose }) {
  const [q, setQ] = useState(""); const [rows, setRows] = useState(null); const [pick, setPick] = useState(null); const [pcs, setPcs] = useState(""); const [busy, setBusy] = useState(false);
  useEffect(() => { let live = true; const t = setTimeout(() => rpc("prod_batch_order_find", { p_batch: b.id, p_q: q }).then((r) => live && setRows(r.ok ? r.data : [])), q ? 300 : 0); return () => { live = false; clearTimeout(t); }; }, [q, b.id]);
  const save = async () => { setBusy(true); const r = await run(supabase.rpc("prod_batch_order_set", { p_batch: b.id, p_order: pick.id, p_pieces: pcs === "" ? null : Math.round(Number(pcs)) }), "Order linked"); setBusy(false); if (r.ok) onClose(true); };
  return (
    <Modal title={`Which order did ${b.batch_no} go to?`} onClose={() => onClose()} wide actions={<><button className="btn-ghost" onClick={() => onClose()}>Cancel</button><button className="btn-primary" disabled={!pick || busy || (pcs !== "" && !(Number(pcs) >= 1))} onClick={save}>Link this order</button></>}>
      <p className="small-muted" style={{ marginTop: 0 }}>{b.product}. Orders of the same brand are shown first. Link only what you know from the packing slip or invoice.</p>
      <input className="inp" style={{ width: "100%", boxSizing: "border-box", marginBottom: 8 }} placeholder={owner ? "Find another brand or party…" : "Find another brand…"} value={q} onChange={(e) => { setQ(e.target.value); setPick(null); }} />
      {rows === null ? <Empty>Loading…</Empty> : rows.length === 0 ? <Empty>No order found.</Empty> : <div style={{ maxHeight: 300, overflow: "auto" }}>{rows.map((o) => <label key={o.id} style={{ display: "block", padding: "6px 0" }}><input type="radio" name="order" checked={pick?.id === o.id} onChange={() => setPick(o)} /> <b>{o.brand} {o.pack}</b>{o.party ? ` · ${o.party}` : ""} · ordered {fmtD(o.order_date)}{o.qty ? ` · ${n(o.qty)} pcs` : ""}{o.sent ? ` · sent ${fmtD(o.sent)}` : ""}</label>)}</div>}
      {pick && !pick.same && <div className="rg-note amber" style={{ margin: "8px 0" }}>⚠ {pick.brand} is not the same name as {b.product}. Check before you link.</div>}
      <Field label="Pieces of this batch in that order (optional)"><input className="inp" type="number" min="1" style={{ width: 160 }} value={pcs} onChange={(e) => setPcs(e.target.value)} /></Field>
    </Modal>
  );
}

export function TraceLot({ onOpen }) {
  const [q, setQ] = useState(""); const [r, setR] = useState(null); const [busy, setBusy] = useState(false);
  const go = async (lot) => { setQ(lot); setBusy(true); const x = await rpc("prod_trace_lot", { p_lot: lot }); setBusy(false); setR(x.ok ? x.data : null); };
  const excel = async () => { setBusy(true); const x = await rpc("prod_trace_lot_export", { p_lot: r.lot }); setBusy(false); if (x.ok) downloadCsv(`Recall-list-${r.lot.replace(/[^A-Za-z0-9-]+/g, "-")}.csv`, recallCsv(x.data)); };
  const sure = r ? r.batches.filter((b) => b.certain) : [], maybe = r ? r.batches.filter((b) => !b.certain) : [];
  const table = (list) => <div className="table-wrap"><table className="tbl qc-tbl"><thead><tr><th>Batch</th><th>Product</th><th>Mfg</th><th>Stage</th><th>Raw material</th>{r.owner && <><th>Pieces</th><th>Went to</th></>}</tr></thead>
    <tbody>{list.map((b) => <tr key={b.src + b.id} className="qc-tr" onClick={() => onOpen(b)}><td className="nowrap" data-label="Batch"><Firm id={b.firm} /> <b>{b.batch_no || "No number yet"}</b>{b.bulk_no && b.src === "batch" && <small className="qc-sub"> from bulk {b.bulk_no}</small>}</td><td data-label="Product">{b.product}</td><td className="nowrap" data-label="Mfg">{fmtM(b.mfg)}</td><td data-label="Stage">{b.status === "made" ? "Made" : "Planned"}</td><td data-label="Raw material">{b.ingredient}</td>
      {r.owner && <><td data-label="Pieces">{b.pieces != null ? n(b.pieces) : "—"}</td><td data-label="Went to">{b.orders.length ? b.orders.map((o) => <div key={o.order_id}>{o.party} <small className="qc-sub">{o.sent.length ? `sent ${o.sent.map((s) => fmtD(s.date)).join(", ")}` : "not sent yet"}</small></div>) : <None>No order linked</None>}</td></>}</tr>)}</tbody></table></div>;
  return (
    <div>
      <p className="small-muted" style={{ marginTop: 0 }}>Type a raw material lot number to see every batch it went into. It works for lots that the store wrote while dispensing; spaces, dashes and slashes do not matter.</p>
      <form style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12 }} onSubmit={(e) => { e.preventDefault(); if (q.trim()) go(q.trim()); }}><input className="inp" style={{ flex: "1 1 220px", minWidth: 0 }} placeholder="Lot number…" value={q} onChange={(e) => setQ(e.target.value)} /><button className="btn-primary" disabled={busy || !q.trim()}>Trace this lot</button>
        {r?.owner && r.batches.length > 0 && <button type="button" className="btn-ghost" disabled={busy} onClick={excel}>⬇ Recall list (Excel)</button>}</form>
      {r && <>
        {r.qc.length > 0 ? r.qc.map((x, i) => <div key={i} className="rg-note" style={{ marginBottom: 8 }}><b>{x.item}</b> · lot {x.lot} {x.firm && <Firm id={x.firm} />} · received {fmtD(x.entry_date)}{x.supplier ? ` · ${x.supplier}` : ""}{x.bill ? ` · bill ${x.bill}` : ""} · <Qc q={x} stage="raw" /></div>) : <div className="small-muted" style={{ marginBottom: 8 }}>This lot is not in QC Release under raw materials.</div>}
        {r.used === 0 && <div className="rg-note amber" style={{ marginBottom: 8 }}>⚠ No dispensing is recorded with this lot. That does not prove that it was not used: for batches without lot numbers, search the raw material by name in the log.</div>}
        {r.similar.length > 0 && <div style={{ marginBottom: 10 }}>Did you mean: {r.similar.map((s) => <button key={s} className="fx-mini" onClick={() => go(s)}>{s}</button>)}</div>}
        {sure.length > 0 && <><h4 style={{ margin: "12px 0 6px" }}>Contains this lot ({n(r.certain)})</h4>{table(sure)}</>}
        {maybe.length > 0 && <><h4 style={{ margin: "16px 0 6px", color: COLOR.warn }}>⚠ Cannot be ruled out ({n(r.maybe)})</h4><p className="small-muted" style={{ margin: "0 0 6px" }}>They used the same raw material, but no lot number was written.</p>{table(maybe)}</>}
        {r.certain + r.maybe > r.batches.length && <p className="small-muted">Only the first {r.batches.length} are shown.</p>}
      </>}
    </div>
  );
}

const ago = (d) => new Date(Date.now() + 5.5 * 3600e3 - d * 86400e3).toISOString().slice(0, 10);
export function TraceReports() {
  const [from, setFrom] = useState(ago(90)); const [to, setTo] = useState(today()); const [r, setR] = useState(null); const [err, setErr] = useState("");
  useEffect(() => { let live = true; if (!from || !to) return undefined; const t = setTimeout(async () => { const { data, error } = await supabase.rpc("prod_reports", { p_from: from, p_to: to }); if (!live) return; setErr(error?.message || ""); if (!error) setR(data); }, 250); return () => { live = false; clearTimeout(t); }; }, [from, to]);
  const tot = r && yieldTotals(r.bulks), pct = (a, b) => (b ? `${Math.round((100 * a) / b)}%` : "—");
  const csv = () => downloadCsv(`Bulk-yield-${from}-to-${to}.csv`, [["Bulk no.", "Company", "Generic name", "Approval no.", "Finished", "Planned kg", "Made kg", "Filled kg", "Samples kg", "Loss kg", "Balance kg", "Filled %", "Loss %", "Closed", "Note"], ...r.bulks.map((b) => { const y = bulkYield(b); return [b.batch_no, b.firm, b.name, b.approval_no, fmtD(b.done_on), b.planned, b.made, b.filled, b.samples, b.loss, y.balance, y.pct, y.lossPct, b.closed ? "Yes" : "No", b.note]; })]);
  return (
    <div>
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 12 }}><label>From <input className="inp" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label><label>To <input className="inp" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label></div>
      {err && <div className="rg-note amber">{err}</div>}
      {!r ? !err && <Empty>Loading…</Empty> : <>
        <h4 style={{ margin: "0 0 6px" }}>Bulk waiting today ({r.waiting.length})</h4>
        {r.waiting.length === 0 ? <p className="small-muted">No finished bulk is open.</p> : <div className="table-wrap"><table className="tbl qc-tbl"><thead><tr><th>Bulk</th><th>Generic formula</th><th>Finished</th><th>Waiting</th><th>Brands to fill</th><th>Balance</th></tr></thead><tbody>{r.waiting.map((b) => { const late = b.hold_days != null && b.days > b.hold_days && Number(b.balance) > 0; return <tr key={b.plan_id}><td className="nowrap" data-label="Bulk"><Firm id={b.firm} /> <b>{b.batch_no}</b></td><td data-label="Generic formula">{b.name}</td><td data-label="Finished">{fmtD(b.done_on)}</td><td data-label="Waiting" style={late ? { color: COLOR.warn, fontWeight: 700 } : undefined}>{b.days} day{b.days === 1 ? "" : "s"}{late ? ` ⚠ limit ${b.hold_days}` : ""}</td><td data-label="Brands to fill">{b.to_fill || "All filled: close it"}</td><td data-label="Balance">{b.balance} kg</td></tr>; })}</tbody></table></div>}
        <div style={{ display: "flex", gap: 10, alignItems: "center", margin: "18px 0 6px" }}><h4 style={{ margin: 0 }}>Yield and loss of bulks ({r.bulks.length})</h4>{r.bulks.length > 0 && <button className="btn-ghost sm" onClick={csv}>⬇ Excel</button>}</div>
        {r.bulks.length === 0 ? <p className="small-muted">No bulk was finished in these dates.</p> : <div className="table-wrap"><table className="tbl qc-tbl"><thead><tr><th>Bulk</th><th>Generic formula</th><th>Made kg</th><th>Filled</th><th>Samples</th><th>Loss</th><th>Balance</th><th>Filled %</th></tr></thead><tbody>{r.bulks.map((b) => { const y = bulkYield(b); return <tr key={b.plan_id}><td className="nowrap" data-label="Bulk"><Firm id={b.firm} /> <b>{b.batch_no}</b>{!b.closed && <small className="qc-sub"> open</small>}</td><td data-label="Generic formula">{b.name}</td><td data-label="Made kg">{b.made}</td><td data-label="Filled">{b.filled}</td><td data-label="Samples">{b.samples}</td><td data-label="Loss">{b.loss}</td><td data-label="Balance">{y.balance}</td><td data-label="Filled %">{y.pct}%</td></tr>; })}
          <tr style={{ fontWeight: 700 }}><td data-label="Bulk">Total</td><td></td><td data-label="Made kg">{tot.made}</td><td data-label="Filled">{tot.filled}</td><td data-label="Samples">{tot.samples}</td><td data-label="Loss">{tot.loss}</td><td data-label="Balance">{tot.balance}</td><td data-label="Filled %">{tot.pct}%</td></tr></tbody></table></div>}
        <h4 style={{ margin: "18px 0 6px" }}>QC time, by sampling date</h4>
        {r.qc.length === 0 ? <p className="small-muted">Nothing was sampled in these dates.</p> : <div className="table-wrap"><table className="tbl qc-tbl"><thead><tr><th>Stage</th><th>Company</th><th>Sampled</th><th>Released</th><th>Sampling to QC release</th><th>Sampling to final release</th><th>9 of 10 within</th></tr></thead><tbody>{r.qc.map((x) => <tr key={x.stage + x.firm}><td data-label="Stage">{STAGES[x.stage].title}</td><td data-label="Company">{x.firm || "Not given"}</td><td data-label="Sampled">{n(x.sampled)}</td><td data-label="Released">{n(x.done)}</td><td data-label="To QC release">{x.qc_days != null ? `${x.qc_days} days` : "—"}</td><td data-label="To final release">{x.days != null ? `${x.days} days` : "—"}</td><td data-label="9 of 10 within">{x.slow != null ? `${x.slow} days` : "—"}</td></tr>)}</tbody></table></div>}
        <p className="small-muted">The usual (median) number of days. Entries with missing or impossible dates are left out of the days.</p>
        <h4 style={{ margin: "18px 0 6px" }}>How complete is the traceability?</h4>
        <p style={{ margin: 0 }}>Lot number written while dispensing: <b>{pct(r.lots.with_lot, r.lots.dispensed)}</b> <span className="small-muted">({n(r.lots.with_lot)} of {n(r.lots.dispensed)} weighings, water not counted)</span>{r.lots.missing.length > 0 && <span className="small-muted"> · most often missing: {r.lots.missing.map((x) => `${x.name} (${x.n})`).join(", ")}</span>}
          <br />Batches made that are linked to an order or export: <b>{pct(r.links.linked, r.links.batches)}</b> <span className="small-muted">({n(r.links.linked)} of {n(r.links.batches)})</span></p>
      </>}
    </div>
  );
}
