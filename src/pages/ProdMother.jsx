import { useCallback, useEffect, useState } from "react";
import { supabase } from "../supabase";
import { useData, run } from "../lib/data";
import { Modal, Field, Empty } from "../components/ui";
import { stateOf, STATE_LABEL, STATE_COLOR, fmtM } from "../lib/qc";
import { KINDS } from "../lib/batches";
import { division, kgFromPieces, motherWarnings, piecesFromKg, yieldOf } from "../lib/prodMother";
import { LotInput, useLots } from "./ProdTrace";
import { byApproval } from "../lib/prodGeneric";

// Bulk batches: the bulk (mother, V-050) of a generic formula and the brands filled from it (children, V-050A, V-050B ...).
// Planners divide the bulk. The store and the chemist tick each brand's own last-step ingredients (VH only). Filling a brand sends it to QC Release.
const rpc = (n, a) => run(supabase.rpc(n, a));
const FULL = { width: "100%", maxWidth: "100%", boxSizing: "border-box" };
const FLOORS = { ground: "Ground floor", first: "First floor", second: "Second floor" };
const today = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
const when = (t) => new Date(t).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: false });
const Firm = ({ id }) => <span className="tk-firm" style={{ background: id === "VP" ? "#2563eb" : "#0f766e" }}>{id}</span>;
const qcState = (q) => (q ? stateOf(q) : null);
const Qc = ({ q }) => { const s = qcState(q); return s ? <span className="qc-pill" style={{ background: STATE_COLOR[s] }}>{STATE_LABEL[s]}</span> : <span className="small-muted">—</span>; };
const Warn = ({ list }) => list.map((w) => <div key={w} className="rg-note amber" style={{ margin: "6px 0" }}>⚠ {w}</div>);
const STATUS = { planned: "Planned", in_progress: "Being made", done: "Made", cancelled: "Cancelled" };
const num = (v) => (v === "" || v == null ? null : Number(v));

export default function BulkBatches() {
  const [rows, setRows] = useState(null); const [all, setAll] = useState(false); const [q, setQ] = useState(""); const [open, setOpen] = useState(null); const [plan, setPlan] = useState(false);
  const load = useCallback(async () => { const r = await rpc("prod_mother_list", { p_all: all }); setRows(r.ok ? r.data : []); }, [all]);
  useEffect(() => { load(); }, [load]);
  const s = q.trim().toLowerCase(), shown = (rows || []).filter((m) => !s || `${m.batch_no} ${m.name} ${m.approval_no} ${m.children.map((c) => c.product).join(" ")}`.toLowerCase().includes(s));
  return (
    <div>
      <p className="small-muted" style={{ margin: "0 0 10px" }}>One bulk of a generic formula, filled into several brands. The bulk has its own number (V-050) and each brand a letter (V-050A, V-050B).</p>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 10 }}>
        <button className="btn-primary" onClick={() => setPlan(true)}>＋ Plan a bulk batch</button>
        <input placeholder="Search number, generic name, approval no. or brand…" value={q} onChange={(e) => setQ(e.target.value)} style={{ minWidth: 280 }} />
        <label><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> Include closed and cancelled</label></div>
      {rows === null ? <Empty>Loading…</Empty> : shown.length === 0 ? <Empty>{rows.length ? "Nothing matches." : "No open bulk batches."}</Empty> :
        <div className="table-wrap"><table className="tbl"><thead><tr><th>Bulk</th><th>Generic formula</th><th>Date</th><th>Bulk kg</th><th>Brands</th><th>Status</th><th>Bulk QC</th><th>Balance</th><th></th></tr></thead>
          <tbody>{shown.map((m) => { const y = yieldOf(m), w = m.status === "cancelled" ? [] : motherWarnings(m, qcState(m.qc)); return (
            <tr key={m.plan_id}><td style={{ whiteSpace: "nowrap" }}><Firm id={m.firm_id} /> <b>{m.batch_no}</b></td><td>{m.name}<div className="small-muted">{m.approval_no}</div></td><td style={{ whiteSpace: "nowrap" }}>{m.plan_date}</td>
              <td style={{ whiteSpace: "nowrap" }}>{m.actual_kg != null ? <>{m.actual_kg} made</> : m.batch_kg}</td>
              <td>{m.children.map((c) => <div key={c.letter}><b>{c.letter}</b> {c.product} <span className="small-muted">{c.status === "filled" ? "✅ filled" : `${c.kg} kg`}</span></div>)}</td>
              <td>{m.closed_at ? "Closed" : STATUS[m.status]}{w.length > 0 && <div style={{ color: "#b45309" }} title={w.join("\n")}>⚠ {w.length} warning{w.length > 1 ? "s" : ""}</div>}</td>
              <td><Qc q={m.qc} /></td><td style={{ whiteSpace: "nowrap" }}>{y ? `${y.balance} kg` : "—"}</td><td><button className="fx-mini" onClick={() => setOpen(m.plan_id)}>Open</button></td></tr>); })}</tbody></table></div>}
      {plan && <PlanBulk onClose={(id) => { setPlan(false); load(); if (id) setOpen(id); }} />}
      {open && <BulkSheet id={open} onClose={() => { setOpen(null); load(); }} />}
    </div>
  );
}

// the brands chosen for a bulk: tick a brand, then give its kg or its pieces (the other one is worked out)
function BrandLines({ prep, lines, setLines }) {
  const set = (id, p) => setLines((x) => ({ ...x, [id]: { ...(x[id] || {}), ...p } }));
  return (
    <div className="table-wrap"><table className="tbl"><thead><tr><th></th><th>Brand</th><th>Pack</th><th>Party</th><th>kg</th><th>Pieces</th></tr></thead>
      <tbody>{prep.brands.map((b) => { const l = lines[b.id]; return (
        <tr key={b.id}><td><input type="checkbox" aria-label={`${b.brand} ${b.pack}`} checked={!!l} onChange={(e) => setLines((x) => { const y = { ...x }; if (e.target.checked) y[b.id] = { kg: "", pieces: "" }; else delete y[b.id]; return y; })} /></td>
          <td><b>{b.brand}</b>{b.extras > 0 && <div className="small-muted">+ {b.extras} own ingredient{b.extras > 1 ? "s" : ""} at the last step</div>}</td><td>{b.pack}</td><td>{b.party || "—"}</td>
          <td>{l && <input type="number" min="0" step="0.001" aria-label={`kg ${b.brand}`} style={{ width: 100 }} value={l.kg} onChange={(e) => set(b.id, { kg: e.target.value, pieces: piecesFromKg(e.target.value, b.pack, prep.density) ?? l.pieces })} />}</td>
          <td>{l && <input type="number" min="0" step="1" aria-label={`pieces ${b.brand}`} style={{ width: 100 }} value={l.pieces} onChange={(e) => set(b.id, { pieces: e.target.value, kg: kgFromPieces(e.target.value, b.pack, prep.density) ?? l.kg })} />}</td></tr>); })}</tbody></table></div>
  );
}
const chosen = (prep, lines) => prep.brands.filter((b) => lines[b.id]).map((b) => ({ brand_id: b.id, kg: num(lines[b.id].kg), pieces: num(lines[b.id].pieces) }));
const Same = ({ value, onChange }) => <label style={{ display: "block", margin: "10px 0" }}><input type="checkbox" checked={value} onChange={(e) => onChange(e.target.checked)} /> These brands have the same colour, fragrance and strength as the bulk (VP brands that differ need their own bulk)</label>;

export function PlanBulk({ start = {}, onClose }) {
  const [forms, setForms] = useState(null); const [machines, setMachines] = useState([]); const [prep, setPrep] = useState(null); const [lines, setLines] = useState({}); const [same, setSame] = useState(false); const [busy, setBusy] = useState(false);
  const [f, setF] = useState({ formula: "", date: today(), floor: "ground", machine: "", kg: "", kind: "other", no: null, ...start });
  const set = (p) => setF((x) => ({ ...x, ...p }));
  useEffect(() => { rpc("prod_formula_list").then((r) => setForms(r.ok ? r.data.filter((x) => x.kind === "generic").sort(byApproval) : [])); rpc("prod_machine_list").then((r) => r.ok && setMachines(r.data.filter((m) => m.active))); }, []);
  useEffect(() => { setLines({}); setSame(false); }, [f.formula]);
  useEffect(() => { let live = true; if (!f.formula || !f.date) { setPrep(null); return undefined; } rpc("prod_mother_prep", { p_formula: f.formula, p_date: f.date }).then((r) => live && setPrep(r.ok ? r.data : null)); return () => { live = false; }; }, [f.formula, f.date]);
  const no = f.no ?? prep?.next?.[f.kind] ?? "", kids = prep ? chosen(prep, lines) : [], d = division(f.kg, kids), machine = machines.find((m) => m.id === f.machine);
  const warns = prep ? motherWarnings({ batch_kg: f.kg, machine, status: "planned", children: kids.map((k) => ({ ...k, status: "planned" })) }, null) : [];
  if (prep && prep.shelf_months == null) warns.push("The approved shelf life is not set on this formula: the expiry follows the last batch of each brand, or 24 months");
  const needSame = prep?.firm_id === "VP" && kids.length > 1;
  const ok = prep && Number(f.kg) > 0 && no.trim() && kids.length > 0 && kids.every((k) => k.kg > 0) && (!needSame || same);
  const save = async () => {
    setBusy(true);
    const r = await rpc("prod_mother_save", { p_date: f.date, p_floor: f.floor, p_formula: f.formula, p_kg: Number(f.kg), p_kind: f.kind, p_batch_no: no.trim(), p_machine: f.machine || null, p_children: kids, p_same: same });
    setBusy(false); if (r.ok) onClose(r.data.plan_id);
  };
  return (
    <Modal title="Plan a bulk batch" onClose={() => onClose()} xl actions={<><button className="btn-ghost" onClick={() => onClose()}>Cancel</button><button className="btn-primary" disabled={!ok || busy} onClick={save}>{busy ? "Saving…" : "Plan this bulk"}</button></>}>
      {forms === null ? <Empty>Loading…</Empty> : forms.length === 0 ? <Empty>No generic formula yet. An owner uploads it under Generic formulas.</Empty> : <>
        <Field label="Generic formula"><select className="inp" style={FULL} value={f.formula} onChange={(e) => set({ formula: e.target.value, no: null })}><option value="">Choose…</option>{forms.map((x) => <option key={x.id} value={x.id}>{x.approval_no} · {x.name}</option>)}</select></Field>
        {prep && <>
          <div style={{ display: "grid", gap: 10, gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))" }}>
            <Field label="Date"><input className="inp" style={FULL} type="date" value={f.date} onChange={(e) => set({ date: e.target.value })} /></Field>
            <Field label="Filled into"><select className="inp" style={FULL} value={f.kind} onChange={(e) => set({ kind: e.target.value, no: null })}>{Object.entries(KINDS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
            <Field label="Bulk number" hint="Next number, worked out. Type over it to change."><input className="inp" style={FULL} value={no} onChange={(e) => set({ no: e.target.value })} /></Field>
            <Field label="Bulk to make (kg)"><input className="inp" style={FULL} type="number" min="0" value={f.kg} onChange={(e) => set({ kg: e.target.value })} /></Field>
            <Field label="Floor"><select className="inp" style={FULL} value={f.floor} onChange={(e) => set({ floor: e.target.value, machine: "" })}>{Object.entries(FLOORS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
            <Field label="Machine (optional)"><select className="inp" style={FULL} value={f.machine} onChange={(e) => set({ machine: e.target.value })}><option value="">—</option>{machines.filter((m) => m.floor === f.floor).map((m) => <option key={m.id} value={m.id}>{m.name}{m.capacity_kg ? ` · ${m.capacity_kg} kg` : ""}</option>)}</select></Field></div>
          <h4 style={{ margin: "14px 0 4px" }}>Divide into brands</h4>
          {prep.brands.length === 0 ? <Empty>No brand is confirmed under {prep.approval_no} yet. An owner confirms them under Generic formulas.</Empty> : <BrandLines prep={prep} lines={lines} setLines={setLines} />}
          {Number(f.kg) > 0 && kids.length > 0 && <p style={{ margin: "8px 0" }}>Brands <b>{d.used} kg</b> of {Number(f.kg)} kg{d.over ? "" : <> · not divided yet <b>{d.left} kg</b></>} <span className="small-muted">You can add more brands later.</span></p>}
          {needSame && <Same value={same} onChange={setSame} />}
          <Warn list={warns} /></>}
      </>}
    </Modal>
  );
}

export function BulkSheet({ id, onClose }) {
  const { isOwner } = useData();
  const [m, setM] = useState(null); const [dlg, setDlg] = useState(null); const [y, setY] = useState(null); const [dr, setDr] = useState({}); const [busy, setBusy] = useState(false);
  const load = useCallback(async () => { const r = await rpc("prod_mother_open", { p_plan: id }); if (!r.ok) { onClose(); return; } setM(r.data); setY({ samples: r.data.samples_kg, loss: r.data.loss_kg, note: r.data.balance_note || "" }); }, [id]); // eslint-disable-line
  useEffect(() => { load(); }, [load]); const lots = useLots(!!m?.can_dispense);
  if (!m) return <Modal title="Opening…" onClose={onClose}><Empty>Loading…</Empty></Modal>;
  const act = async (name, args, msg) => { setBusy(true); const r = await run(supabase.rpc(name, args), msg); setBusy(false); if (r.ok) await load(); return r.ok; };
  const kids = m.children.filter((c) => c.status !== "cancelled"), gone = m.children.filter((c) => c.status === "cancelled"), d = division(m.batch_kg, kids);
  const live = yieldOf({ ...m, samples_kg: y.samples, loss_kg: y.loss }), warns = m.status === "cancelled" ? [] : motherWarnings(m, qcState(m.qc)), waiting = kids.filter((c) => c.status === "planned");
  const cancelKid = async (c) => { const t = window.prompt(`Why cancel ${c.batch_no} (${c.product})?`); if (t?.trim()) act("prod_child_cancel", { p_child: c.id, p_reason: t }, "Cancelled"); };
  const tick = async (c, e, kind, done) => {
    let reason = null; if (!done) { reason = window.prompt(`Why take the tick back for ${e.ingredient}?`); if (!reason?.trim()) return; }
    const x = dr[c.id + e.sr] || {}; act("prod_child_check", { p_child: c.id, p_sr: e.sr, p_kind: kind, p_done: done, p_kg: kind === "dispensed" && done ? num(x.kg) : null, p_lot: kind === "dispensed" && done ? x.lot || null : null, p_reason: reason });
  };
  const draft = (c, e, p) => setDr((x) => ({ ...x, [c.id + e.sr]: { ...(x[c.id + e.sr] || {}), ...p } }));
  const saveYield = (close) => act("prod_mother_close", { p_plan: id, p_samples: num(y.samples), p_loss: num(y.loss), p_note: y.note || null, p_close: close }, close ? "Bulk closed" : "Saved");
  const reopen = async () => { const t = window.prompt("Why open this bulk again?"); if (t?.trim()) act("prod_mother_reopen", { p_plan: id, p_reason: t }, "Opened again"); };
  return (
    <Modal title={`${m.batch_no} · ${m.name}`} onClose={onClose} xl actions={<button className="btn-ghost" onClick={onClose}>Close</button>}>
      <p style={{ margin: "0 0 8px" }}><Firm id={m.firm_id} /> {m.approval_no} · {KINDS[m.kind]} · planned {m.plan_date} · {FLOORS[m.floor]}{m.machine ? ` · ${m.machine.name}` : ""} · <b>{m.closed_at ? `Closed by ${m.closed_by}` : STATUS[m.status]}</b>
        <br />Bulk planned <b>{m.batch_kg} kg</b>{m.actual_kg != null ? <> · made <b>{m.actual_kg} kg</b> on {when(m.finished_at)}</> : null} · Bulk QC <Qc q={m.qc} />{m.status !== "done" && <span className="small-muted"> goes to QC when the bulk is finished</span>}</p>
      <Warn list={warns} />
      <h4 style={{ margin: "12px 0 6px" }}>Brands from this bulk ({kids.length})</h4>
      {kids.length === 0 ? <Empty>No brands.</Empty> : <div className="table-wrap"><table className="tbl"><thead><tr><th>Batch</th><th>Brand</th><th>Mfg / Exp</th><th>Planned</th><th>Filled</th><th>QC</th><th></th></tr></thead>
        <tbody>{kids.map((c) => <tr key={c.id}><td style={{ whiteSpace: "nowrap" }}><b>{c.batch_no}</b></td><td>{c.product}{c.party && <div className="small-muted">{c.party}</div>}</td><td style={{ whiteSpace: "nowrap" }}>{fmtM(c.mfg)} – {fmtM(c.exp)}</td>
          <td style={{ whiteSpace: "nowrap" }}>{c.kg} kg{c.status === "planned" && c.pieces ? ` · ${c.pieces} pcs` : ""}{c.bulk_need != null && c.bulk_need !== c.kg && <div className="small-muted">take {c.bulk_need} kg of bulk</div>}</td>
          <td>{c.status === "filled" ? <>✅ {c.bulk_kg} kg bulk · <b>{c.pieces} pcs</b><div className="small-muted">{c.filled_by} · {when(c.filled_at)}{c.note ? ` · ${c.note}` : ""}</div></> : <span className="small-muted">Not yet</span>}</td><td><Qc q={c.qc} /></td>
          <td style={{ whiteSpace: "nowrap" }}>{c.status === "planned" && m.can_fill && <button className="btn-primary sm" disabled={busy} onClick={() => setDlg({ t: "fill", c })}>Record filling</button>}
            {c.status === "filled" && isOwner && m.can_fill && <button className="fx-mini" onClick={() => setDlg({ t: "fill", c })}>Correct</button>}
            {c.status === "planned" && m.can_plan && <> <button className="fx-mini" disabled={busy} onClick={() => setDlg({ t: "change", c })}>Change</button> <button className="fx-mini" disabled={busy} onClick={() => cancelKid(c)}>Cancel</button></>}</td></tr>)}</tbody></table></div>}
      {m.actual_kg == null && <p style={{ margin: "8px 0" }}>Brands <b>{d.used} kg</b> of {m.batch_kg} kg{!d.over && <> · not divided yet <b>{d.left} kg</b></>}</p>}
      {m.can_plan && <button className="btn-ghost" style={{ marginTop: 6 }} onClick={() => setDlg({ t: "add" })}>＋ Add a brand</button>}

      {kids.filter((c) => c.extras.length).map((c) => <div key={c.id} style={{ marginTop: 14 }}><h4 style={{ margin: "0 0 4px" }}>Last step for {c.batch_no} · {c.product}</h4>
        <div className="small-muted" style={{ marginBottom: 6 }}>Added only to the bulk taken for this brand.</div>
        <div className="table-wrap"><table className="tbl"><thead><tr><th>Ingredient</th><th>BOM code</th><th>Required (kg)</th><th>Dispensed (store)</th><th>Added</th></tr></thead>
          <tbody>{c.extras.map((e) => { const x = dr[c.id + e.sr] || {}, open = c.status === "planned"; return <tr key={e.sr}><td>{e.ingredient}</td><td className="small-muted">{e.rm_id}</td><td><b>{e.kg ?? "—"}</b></td>
            <td>{e.dispensed_at ? <>✅ <b>{e.dispensed_by}</b> · {when(e.dispensed_at)}{e.dispensed_kg != null ? ` · ${e.dispensed_kg} kg` : ""}{e.lot ? ` · lot ${e.lot}` : ""}{open && m.can_dispense && !e.added_at && <> <button className="fx-mini" onClick={() => tick(c, e, "dispensed", false)}>Undo</button></>}</>
              : open && m.can_dispense ? <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}><input type="number" step="0.0001" placeholder="kg (optional)" style={{ width: 110 }} value={x.kg ?? ""} onChange={(ev) => draft(c, e, { kg: ev.target.value })} /><LotInput name={e.ingredient} lots={lots} value={x.lot} onChange={(v) => draft(c, e, { lot: v })} /><button className="btn-primary sm" disabled={busy} onClick={() => tick(c, e, "dispensed", true)}>Dispensed</button></div> : <span className="small-muted">Not yet</span>}</td>
            <td>{e.added_at ? <>✅ <b>{e.added_by}</b> · {when(e.added_at)}{open && m.can_add && <> <button className="fx-mini" onClick={() => tick(c, e, "added", false)}>Undo</button></>}</> : open && m.can_add ? <button className="btn-primary sm" disabled={busy || !e.dispensed_at} title={e.dispensed_at ? "" : "The store has not dispensed this yet"} onClick={() => tick(c, e, "added", true)}>Added</button> : <span className="small-muted">{m.status === "done" ? "Not yet" : "After the bulk is finished"}</span>}</td></tr>; })}</tbody></table></div></div>)}

      {live && <div style={{ marginTop: 16, padding: 12, border: "1px solid #cbd5e1", borderRadius: 8 }}><h4 style={{ margin: "0 0 6px" }}>Where the bulk went</h4>
        <p style={{ margin: "0 0 8px" }}>Made <b>{live.made} kg</b> = filled <b>{live.filled}</b> + samples <b>{live.samples}</b> + loss <b>{live.loss}</b> + balance <b style={live.balance < 0 ? { color: "crimson" } : undefined}>{live.balance} kg</b>{live.pct != null && <span className="small-muted"> · {live.pct}% filled</span>}</p>
        {m.can_fill ? <><div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "flex-end" }}>
          <Field label="Samples (kg)"><input className="inp" type="number" min="0" step="0.001" style={{ width: 110 }} value={y.samples} onChange={(e) => setY({ ...y, samples: e.target.value })} /></Field>
          <Field label="Loss (kg)"><input className="inp" type="number" min="0" step="0.001" style={{ width: 110 }} value={y.loss} onChange={(e) => setY({ ...y, loss: e.target.value })} /></Field>
          <div style={{ flex: 1, minWidth: 220 }}><Field label="Where is the balance, or why?"><input className="inp" style={FULL} value={y.note} onChange={(e) => setY({ ...y, note: e.target.value })} /></Field></div></div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}><button className="btn-ghost" disabled={busy || y.samples === "" || y.loss === ""} onClick={() => saveYield(false)}>Save figures</button>
            <button className="btn-primary" disabled={busy || y.samples === "" || y.loss === "" || waiting.length > 0 || (live.balance !== 0 && !y.note.trim())} onClick={() => saveYield(true)}>Close this bulk</button>
            <span className="small-muted">{waiting.length > 0 ? `Waiting for filling: ${waiting.map((c) => c.batch_no).join(", ")}` : live.balance !== 0 && !y.note.trim() ? "Write where the balance is to close it" : ""}</span></div></>
          : m.balance_note && <div className="small-muted">Balance: {m.balance_note}</div>}
        {m.closed_at && isOwner && <button className="btn-ghost" style={{ marginTop: 6 }} onClick={reopen}>Open again</button>}</div>}
      {gone.length > 0 && <details style={{ marginTop: 12 }}><summary>Cancelled brands ({gone.length})</summary>{gone.map((c) => <div key={c.id} className="small-muted">{c.batch_no} · {c.product} · {c.cancel_reason}</div>)}</details>}
      {dlg?.t === "fill" && <FillForm c={dlg.c} m={m} onClose={() => setDlg(null)} onSave={async (a) => { if (await act("prod_child_fill", { p_child: dlg.c.id, ...a }, `${dlg.c.batch_no} saved. It is now in QC Release`)) setDlg(null); }} />}
      {dlg?.t === "change" && <ChangeForm c={dlg.c} density={m.density} onClose={() => setDlg(null)} onSave={async (a) => { if (await act("prod_child_change", { p_child: dlg.c.id, ...a }, "Saved")) setDlg(null); }} />}
      {dlg?.t === "add" && <AddBrands m={m} onClose={() => setDlg(null)} onSave={async (a) => { if (await act("prod_child_add", { p_plan: id, ...a }, "Added")) setDlg(null); }} />}
    </Modal>
  );
}

function FillForm({ c, m, onClose, onSave }) {
  const again = c.status === "filled", missing = c.extras.filter((e) => !e.added_at).length;
  const [f, setF] = useState({ kg: again ? c.bulk_kg : c.bulk_need ?? "", pieces: again ? c.pieces : "", note: "" }); const [busy, setBusy] = useState(false);
  const need = again || missing > 0, about = piecesFromKg(f.kg, c.pack, m.density);
  return (
    <Modal title={`${again ? "Correct" : "Record"} filling: ${c.batch_no} · ${c.product}`} onClose={onClose} actions={<><button className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy || !(Number(f.kg) > 0) || !(Number(f.pieces) > 0) || (need && !f.note.trim())} onClick={async () => { setBusy(true); await onSave({ p_bulk_kg: Number(f.kg), p_pieces: Math.round(Number(f.pieces)), p_note: f.note || null }); setBusy(false); }}>Save</button></>}>
      <Field label="Bulk taken for this brand (kg)" hint={c.bulk_need != null ? `Planned: ${c.bulk_need} kg` : `Planned finished quantity: ${c.kg} kg`}><input className="inp" type="number" min="0" step="0.001" style={{ width: 160 }} value={f.kg} onChange={(e) => setF({ ...f, kg: e.target.value })} /></Field>
      <Field label="Good pieces filled" hint={about ? `${f.kg} kg is about ${about} pieces of ${c.pack}` : ""}><input className="inp" type="number" min="0" step="1" style={{ width: 160 }} value={f.pieces} onChange={(e) => setF({ ...f, pieces: e.target.value })} /></Field>
      {missing > 0 && <div style={{ color: "#b45309", marginBottom: 6 }}>⚠ {missing} last-step ingredient{missing > 1 ? "s are" : " is"} not ticked as added.</div>}
      <Field label={again ? "Reason for the correction" : missing ? "Reason" : "Remark (optional)"}><input className="inp" style={FULL} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
    </Modal>
  );
}

function ChangeForm({ c, density, onClose, onSave }) {
  const [f, setF] = useState({ kg: c.kg, pieces: c.pieces ?? "" }); const [busy, setBusy] = useState(false);
  return (
    <Modal title={`${c.batch_no} · ${c.product}`} onClose={onClose} actions={<><button className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy || !(Number(f.kg) > 0)} onClick={async () => { setBusy(true); await onSave({ p_kg: Number(f.kg), p_pieces: num(f.pieces) }); setBusy(false); }}>Save</button></>}>
      <Field label="Planned kg"><input className="inp" type="number" min="0" step="0.001" style={{ width: 160 }} value={f.kg} onChange={(e) => setF({ kg: e.target.value, pieces: piecesFromKg(e.target.value, c.pack, density) ?? f.pieces })} /></Field>
      <Field label="Planned pieces"><input className="inp" type="number" min="0" step="1" style={{ width: 160 }} value={f.pieces} onChange={(e) => setF({ pieces: e.target.value, kg: kgFromPieces(e.target.value, c.pack, density) ?? f.kg })} /></Field>
    </Modal>
  );
}

function AddBrands({ m, onClose, onSave }) {
  const [prep, setPrep] = useState(null); const [lines, setLines] = useState({}); const [same, setSame] = useState(false); const [busy, setBusy] = useState(false);
  useEffect(() => { rpc("prod_mother_prep", { p_formula: m.formula_id, p_date: m.plan_date }).then((r) => (r.ok ? setPrep(r.data) : onClose())); }, []); // eslint-disable-line
  const kids = prep ? chosen(prep, lines) : [], vp = m.firm_id === "VP";
  return (
    <Modal title={`Add brands to ${m.batch_no}`} onClose={onClose} wide actions={<><button className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy || !kids.length || kids.some((k) => !(k.kg > 0)) || (vp && !same)} onClick={async () => { setBusy(true); await onSave({ p_children: kids, p_same: same }); setBusy(false); }}>Add</button></>}>
      {!prep ? <Empty>Loading…</Empty> : <BrandLines prep={prep} lines={lines} setLines={setLines} />}
      {vp && <Same value={same} onChange={setSame} />}
    </Modal>
  );
}
