import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { groupOf, groupCounts, PACK_GROUPS } from "../lib/packGroup";
import PackGroupTabs from "../components/PackGroupTabs";
import { supabase } from "../supabase";
import { useData, run, toast } from "../lib/data";
import { Modal, Field, Empty, useConfirm } from "../components/ui";
import { REASONS, summarise, rowVariance, downtimeByReason, hm, packReconcile, summarisePack } from "../lib/prodReport";
import { parseRows, parseText, checkFormula, normName } from "../lib/prodFormula";
import { phState, tickProgress, checkFinish, recordHtml } from "../lib/prodBatch";
import { nextPhaseId, groupLines, checkPhases, carryForward, phaseOf, assign, portionsOf, setSplit, leftToSplit } from "../lib/prodPhases";
import { tbcCount, tbcParts, runs, moveStep, checkSteps, sopHtml } from "../lib/prodSop";
import { downloadCsv } from "../lib/csv";
import { buildProducts, findProduct, baseProduct, productKey } from "../lib/prodProduct";
import { formulaLabel } from "../lib/prodGeneric";
import GenericFormulas from "./ProdGeneric";
import BulkBatches, { BulkSheet, PlanBulk } from "./ProdMother";
import BatchLog from "./ProdLog";
import { LotInput, useLots } from "./ProdTrace";
import { rmKey, autoLink, suggest, rmLabel, sameMap, visibleRms, dupGroups, similarTo, isJunkRm } from "../lib/rmMatch";

// Production: formulas (Velite / Third-party), the day's plan, and the batch sheet the chemist works from.
// Formulas are kept per 100 kg. Only owners see the formula list; the chemist sees only what is planned for today, while access is on.
const FIT = { width: "100%", maxWidth: "100%", boxSizing: "border-box" };
const clip = (t) => (t.length > 70 ? t.slice(0, 68) + "…" : t);
const FLOORS = { ground: "Ground floor", first: "First floor", second: "Second floor" };
const rpc = (n, a) => run(supabase.rpc(n, a));
const today = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);

export default function Production() {
  const { isOwner, me } = useData();
  const planner = isOwner || !!me.production_plan_access, batch = isOwner || !!me.production_access, store = !!me.production_store_access;
  const tabs = [...((batch || store) ? [["today", isOwner ? "Today's batches" : "My batches"]] : []), ...(planner ? [["plan", "Plan"], ["bulk", "Bulk batches"], ["log", "Batch log"]] : []), ...((batch || planner) ? [["packing", "Packing"]] : []), ...((batch || planner) ? [["downtime", "Downtime"]] : []), ...(planner ? [["need", "Material needed"], ["actual", "Plan vs actual"]] : []), ...(planner ? [["generic", "Generic formulas"]] : []), ...(isOwner ? [["formulas", "Product formulas"], ["machines", "Machines"], ["access", "Access & audit"]] : [])];
  const [tab0, setTab] = useState(null); const tab = tabs.some(([k]) => k === tab0) ? tab0 : tabs[0]?.[0];
  return (
    <div>
      <h2>🏭 Production</h2>
      <div className="subtabs" style={{ display: "flex", gap: 6, margin: "8px 0 14px", flexWrap: "wrap" }}>
        {tabs.map(([k, l]) => <button key={k} className={tab === k ? "btn-primary" : "btn-ghost"} onClick={() => setTab(k)}>{l}</button>)}
      </div>
      {tab === "today" && <Today />}
      {tab === "plan" && planner && <Plan />}
      {tab === "packing" && <Packing planner={planner} batch={batch} />}
      {tab === "downtime" && <Downtime />}
      {tab === "need" && planner && <Need />}
      {tab === "actual" && planner && <Actual />}
      {tab === "bulk" && planner && <BulkBatches />}
      {tab === "log" && planner && <BatchLog />}
      {tab === "generic" && planner && <GenericFormulas />}
      {tab === "formulas" && isOwner && <Formulas />}
      {tab === "machines" && isOwner && <Machines />}
      {tab === "access" && isOwner && <Access />}
    </div>
  );
}

function Today() {
  const { isOwner } = useData();
  const [day, setDay] = useState(today()); const [rows, setRows] = useState(null); const [open, setOpen] = useState(null); const [assign, setAssign] = useState(null); const [bulk, setBulk] = useState(null);
  const load = useCallback(async () => { const r = isOwner ? await rpc("prod_plan_list", { p_date: day }) : await rpc("prod_my_list"); setRows(r.ok ? r.data : []); }, [day, isOwner]);
  useEffect(() => { load(); }, [load]);
  const extend = async (p) => { const r = await run(supabase.rpc("prod_assign_extend", { p_plan: p.id, p_days: 1 }), "Extended by one day"); if (r.ok) load(); };
  return (
    <div>
      {isOwner && <div style={{ marginBottom: 10 }}><input type="date" value={day} onChange={(e) => setDay(e.target.value)} /></div>}
      {rows === null ? <Empty>Loading…</Empty> : rows.length === 0 ? <Empty>{isOwner ? "No batch is planned for this day." : "No batch is open for you right now."}</Empty> : (
        <div className="table-wrap"><table className="tbl"><thead><tr><th>Floor</th><th>Product</th><th>Batch kg</th><th>Batch no.</th>{!isOwner && <th>Planned for</th>}<th>Status</th>{isOwner && <th>Chemist · period</th>}<th>Dispensed</th><th>Added</th>{isOwner && <th>Final pH</th>}<th></th></tr></thead>
          <tbody>{rows.map((p) => <tr key={p.id}><td>{FLOORS[p.floor]}</td><td>{p.name}{p.kind === "third_party" ? <span className="small-muted"> · {p.party_name}</span> : null}</td><td>{p.batch_kg}</td><td>{p.batch_no || "—"}</td>{!isOwner && <td>{p.plan_date}</td>}<td>{p.status.replace("_", " ")}</td>
            {isOwner && <td>{p.operator_name ? <>{p.operator_name}<div className="small-muted">{p.visible_from} → {p.visible_to}{p.store_visible ? "" : " · hidden from store"}</div></> : <span className="small-muted">Not assigned{p.store_visible ? "" : " · hidden from store"}</span>}</td>}
            <td>{p.dispensed}/{p.total}</td><td>{p.added}/{p.total}</td>
            {isOwner && <td>{p.final_ph != null ? <span style={p.ph_out ? { color: "#b45309", fontWeight: 700 } : undefined}>{p.final_ph}{p.ph_out ? " ⚠ out of range" : ""}</span> : "—"}</td>}
            <td style={{ whiteSpace: "nowrap" }}>{p.status !== "cancelled" && <button className="fx-mini" onClick={() => setOpen(p.id)}>Open</button>}{p.kind === "generic" && p.status !== "cancelled" && <> <button className="fx-mini" onClick={() => setBulk(p.id)}>Brands</button></>}
              {isOwner && ["planned", "in_progress"].includes(p.status) && <> <button className="fx-mini" onClick={() => setAssign(p)}>Assign</button></>}
              {isOwner && p.operator_name && (["planned", "in_progress"].includes(p.status) || (p.kind === "generic" && p.status === "done")) && <> <button className="fx-mini" onClick={() => extend(p)}>+1 day</button></>}</td></tr>)}</tbody></table></div>)}
      {open && <BatchSheet id={open} onClose={() => { setOpen(null); load(); }} />}
      {bulk && <BulkSheet id={bulk} onClose={() => { setBulk(null); load(); }} />}
      {assign && <AssignDialog p={assign} onClose={(done) => { setAssign(null); if (done) load(); }} />}
    </div>
  );
}

// Owners: who works on this batch, for which dates, and whether the store sees it.
function AssignDialog({ p, onClose }) {
  const [people, setPeople] = useState(null);
  const [f, setF] = useState({ who: "", from: p.visible_from || today(), to: p.visible_to || today(), store: p.store_visible !== false }); const [busy, setBusy] = useState(false);
  useEffect(() => { rpc("prod_access_list").then((r) => { const on = r.ok ? r.data.filter((x) => x.on) : []; setPeople(on); const me = on.find((x) => x.full_name === p.operator_name); if (me) setF((x) => ({ ...x, who: me.id })); }); }, []); // eslint-disable-line
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const save = async () => {
    setBusy(true);
    const r = await run(supabase.rpc("prod_assign", { p_plan: p.id, p_operator: f.who || null, p_from: f.who ? f.from : null, p_to: f.who ? f.to : null, p_store: f.store }), "Saved");
    setBusy(false); if (r.ok) onClose(true);
  };
  const current = people && p.operator_name && !people.some((x) => x.full_name === p.operator_name);
  return (
    <Modal title={`Assign — ${p.name} · ${p.batch_kg} kg`} onClose={() => onClose(false)} actions={<><button className="btn-ghost" onClick={() => onClose(false)}>Cancel</button><button className="btn-primary" disabled={busy || (f.who && (!f.from || !f.to))} onClick={save}>Save</button></>}>
      {people === null ? <Empty>Loading…</Empty> : <div style={{ display: "grid", gap: 10 }}>
        <Field label="Chemist (works on this batch)">
          <select style={FIT} value={f.who} onChange={(e) => set("who", e.target.value)}>
            <option value="">— nobody —</option>
            {people.map((x) => <option key={x.id} value={x.id}>{x.full_name}</option>)}
          </select>
          {current && <div className="small-muted">{p.operator_name} no longer has Batches access (Access & audit).</div>}
        </Field>
        {f.who && <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          <Field label="Can see it from"><input type="date" value={f.from} onChange={(e) => set("from", e.target.value)} /></Field>
          <Field label="until (including)"><input type="date" value={f.to} onChange={(e) => set("to", e.target.value)} /></Field>
        </div>}
        <label><input type="checkbox" checked={f.store} onChange={(e) => set("store", e.target.checked)} /> Store people can see this batch (from its planned date, {p.plan_date}) and tick “Dispensed”</label>
        <p className="small-muted">The chemist sees the batch only inside this period. After it ends it disappears from her screen; use “+1 day” on the list to extend. A new assignment sends her a notification, and the store people too when it becomes visible to them.</p>
      </div>}
    </Modal>
  );
}

const hhmm = (t) => new Date(t).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: false });

// The batch sheet. The store ticks "Dispensed" (optional weight and lot), the chemist ticks "Added", writes notes and finishes the batch with the final readings.
function BatchSheet({ id, onClose }) {
  const { me } = useData();
  const [b, setB] = useState(null); const [dr, setDr] = useState({}); const [note, setNote] = useState(""); const [fin, setFin] = useState(false); const [bulk, setBulk] = useState(false);
  const load = useCallback(async () => { const r = await rpc("prod_sheet_open", { p_plan: id }); if (!r.ok) { onClose(); return; } setB(r.data); }, [id]); // eslint-disable-line
  useEffect(() => { load(); }, [load]); const lots = useLots(!!b?.can_dispense);
  if (!b) return <Modal title="Opening…" onClose={onClose}><Empty>Loading…</Empty></Modal>;
  const tp = tickProgress(b.lines); const ph = phState(b.final_ph, b.ph_min, b.ph_max);
  const setD = (sr, k, v) => setDr((t) => ({ ...t, [sr]: { ...(t[sr] || {}), [k]: v } }));
  const tick = async (l, kind, done) => {
    let reason = null;
    if (!done) { reason = window.prompt(`Why take the tick back for ${l.ingredient}?`); if (!reason || !reason.trim()) return; }
    const d = dr[l.sr] || {};
    const r = await rpc("prod_check_set", { p_plan: id, p_sr: l.sr, p_kind: kind, p_done: done, p_kg: kind === "dispensed" && done && d.kg !== undefined && d.kg !== "" ? Number(d.kg) : null, p_lot: kind === "dispensed" && done ? (d.lot || null) : null, p_reason: reason });
    if (r.ok) load();
  };
  const tickPart = async (l, phase, done) => {
    let reason = null;
    if (!done) { reason = window.prompt(`Why take the tick back for ${l.ingredient} in phase ${phase}?`); if (!reason || !reason.trim()) return; }
    const r = await rpc("prod_part_tick", { p_plan: id, p_sr: l.sr, p_phase: phase, p_done: done, p_reason: reason });
    if (r.ok) load();
  };
  const tickStep = async (n, done) => { const r = await rpc("prod_sop_tick", { p_plan: id, p_step: n, p_done: done }); if (r.ok) load(); };
  const start = async () => { const r = await rpc("prod_plan_status", { p_plan: id, p_status: "in_progress" }); if (r.ok) load(); };
  const addNote = async () => { const r = await rpc("prod_note_add", { p_plan: id, p_text: note }); if (r.ok) { setNote(""); load(); } };
  const printIt = () => { const w = window.open("", "_blank"); if (!w) { toast("Allow pop-ups to print the record", "err"); return; } w.document.write(recordHtml(b)); w.document.close(); w.focus(); setTimeout(() => w.print(), 300); };
  const wm = (me?.full_name || "") + " · " + new Date().toLocaleDateString();
  const dis = { minHeight: 40, minWidth: 110, fontSize: 15 };
  return (
    <Modal title={`${b.name} — ${b.batch_kg} kg${b.batch_no ? " · " + b.batch_no : ""}`} onClose={onClose} xl cls="prod-sheet">
      <div style={{ position: "relative", userSelect: "none" }} onCopy={(e) => e.preventDefault()} onContextMenu={(e) => e.preventDefault()}>
        <style>{`@media print{.prod-sheet{display:none!important}} .prod-split{display:grid;gap:14px;grid-template-columns:minmax(0,1fr)}@media(min-width:1100px){.prod-split.has-sop{grid-template-columns:minmax(0,3fr) minmax(300px,2fr)}} .prod-wm{position:absolute;inset:0;pointer-events:none;opacity:.07;font-size:28px;transform:rotate(-20deg);display:flex;flex-wrap:wrap;gap:60px;overflow:hidden}`}</style>
        <div className="prod-wm" aria-hidden>{Array.from({ length: 24 }).map((_, i) => <span key={i}>{wm}</span>)}</div>
        <p className="small-muted">{FLOORS[b.floor]} · formula version {b.version} · {b.kind === "third_party" ? "Third-party: " + b.party_name : b.kind === "generic" ? "Generic formula" : "Velite"} · planned {b.plan_date} · Weigh in total {b.weigh_total} kg to make {b.batch_kg} kg{b.weigh_total > b.batch_kg ? " (extra is water lost by evaporation)" : ""}{b.operator_name ? ` · chemist ${b.operator_name}` : ""}</p>
        <p><b>Dispensed {tp.dispensed} of {tp.total}</b> · <b>Added {tp.added} of {tp.total}</b>{b.status === "done" && <> · <b>Finished</b></>}</p>
        {b.status === "planned" && b.can_start && <div style={{ margin: "8px 0" }}><button className="btn-primary" style={dis} onClick={start}>Start this batch</button></div>}
        {b.status === "planned" && !b.can_start && <p className="small-muted">{b.can_dispense ? "Dispense the ingredients below; the chemist starts the batch." : "Waiting to start."}</p>}
        <div className={`prod-split${b.sop ? " has-sop" : ""}`}>
        <div className="table-wrap"><table className="tbl"><thead><tr><th>#</th><th>Ingredient</th><th>BOM code</th><th>Required (kg)</th><th>Dispensed (store)</th><th>Added to the batch</th></tr></thead>
          <tbody>{groupLines(b.lines, b.phases).map((g) => <Fragment key={g.id ?? "all"}>{g.name != null && <tr><td colSpan={6} style={{ background: "#eef2ff", fontWeight: 700 }}>{g.id ? `Phase ${g.id} — ` : ""}{g.name}{g.note ? <span className="small-muted" style={{ fontWeight: 400 }}> · {g.note}</span> : null}</td></tr>}{g.lines.map((l) => { const d = dr[l.sr] || {}; return <tr key={`${l.sr}-${g.id}`}><td>{l.sr}</td><td>{l.ingredient}{l.portion && <div className="small-muted">part of {l.total} kg in all</div>}</td><td className="small-muted">{l.rm_id || "—"}</td><td><b>{l.qty}</b></td>
            <td>{l.portion && !l.first ? <span className="small-muted">{l.dispensed_at ? "✅ dispensed with the first part" : "Not yet"}</span> : l.dispensed_at ? <div>✅ <b>{l.dispensed_by}</b> · {hhmm(l.dispensed_at)}{l.dispensed_kg != null ? ` · ${l.dispensed_kg} kg` : ""}{l.lot ? ` · lot ${l.lot}` : ""}{l.portion && <span className="small-muted"> · whole {l.total} kg</span>}{b.can_dispense && !l.added_at && !(l.parts || []).some((x) => x.added_at) && <> <button className="fx-mini" onClick={() => tick(l, "dispensed", false)}>Undo</button></>}</div>
              : b.can_dispense ? <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                <input type="number" step="0.001" placeholder="kg (optional)" style={{ width: 110 }} value={d.kg ?? ""} onChange={(e) => setD(l.sr, "kg", e.target.value)} />
                <LotInput name={l.ingredient} lots={lots} value={d.lot} onChange={(v) => setD(l.sr, "lot", v)} />
                <button className="btn-primary" style={dis} onClick={() => tick(l, "dispensed", true)}>{l.portion ? `Dispensed (${l.total} kg)` : "Dispensed"}</button></div> : <span className="small-muted">Not yet</span>}</td>
            <td>{l.added_at ? <div>✅ <b>{l.added_by}</b> · {hhmm(l.added_at)}{b.can_add && <> <button className="fx-mini" onClick={() => (l.portion ? tickPart(l, g.id, false) : tick(l, "added", false))}>Undo</button></>}</div>
              : b.can_add ? <button className="btn-primary" style={dis} disabled={!l.dispensed_at} title={l.dispensed_at ? "" : "The store has not dispensed this yet"} onClick={() => (l.portion ? tickPart(l, g.id, true) : tick(l, "added", true))}>Added</button> : <span className="small-muted">—</span>}</td></tr>; })}</Fragment>)}</tbody></table></div>
        {b.sop && <SopPanel sop={b.sop} phases={b.phases} canTick={b.can_add} onTick={tickStep} />}
        </div>
        {b.status === "done" && <div style={{ margin: "12px 0", padding: 10, border: "1px solid #ccc", borderRadius: 8 }}>
          <b>Finished{b.done_by_name ? ` by ${b.done_by_name}` : ""}{b.finished_at ? ` · ${hhmm(b.finished_at)}` : ""}</b>
          <div>Final pH <b style={ph === "out" ? { color: "#b45309" } : undefined}>{b.final_ph}</b>{ph === "out" && <span style={{ color: "#b45309", fontWeight: 700 }}> ⚠ outside the allowed range {b.ph_min} – {b.ph_max}</span>} · Room temperature {b.room_temp} °C · Humidity {b.humidity} %{b.batch_temp != null ? ` · Batch temperature ${b.batch_temp} °C` : ""}{b.actual_kg != null ? ` · Made ${b.actual_kg} kg` : ""}</div>
          {b.done_exceptions && <div style={{ color: "#b45309" }}>Finished with ingredients not ticked: {b.done_exceptions}</div>}
        </div>}
        {(b.status !== "planned" && (b.can_note || b.entries.length > 0)) && <>
          <h4 style={{ marginTop: 16 }}>Notes / observations</h4>
          {b.can_note && <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <input placeholder="What did you see? (colour, smell, foam, temperature, any problem…)" value={note} onChange={(e) => setNote(e.target.value)} style={{ flex: 1, minWidth: 240 }} />
            <button className="btn-ghost" disabled={!note.trim()} onClick={addNote}>Add note</button></div>}
          {b.entries.length > 0 && <ul className="small-muted" style={{ marginTop: 8 }}>{b.entries.filter((e) => e.entry.type === "note").map((e) => <li key={e.id}>{hhmm(e.at)} · {e.by_name} · {e.entry.text}</li>)}</ul>}
        </>}
        <div style={{ marginTop: 14, display: "flex", gap: 8, flexWrap: "wrap" }}>
          {b.status === "in_progress" && b.can_add && <button className="btn-primary" style={dis} onClick={() => setFin(true)}>Done — finish this batch</button>}
          {b.kind === "generic" && <button className={b.status === "done" ? "btn-primary" : "btn-ghost"} style={dis} onClick={() => setBulk(true)}>Brands from this bulk</button>}
          {b.owner && <button className="btn-ghost" onClick={printIt}>🖨 Print batch record</button>}
        </div>
      </div>
      {bulk && <BulkSheet id={id} onClose={() => { setBulk(false); load(); }} />}
      {fin && <FinishBatch b={b} missing={tp.missing} onClose={(done) => { setFin(false); if (done) load(); }} />}
    </Modal>
  );
}

// The approved SOP beside the formula. The chemist may tick each step (optional; finishing the batch never needs it).
function SopPanel({ sop, phases, canTick, onTick }) {
  const done = sop.steps.filter((s) => s.done_at).length;
  return (
    <div style={{ border: "1px solid #c7d2fe", borderRadius: 8, padding: 10, background: "#f8faff" }}>
      <b>SOP</b> <span className="small-muted">revision {sop.revision}{sop.approved_by ? ` · approved by ${sop.approved_by}` : ""} · {done} of {sop.steps.length} steps ticked{canTick ? " (ticking is optional)" : ""}</span>
      {runs(sop.steps, phases).map((r, i) => <div key={i} style={{ marginTop: 8 }}>
        {r.phase ? <div style={{ fontWeight: 700 }}>Phase {r.phase} — {r.name}</div> : <div style={{ fontWeight: 700 }}>General</div>}
        {r.steps.map((s) => <label key={s.n} style={{ display: "flex", gap: 8, alignItems: "flex-start", padding: "4px 0", fontSize: 15, opacity: s.done_at ? 0.6 : 1 }}>
          {canTick ? <input type="checkbox" style={{ width: 20, height: 20, marginTop: 2 }} checked={!!s.done_at} onChange={(e) => onTick(s.n, e.target.checked)} /> : <b>{s.n}.</b>}
          <span>{canTick && <b>{s.n}. </b>}{tbcParts(s.text).map((p, k) => p.tbc ? <mark key={k} style={{ background: "#fde68a" }}>{p.t}</mark> : <Fragment key={k}>{p.t}</Fragment>)}{s.done_at && <span className="small-muted"> ✓ {s.done_by}</span>}</span>
        </label>)}
      </div>)}
    </div>
  );
}

// Final readings. Room temperature, humidity and pH are needed; batch temperature and the actual kg are optional.
function FinishBatch({ b, missing, onClose }) {
  const [f, setF] = useState({ room: "", humidity: "", ph: "", batchTemp: "", actualKg: "", reason: "" }); const [busy, setBusy] = useState(false);
  const set = (k, v) => setF((x) => ({ ...x, [k]: v })); const live = phState(f.ph, b.ph_min, b.ph_max);
  const go = async () => {
    const c = checkFinish(f, missing, b.kind === "generic"); if (!c.ok) { toast(c.error, "err"); return; }
    if (!window.confirm("Finish this batch? It cannot be reopened by you.")) return;
    setBusy(true);
    const r = await rpc("prod_batch_done", { p_plan: b.id, p_room_temp: c.values.room, p_humidity: c.values.humidity, p_ph: c.values.ph, p_batch_temp: c.values.batchTemp, p_actual_kg: c.values.actualKg, p_reason: c.values.reason });
    setBusy(false);
    if (r.ok) { toast(r.data?.ph_out ? "Batch finished — the pH is outside the allowed range" : "Batch finished", r.data?.ph_out ? "err" : undefined); onClose(true); }
  };
  const num = (k, label, ph, req) => <Field label={label + (req ? " *" : " (optional)")}><input type="number" step="0.1" inputMode="decimal" placeholder={ph} style={{ ...FIT, minHeight: 40, fontSize: 16 }} value={f[k]} onChange={(e) => set(k, e.target.value)} /></Field>;
  return (
    <Modal title="Finish this batch — final readings" onClose={() => onClose(false)} actions={<><button className="btn-ghost" onClick={() => onClose(false)}>Cancel</button><button className="btn-primary" disabled={busy} onClick={go}>Done</button></>}>
      <div style={{ display: "grid", gap: 10 }}>
        {num("room", "Room temperature (°C)", "e.g. 24", true)}
        {num("humidity", "Humidity (%)", "e.g. 55", true)}
        {num("ph", "Final pH" + (b.ph_min != null ? ` (allowed ${b.ph_min} – ${b.ph_max})` : ""), "e.g. 5.6", true)}
        {live === "out" && <div style={{ color: "#b45309", fontWeight: 700 }}>⚠ This pH is outside the allowed range. You can still finish; Sangeeta will be told.</div>}
        {num("batchTemp", "Batch temperature (°C)", "", false)}
        {num("actualKg", "Actual quantity made (kg)", "", b.kind === "generic")}
        {b.kind === "generic" && <div className="small-muted">The brands are filled from this quantity. The bulk goes to QC Release when you finish.</div>}
        {missing > 0 && <Field label={`${missing} ingredient(s) are not ticked as dispensed and added. Why? *`}><textarea style={FIT} rows={2} value={f.reason} onChange={(e) => set("reason", e.target.value)} /></Field>}
      </div>
    </Modal>
  );
}

function Plan() {
  const [mode, setMode] = useState("day");
  return <div><div style={{ display: "flex", gap: 6, marginBottom: 10 }}><button className={mode === "day" ? "btn-primary" : "btn-ghost"} onClick={() => setMode("day")}>One day</button><button className={mode === "week" ? "btn-primary" : "btn-ghost"} onClick={() => setMode("week")}>Week ahead</button></div>{mode === "day" ? <PlanDay /> : <PlanWeek />}</div>;
}

const moveDate = async (what, id, current, rpcName, key) => {
  const d = window.prompt(`Move ${what} to which date? (YYYY-MM-DD)`, current); if (!d || d === current) return false;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) { toast("Type the date as YYYY-MM-DD", "err"); return false; }
  const r = await run(supabase.rpc(rpcName, { [key]: id, p_date: d }), "Moved to " + d); return r.ok;
};
const useLatest = async (id) => { const r = await run(supabase.rpc("prod_plan_use_latest", { p_plan: id }), "Now uses the latest formula version"); return r.ok; };

// Batch number from Batch Detail (issued before production starts). Search by number or product; picking one links it.
function BatchPick({ value, onPick, compact }) {
  const [q, setQ] = useState(""); const [res, setRes] = useState([]);
  useEffect(() => { if (q.trim().length < 2) { setRes([]); return; } const t = setTimeout(() => { supabase.rpc("prod_batch_search", { p_q: q.trim() }).then(({ data }) => setRes(data || [])); }, 300); return () => clearTimeout(t); }, [q]);
  if (value) return <span style={{ display: "inline-flex", gap: 6, alignItems: "center" }}><b>Batch {value.batch_no}</b><span className="small-muted">{value.product_name}{value.pack_size ? " · " + value.pack_size : ""}</span><button className="fx-mini" onClick={() => onPick(null)}>Change</button></span>;
  return (
    <span style={{ display: "inline-block", minWidth: compact ? 200 : 0, width: compact ? undefined : "100%" }}>
      <input placeholder="Batch number from Batch Detail…" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: "100%", boxSizing: "border-box" }} />
      {res.length > 0 && <select size={Math.min(6, res.length + 1)} style={{ width: "100%", boxSizing: "border-box" }} onChange={(e) => { const b = res.find((x) => x.id === e.target.value); if (b && !b.in_plan) { onPick(b); setQ(""); } else if (b) toast("This batch is already planned in Production", "err"); }}>
        <option value="" disabled>Choose a batch…</option>
        {res.map((b) => <option key={b.id} value={b.id}>{clip(`${b.batch_no} · ${b.product_name}${b.pack_size ? " · " + b.pack_size : ""}${b.mfg ? " · " + b.mfg : ""}${b.in_plan ? " (already planned)" : ""}`)}</option>)}
      </select>}
    </span>
  );
}

function PlanDay() {
  const [day, setDay] = useState(today()); const [rows, setRows] = useState(null); const [forms, setForms] = useState([]); const [bulk, setBulk] = useState(null); const [divide, setDivide] = useState(null); const [ask, dlg] = useConfirm();
  const [f, setF] = useState({ floor: "ground", formula: "", kg: "", batch: null, machine: "" }); const [machines, setMachines] = useState([]);
  const load = useCallback(async () => { const r = await rpc("prod_plan_list", { p_date: day }); setRows(r.ok ? r.data : []); }, [day]);
  useEffect(() => { load(); rpc("prod_formula_list").then((r) => r.ok && setForms(r.data)); rpc("prod_machine_list").then((r) => r.ok && setMachines(r.data.filter((m) => m.active))); }, [load]);
  const add = async () => { const r = await run(supabase.rpc("prod_plan_add", { p_date: day, p_floor: f.floor, p_formula: f.formula, p_kg: Number(f.kg), p_batch_no: null, p_hub_batch: f.batch?.id || null, p_machine: f.machine || null }), "Planned"); if (r.ok) { setF({ ...f, formula: "", kg: "", batch: null, machine: "" }); load(); } };
  const generic = forms.find((x) => x.id === f.formula)?.kind === "generic";
  const cancel = async (p) => { const reason = window.prompt("Reason for cancelling " + p.name + "?" + (p.kind === "generic" ? " Its brands are cancelled too." : "")); if (!reason) return; const r = await run(supabase.rpc("prod_plan_cancel", { p_plan: p.id, p_reason: reason }), "Cancelled"); if (r.ok) load(); };
  return (
    <div>{dlg}
      {bulk && <BulkSheet id={bulk} onClose={() => { setBulk(null); load(); }} />}
      {divide && <PlanBulk start={divide} onClose={(id) => { setDivide(null); if (id) { setF({ ...f, formula: "", kg: "", batch: null, machine: "" }); load(); setBulk(id); } }} />}
      <input type="date" value={day} onChange={(e) => setDay(e.target.value)} />
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "12px 0" }}>
        <select value={f.floor} onChange={(e) => setF({ ...f, floor: e.target.value, machine: "" })}>{Object.entries(FLOORS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <select value={f.formula} onChange={(e) => setF({ ...f, formula: e.target.value })}><option value="">Choose product…</option>{forms.map((x) => <option key={x.id} value={x.id}>{formulaLabel(x)}</option>)}</select>
        <select value={f.machine} onChange={(e) => setF({ ...f, machine: e.target.value })}><option value="">Machine (optional)</option>{machines.filter((m) => m.floor === f.floor).map((m) => <option key={m.id} value={m.id}>{m.name}{m.capacity_kg ? ` · ${m.capacity_kg} kg` : ""}</option>)}</select>
        <input type="number" placeholder="Batch kg" value={f.kg} onChange={(e) => setF({ ...f, kg: e.target.value })} style={{ width: 110 }} />
        {generic ? <button className="btn-primary" onClick={() => setDivide({ formula: f.formula, date: day, floor: f.floor, machine: f.machine, kg: f.kg })}>Divide into brands…</button> : <>
        <BatchPick compact value={f.batch} onPick={(b) => setF({ ...f, batch: b, kg: b && !f.kg && b.batch_size && /kg/i.test(b.batch_size_unit || "") ? String(b.batch_size) : f.kg })} />
        <button className="btn-primary" disabled={!f.formula || !(Number(f.kg) > 0)} onClick={add}>Add to plan</button></>}
      </div>
      {(() => { const fm = forms.find((x) => x.id === f.formula); return fm && !generic && f.batch && ![fm.name, ...(fm.brands || [])].some((n) => productKey(n) === productKey(baseProduct(f.batch.product_name))) ? <div className="rg-note amber" style={{ marginBottom: 8 }}>⚠ Batch {f.batch.batch_no} in Batch Detail is for “{f.batch.product_name}”, but the formula chosen is “{fm.name}”. Check before adding.</div> : null; })()}
      {rows === null ? <Empty>Loading…</Empty> : rows.length === 0 ? <Empty>Nothing planned for this day.</Empty> :
        <div className="table-wrap"><table className="tbl"><thead><tr><th>Floor</th><th>Product</th><th>kg</th><th>Batch no.</th><th>Machine</th><th>Status</th><th>Planned by</th><th></th></tr></thead>
          <tbody>{rows.map((p) => <tr key={p.id}><td>{FLOORS[p.floor]}</td><td>{p.name} <span className="small-muted">v{p.version}</span></td><td>{p.batch_kg}</td><td>{p.batch_no || "—"}</td><td>{p.machine || "—"}</td><td>{p.status.replace("_", " ")}{p.cancel_reason ? " — " + p.cancel_reason : ""}</td><td>{p.planned_by_name}</td>
            <td>{p.kind === "generic" && p.status !== "cancelled" && <button className="fx-mini" onClick={() => setBulk(p.id)}>Brands</button>} {p.status === "planned" && <button className="fx-mini" onClick={async () => { if (await moveDate("this batch", p.id, p.plan_date, "prod_plan_move", "p_plan")) load(); }}>Move</button>} {p.status === "planned" && p.latest_version > p.version && <button className="fx-mini" title="A newer formula version exists" onClick={async () => { if (window.confirm(`Use formula version ${p.latest_version} instead of ${p.version} for this batch?`) && await useLatest(p.id)) load(); }}>⚠ Use v{p.latest_version}</button>} {(p.status === "planned" || p.status === "in_progress") && <button className="fx-mini" onClick={() => cancel(p)}>Cancel</button>}</td></tr>)}</tbody></table></div>}
    </div>
  );
}

// Raw material needed for the batches planned in a date range, added up by BOM raw material (a duplicate marked as the same material counts as one).
function Need() {
  const [from, setFrom] = useState(today()); const [to, setTo] = useState(istDate(new Date(Date.now() + 6 * 86400e3))); const [all, setAll] = useState(false);
  const [data, setData] = useState(null); const [open, setOpen] = useState({}); const [q, setQ] = useState("");
  const load = useCallback(async () => { setData(null); const r = await rpc("prod_rm_need", { p_from: from, p_to: to, p_open_only: !all }); setData(r.ok ? r.data : { items: [], batches: 0, total_kg: 0 }); }, [from, to, all]);
  useEffect(() => { load(); }, [load]);
  const range = (n) => { setFrom(today()); setTo(istDate(new Date(Date.now() + n * 86400e3))); };
  const items = (data?.items || []).filter((x) => (x.name + " " + (x.rm_id || "")).toLowerCase().includes(q.toLowerCase()));
  const dn = (d) => new Date(d + "T12:00:00+05:30").toLocaleDateString([], { day: "numeric", month: "short" });
  const csv = () => downloadCsv(`raw-material-needed-${from}-to-${to}.csv`, [["BOM code", "Raw material", "Needed (kg)", "Batches"], ...items.map((x) => [x.rm_id || "not linked", x.name, x.kg, x.batches])]);
  return (
    <div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 8 }}>
        <label>From <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label>To <input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></label>
        <button className="btn-ghost" onClick={() => range(0)}>Today</button><button className="btn-ghost" onClick={() => range(6)}>Next 7 days</button><button className="btn-ghost" onClick={() => range(13)}>Next 14 days</button>
        <label><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> Include batches already done</label>
        <input placeholder="Search material…" value={q} onChange={(e) => setQ(e.target.value)} />
        <button className="btn-ghost" disabled={!items.length} onClick={csv}>Download for Excel</button>
      </div>
      {data === null ? <Empty>Loading…</Empty> : data.batches === 0 ? <Empty>No batches planned in these dates.</Empty> : <>
        <p className="small-muted">{data.batches} batch{data.batches === 1 ? "" : "es"} · {data.total_kg} kg of raw material in all · {(data.items || []).length} raw materials{all ? "" : " · batches already done are left out"}. Quantities are the formula version each batch was planned with.</p>
        <div className="table-wrap"><table className="tbl"><thead><tr><th>BOM code</th><th>Raw material</th><th className="r">Needed (kg)</th><th>Batches</th><th></th></tr></thead>
          <tbody>{items.map((x) => { const k = x.rm_id || x.name; return [
            <tr key={k}><td>{x.rm_id || <span style={{ color: "#b45309" }}>not linked</span>}</td><td>{x.name}</td><td className="r"><b>{x.kg}</b></td><td>{x.batches}</td><td><button className="fx-mini" onClick={() => setOpen((o) => ({ ...o, [k]: !o[k] }))}>{open[k] ? "Hide" : "Which batches"}</button></td></tr>,
            open[k] && <tr key={k + "u"}><td></td><td colSpan={4}>{x.uses.map((u, i) => <div key={i} className="small-muted">{dn(u.date)} · {u.product} · {u.batch_kg} kg batch · <b>{u.kg} kg</b>{u.status === "done" ? " · done" : u.status === "in_progress" ? " · in progress" : ""}</div>)}</td></tr>]; })}</tbody></table></div></>}
    </div>
  );
}

function PlanWeek() {
  const [from, setFrom] = useState(today()); const [data, setData] = useState(null);
  const days = Array.from({ length: 7 }, (_, i) => istDate(new Date(new Date(from + "T12:00:00+05:30").getTime() + i * 86400e3)));
  const load = useCallback(async () => { const r = await rpc("prod_plan_range", { p_from: days[0], p_to: days[6] }); setData(r.ok ? r.data : { batches: [], packing: [] }); }, [from]); // eslint-disable-line
  useEffect(() => { load(); }, [load]);
  const shift = (n) => setFrom(istDate(new Date(new Date(from + "T12:00:00+05:30").getTime() + n * 86400e3)));
  const dn = (d) => new Date(d + "T12:00:00+05:30").toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" });
  return (
    <div>
      <div style={{ display: "flex", gap: 8, marginBottom: 10 }}><button className="btn-ghost" onClick={() => shift(-7)}>◀ Earlier</button><input type="date" value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} /><button className="btn-ghost" onClick={() => shift(7)}>Later ▶</button></div>
      {data === null ? <Empty>Loading…</Empty> : <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))", gap: 8 }}>
        {days.map((d) => { const b = data.batches.filter((x) => x.plan_date === d), k = data.packing.filter((x) => x.job_date === d); return (
          <div key={d} style={{ border: "1px solid #ddd", borderRadius: 8, padding: 8, background: d === today() ? "#f0fdf4" : undefined }}>
            <b>{dn(d)}</b>
            {b.length === 0 && k.length === 0 && <div className="small-muted">Nothing planned</div>}
            {b.map((x) => <div key={x.id} style={{ marginTop: 6, fontSize: 13 }}>🏭 <b>{x.name}</b> {x.batch_kg} kg<div className="small-muted">{FLOORS[x.floor]}{x.machine ? " · " + x.machine : ""} · {x.status.replace("_", " ")}</div>
              {x.status === "planned" && <div><button className="fx-mini" onClick={async () => { if (await moveDate("this batch", x.id, x.plan_date, "prod_plan_move", "p_plan")) load(); }}>Move</button>{x.latest_version > x.version && <button className="fx-mini" title="A newer formula version exists" onClick={async () => { if (window.confirm(`Use formula version ${x.latest_version} instead of ${x.version}?`) && await useLatest(x.id)) load(); }}>⚠ Use v{x.latest_version}</button>}</div>}</div>)}
            {k.map((x) => <div key={x.id} style={{ marginTop: 6, fontSize: 13 }}>📦 <b>{x.product}</b> {x.pack_text} × {x.target_pcs}<div className="small-muted">{FLOORS[x.floor]}{x.machine ? " · " + x.machine : ""} · {x.status.replace("_", " ")}</div>
              {x.status === "planned" && <button className="fx-mini" onClick={async () => { if (await moveDate("this packing job", x.id, x.job_date, "prod_pack_move", "p_job")) load(); }}>Move</button>}</div>)}
          </div>); })}
      </div>}
    </div>
  );
}

function Formulas() {
  const [list, setList] = useState(null); const [add, setAdd] = useState(false); const [view, setView] = useState(null); const [ren, setRen] = useState(null); const [q, setQ] = useState(""); const [kind, setKind] = useState("all");
  const load = useCallback(async () => { const r = await rpc("prod_formula_list"); setList(r.ok ? r.data.filter((x) => x.kind !== "generic") : []); }, []);
  useEffect(() => { load(); }, [load]);
  const shown = (list || []).filter((x) => (kind === "all" || x.kind === kind) && (x.name + " " + (x.party_name || "")).toLowerCase().includes(q.toLowerCase()));
  const open = async (x) => { const r = await rpc("prod_formula_get", { p_formula: x.id }); if (r.ok) setView(r.data); };
  return (
    <div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
        <input placeholder="Search product…" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={kind} onChange={(e) => setKind(e.target.value)}><option value="all">All</option><option value="velite">Velite products</option><option value="third_party">Third-party products</option></select>
        <button className="btn-primary" onClick={() => setAdd(true)}>＋ Upload formulas</button>
      </div>
      {list === null ? <Empty>Loading…</Empty> : shown.length === 0 ? <Empty>No formulas yet.</Empty> :
        <div className="table-wrap"><table className="tbl"><thead><tr><th>Product</th><th>Type</th><th>Version</th><th>Ingredients</th><th>Total / 100 kg</th><th>Updated</th><th></th></tr></thead>
          <tbody>{shown.map((x) => <tr key={x.id}><td>{x.name}</td><td>{x.kind === "third_party" ? "Third-party · " + x.party_name : "Velite"}</td><td>v{x.version}</td><td>{x.ingredients}</td><td>{x.total}</td><td>{new Date(x.updated).toLocaleDateString()}</td><td><button className="fx-mini" onClick={() => open(x)}>View</button> <button className="fx-mini" onClick={() => setRen(x)}>Rename</button></td></tr>)}</tbody></table></div>}
      {ren && <RenameFormula f={ren} onClose={(done) => { setRen(null); if (done) load(); }} />}
      {add && <Upload onClose={() => { setAdd(false); load(); }} />}
      {view && <FormulaView view={view} onClose={() => setView(null)} onChanged={() => { setView(null); load(); }} />}
    </div>
  );
}

// One formula, newest version: ingredients, pH range, BOM links, phases, SOP. Used for product formulas and for generic formulas.
export function FormulaView({ view, onClose, onChanged }) {
  const [edit, setEdit] = useState(null); const [ph, setPh] = useState(null); const [sop, setSop] = useState(null);
  return (
    <>
      <Modal title={`${view.name} — v${view.version}`} onClose={onClose}>
        <div className="table-wrap"><table className="tbl"><thead><tr><th>#</th><th>Ingredient</th><th>BOM raw material</th><th>kg per 100 kg</th></tr></thead><tbody>{view.lines.map((l) => <tr key={l.sr}><td>{l.sr}</td><td>{l.ingredient}</td><td>{l.rm_id ? `${l.rm_id} · ${l.rm_name}` : "—"}{l.rm_name && isJunkRm({ name: l.rm_name }) && <div style={{ color: "#b45309" }}>⚠ not a real raw material: use Edit links</div>}</td><td>{l.qty}</td></tr>)}<tr><td></td><td><b>Total</b></td><td></td><td><b>{view.total}</b></td></tr></tbody></table></div>
        <PhRange id={view.id} />
        <div style={{ margin: "8px 0" }}><button className="btn-ghost" onClick={() => setEdit(view)}>✎ Edit BOM links</button> <button className="btn-ghost" onClick={() => setPh(view)}>🧪 Phases</button> <button className="btn-ghost" onClick={() => setSop(view)}>📋 SOP</button> <span className="small-muted">Changing a link saves a new version; quantities stay as they are. Phases do not change the formula.</span></div>
        <p className="small-muted">Versions: {view.versions.map((v) => `v${v.version} (${new Date(v.at).toLocaleDateString()}, ${v.by})`).join(" · ")}</p>
      </Modal>
      {edit && <EditLinks f={edit} onClose={(done) => { setEdit(null); if (done) onChanged(); }} />}
      {ph && <PhaseEditor f={ph} onClose={() => setPh(null)} />}
      {sop && <SopEditor f={sop} onClose={() => setSop(null)} />}
    </>
  );
}

// Allowed final pH of a formula (optional). A batch finished outside it shows an amber warning; it never blocks Done.
function PhRange({ id }) {
  const [v, setV] = useState(null);
  useEffect(() => { rpc("prod_formula_ph_get", { p_formula: id }).then((r) => setV(r.ok ? { min: r.data?.ph_min ?? "", max: r.data?.ph_max ?? "" } : { min: "", max: "" })); }, [id]);
  if (!v) return null;
  const save = async () => { const r = await run(supabase.rpc("prod_formula_ph", { p_formula: id, p_min: v.min === "" ? null : Number(v.min), p_max: v.max === "" ? null : Number(v.max) }), "pH range saved"); return r.ok; };
  return <div style={{ margin: "8px 0", display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}><b>Allowed final pH</b> from <input type="number" step="0.1" style={{ width: 80 }} value={v.min} onChange={(e) => setV({ ...v, min: e.target.value })} /> to <input type="number" step="0.1" style={{ width: 80 }} value={v.max} onChange={(e) => setV({ ...v, max: e.target.value })} /> <button className="fx-mini" onClick={save}>Save</button> <span className="small-muted">Optional; leave both empty for no range.</span></div>;
}

// Group a formula version's ingredients into phases (A water phase, B oil phase …). Each save is a new revision; the formula itself does not change.
function PhaseEditor({ f, onClose }) {
  const [d, setD] = useState(null); const [phases, setPhases] = useState([]); const [busy, setBusy] = useState(false);
  useEffect(() => { rpc("prod_phases_get", { p_formula: f.id, p_version: f.version }).then((r) => { if (!r.ok) { onClose(); return; } setD(r.data); setPhases(r.data.source === "earlier" ? carryForward(r.data.phases, r.data.earlier_lines, r.data.lines) : (r.data.phases || []).map((p) => ({ ...p, note: p.note || "", sr: p.sr || [], parts: p.parts || [] }))); }); }, []); // eslint-disable-line
  const [sp, setSp] = useState(null); // the ingredient being split: { sr, draft: {phaseId: "kg"} }
  if (!d) return <Modal title="Phases" onClose={onClose}><Empty>Loading…</Empty></Modal>;
  const chk = checkPhases(phases, d.lines);
  const edit = (id, k, v) => setPhases((ps) => ps.map((p) => (p.id === id ? { ...p, [k]: v } : p)));
  const move = (i, dir) => setPhases((ps) => { const a = [...ps]; const j = i + dir; if (j < 0 || j >= a.length) return a; [a[i], a[j]] = [a[j], a[i]]; return a; });
  const add = () => setPhases((ps) => [...ps, { id: nextPhaseId(ps), name: "", note: "", sr: [], parts: [] }]);
  const save = async () => {
    if (chk.errors.length) { toast(chk.errors[0], "err"); return; }
    setBusy(true); const r = await rpc("prod_phases_save", { p_formula: f.id, p_version: d.version, p_phases: phases.map((p) => ({ id: p.id, name: p.name.trim(), note: (p.note || "").trim(), sr: p.sr, parts: p.parts || [] })), p_note: null }); setBusy(false);
    if (r.ok) { toast(r.data.status === "unchanged" ? "No change" : `Saved (revision ${r.data.revision})${r.data.unassigned ? ` — ${r.data.unassigned} ingredient(s) not in a phase` : ""}`); onClose(); }
  };
  return (
    <Modal title={`Phases — ${f.name} · v${d.version}`} onClose={onClose} xl actions={<><button className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy} onClick={save}>Save phases</button></>}>
      {d.source === "earlier" && <p style={{ color: "#b45309" }}>Started from the phases of v{d.from_version}, matched by ingredient name. Check every ingredient, then save for v{d.version}.</p>}
      <p className="small-muted">Put the phases in the order they are made. Each ingredient goes in one phase, or choose “Split between phases…” when part of it (for example water to dissolve an active) goes into several phases. The batch sheet then shows the ingredients phase by phase{d.source === "this" ? ` (this is revision ${d.revision}, last saved by ${d.by})` : ""}.</p>
      {phases.map((p, i) => <div key={p.id} style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap", marginBottom: 6 }}>
        <b style={{ width: 28 }}>{p.id}</b>
        <input placeholder="Name, e.g. Water phase" value={p.name} maxLength={40} style={{ width: 200 }} onChange={(e) => edit(p.id, "name", e.target.value)} />
        <input placeholder="Short note (optional), e.g. heat to 75 °C" value={p.note} maxLength={300} style={{ flex: 1, minWidth: 220 }} onChange={(e) => edit(p.id, "note", e.target.value)} />
        <button className="fx-mini" disabled={i === 0} onClick={() => move(i, -1)}>▲</button><button className="fx-mini" disabled={i === phases.length - 1} onClick={() => move(i, 1)}>▼</button>
        <button className="fx-mini" onClick={() => setPhases((ps) => ps.filter((x) => x.id !== p.id))}>Remove</button>
      </div>)}
      <button className="btn-ghost" disabled={phases.length >= 12} onClick={add}>＋ Add phase</button>
      <div className="table-wrap" style={{ marginTop: 10 }}><table className="tbl"><thead><tr><th>#</th><th>Ingredient</th><th>kg per 100 kg</th><th>Phase</th></tr></thead>
        <tbody>{d.lines.map((l) => { const cur = phaseOf(phases, l.sr); const pts = portionsOf(phases, l.sr); const open = sp && sp.sr === l.sr; const left = open ? leftToSplit(l.qty, sp.draft) : 0;
          return <Fragment key={l.sr}><tr><td>{l.sr}</td><td>{l.ingredient}</td><td>{l.qty}</td><td>
            <select value={cur} onChange={(e) => { const v = e.target.value; if (v === "__split") { const dr = {}; for (const x of pts) dr[x.id] = String(x.qty); if (!pts.length && cur) dr[cur] = String(l.qty); setSp({ sr: l.sr, draft: dr }); } else { if (open) setSp(null); setPhases((ps) => assign(ps, l.sr, v)); } }} style={!cur ? { borderColor: "#b45309" } : undefined}><option value="">— not placed —</option>{phases.map((p) => <option key={p.id} value={p.id}>{p.id} — {p.name || "(name it)"}</option>)}<option value="__split">Split between phases…</option></select>
            {cur === "__split" && !open && <span style={{ marginLeft: 8 }}>{pts.map((x) => `${x.id} ${x.qty}`).join(" · ")} <button className="fx-mini" onClick={() => { const dr = {}; for (const x of pts) dr[x.id] = String(x.qty); setSp({ sr: l.sr, draft: dr }); }}>Change</button></span>}</td></tr>
            {open && <tr><td colSpan={4} style={{ background: "#fffbeb" }}>
              <div style={{ fontWeight: 700, marginBottom: 6 }}>{l.ingredient}: {l.qty} kg per 100 kg to share between phases</div>
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
                {phases.map((p) => <label key={p.id} style={{ display: "flex", gap: 4, alignItems: "center" }}><b>{p.id}</b><input type="number" step="0.001" min="0" style={{ width: 90 }} value={sp.draft[p.id] ?? ""} onChange={(e) => setSp((x) => ({ ...x, draft: { ...x.draft, [p.id]: e.target.value } }))} /></label>)}
                <span style={{ color: left === 0 ? "#047857" : "#b45309", fontWeight: 700 }}>{left === 0 ? "All shared out ✓" : left > 0 ? `${left} still to share` : `${-left} too much`}</span>
                <button className="btn-primary" disabled={left !== 0 || Object.values(sp.draft).filter((v) => Number(v) > 0).length < 2} onClick={() => { setPhases((ps) => setSplit(ps, l.sr, Object.entries(sp.draft).map(([id, qty]) => ({ id, qty })))); setSp(null); }}>Use this split</button>
                <button className="btn-ghost" onClick={() => setSp(null)}>Cancel</button>
              </div>
              <div className="small-muted" style={{ marginTop: 4 }}>Give at least two phases a share. The store dispenses the whole {l.qty} kg once; the chemist ticks each part as it is added.</div></td></tr>}</Fragment>; })}</tbody></table></div>
      {chk.unassigned.length > 0 && phases.length > 0 && <p style={{ color: "#b45309" }}>{chk.unassigned.length} ingredient(s) are not in a phase; they will show under “Other” on the batch sheet.</p>}
      {chk.errors.length > 0 && <p style={{ color: "crimson" }}>{chk.errors[0]}</p>}
    </Modal>
  );
}

// The SOP of a formula version: drafted by AI, edited by an owner, then approved. Only an approved SOP reaches the chemist's batch sheet.
function SopEditor({ f, onClose }) {
  const [d, setD] = useState(null); const [ph, setPh] = useState([]); const [steps, setSteps] = useState([]); const [src, setSrc] = useState("edited"); const [busy, setBusy] = useState(false); const [ai, setAi] = useState(false);
  const load = useCallback(async () => {
    const a = await rpc("prod_sop_get", { p_formula: f.id, p_version: f.version }); if (!a.ok) { onClose(); return; }
    const p = await rpc("prod_phases_get", { p_formula: f.id, p_version: f.version });
    setD(a.data); setPh(p.ok && p.data.source === "this" ? p.data.phases : []); setSteps((a.data.latest?.steps || []).map((x) => ({ phase: x.phase || "", text: x.text })));
  }, [f.id, f.version]); // eslint-disable-line
  useEffect(() => { load(); }, [load]);
  if (!d) return <Modal title="SOP" onClose={onClose}><Empty>Loading…</Empty></Modal>;
  const edit = (i, k, v) => { setSteps((a) => a.map((s, j) => (j === i ? { ...s, [k]: v } : s))); if (src === "ai") setSrc("edited"); };
  const gaps = tbcCount(steps); const latest = d.latest;
  const generate = async () => {
    if (steps.length && !window.confirm("This replaces the steps on the screen with a new AI draft. Nothing is saved until you press Save. Continue?")) return;
    setAi(true);
    const { data, error } = await supabase.functions.invoke("prod-sop", { body: { formula_id: f.id, version: d.version } });
    setAi(false);
    let msg = error ? error.message : data?.error;
    if (error?.context?.json) { try { msg = (await error.context.json()).error || msg; } catch { /* keep message */ } }
    if (msg) { toast(msg, "err"); return; }
    setSteps(data.steps); setSrc("ai"); toast(`AI draft ready: ${data.steps.length} steps. Read it, edit it, then Save or Approve.`);
  };
  const save = async (approve) => {
    const bad = checkSteps(steps); if (bad) { toast(bad, "err"); return; }
    if (approve) {
      if (gaps > 0 && !window.confirm(`${gaps} gap(s) marked [TBC] are still in the steps. The chemist would see them. Approve anyway?`)) return;
      if (!window.confirm("Approve this SOP? The chemist will see it on the batch sheet of every batch started from now on.")) return;
    }
    setBusy(true); const r = await rpc("prod_sop_save", { p_formula: f.id, p_version: d.version, p_steps: steps.map((s) => ({ phase: s.phase, text: s.text.trim() })), p_approve: approve, p_source: src }); setBusy(false);
    if (r.ok) { toast(r.data.status === "unchanged" ? "No change" : approve ? `Approved (revision ${r.data.revision})` : `Draft saved (revision ${r.data.revision})`); load(); }
  };
  const printIt = () => {
    const w = window.open("", "_blank"); if (!w) { toast("Allow pop-ups to print", "err"); return; }
    const dirty = JSON.stringify(steps.map((x) => [x.phase, x.text.trim()])) !== JSON.stringify((latest?.steps || []).map((x) => [x.phase || "", x.text.trim()]));
    w.document.write(sopHtml(steps, ph, { name: f.name, version: d.version, status: latest?.status === "approved" && !dirty ? "approved" : dirty ? "unsaved" : "draft", revision: latest?.revision, approvedBy: latest?.approved_by, by: latest?.by, date: new Date().toLocaleDateString("en-IN") }));
    w.document.close(); w.focus(); setTimeout(() => w.print(), 300);
  };
  const statusText = !latest ? "No SOP yet" : latest.status === "approved" ? `Approved — revision ${latest.revision}, by ${latest.approved_by}` : `Draft — revision ${latest.revision}${d.approved_revision ? ` (revision ${d.approved_revision} is the approved one the chemist sees)` : " (not visible to the chemist yet)"}`;
  return (
    <Modal title={`SOP — ${f.name} · v${d.version}`} onClose={onClose} xl actions={<><button className="btn-ghost" onClick={onClose}>Close</button><button className="btn-ghost" disabled={busy} onClick={() => save(false)}>Save draft</button><button className="btn-primary" disabled={busy || steps.length === 0} onClick={() => save(true)}>Approve</button></>}>
      <p><b>{statusText}</b>{ph.length === 0 && <span style={{ color: "#b45309" }}> · No phases are set for this version. The AI works better with phases (🧪 Phases), but you can still draft.</span>}</p>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 8 }}>
        <button className="btn-ghost" disabled={ai} onClick={generate}>{ai ? "Writing… (up to a minute)" : "✨ Generate with AI"}</button>
        <button className="btn-ghost" onClick={() => setSteps((a) => [...a, { phase: "", text: "" }])}>＋ Add step</button>
        <button className="btn-ghost" disabled={steps.length === 0} onClick={printIt}>🖨 Print</button>
        {gaps > 0 && <span style={{ color: "#b45309", fontWeight: 700 }}>{gaps} gap(s) marked [TBC] to fill in</span>}
      </div>
      <p className="small-muted">The AI never invents temperatures, speeds or times: it writes [TBC: …] where your data does not say. Read every step. Each save is a new revision with history; the chemist sees only an approved SOP, and a batch keeps the SOP revision it started with.</p>
      {steps.length === 0 ? <Empty>No steps yet. Press “Generate with AI” or “Add step”.</Empty> : steps.map((s, i) => (
        <div key={i} style={{ display: "flex", gap: 6, alignItems: "flex-start", marginBottom: 6 }}>
          <b style={{ width: 26, paddingTop: 8 }}>{i + 1}</b>
          <select value={s.phase} onChange={(e) => edit(i, "phase", e.target.value)} style={{ width: 160 }}><option value="">General</option>{ph.map((p) => <option key={p.id} value={p.id}>{p.id} — {p.name}</option>)}</select>
          <textarea rows={2} maxLength={600} value={s.text} onChange={(e) => edit(i, "text", e.target.value)} style={{ flex: 1, minWidth: 240, ...(/\[TBC/i.test(s.text) ? { borderColor: "#b45309", background: "#fffbeb" } : {}) }} />
          <button className="fx-mini" disabled={i === 0} onClick={() => setSteps((a) => moveStep(a, i, -1))}>▲</button><button className="fx-mini" disabled={i === steps.length - 1} onClick={() => setSteps((a) => moveStep(a, i, 1))}>▼</button>
          <button className="fx-mini" onClick={() => setSteps((a) => a.filter((_, j) => j !== i))}>Remove</button>
        </div>))}
    </Modal>
  );
}

// Correct the BOM links of a saved formula. Only the links can change; saving makes the next version.
function EditLinks({ f, onClose }) {
  const [bom, setBom] = useState(null); const [lines, setLines] = useState(f.lines.map((l) => ({ ...l }))); const [busy, setBusy] = useState(false);
  const load = async () => { const { data, error } = await supabase.rpc("prod_rm_list"); if (error) toast(error.message, "err"); else setBom(data); return data; };
  useEffect(() => { load(); }, []); // eslint-disable-line
  const same = useMemo(() => sameMap(bom?.same), [bom]);
  const name = (id) => { const r = bom?.rms.find((x) => x.id === id); return r ? rmLabel(r) : id || "(none)"; };
  const changed = lines.map((l, i) => ({ l, o: f.lines[i] })).filter(({ l, o }) => l.rm_id !== o.rm_id);
  const pending = lines.some((l) => !l.rm_id);
  const setLink = (j, id) => setLines((a) => a.map((l, k) => (k === j ? { ...l, rm_id: id } : l)));
  const save = async () => {
    setBusy(true);
    const r = await run(supabase.rpc("prod_formula_relink", { p_formula: f.id, p_links: changed.map(({ l }) => ({ sr: l.sr, rm_id: l.rm_id })), p_note: "Raw material links corrected" }), "Saved as a new version");
    setBusy(false); if (r.ok) onClose(true);
  };
  return (<Modal title={`Edit BOM links: ${f.name} (now v${f.version})`} xl onClose={() => onClose(false)} actions={<><button className="btn-ghost" onClick={() => onClose(false)}>Cancel</button><button className="btn-primary" disabled={busy || !changed.length || pending} onClick={save}>{busy ? "Saving…" : `Save as v${f.version + 1}`}</button></>}>
    {!bom ? <Empty>Loading…</Empty> : <>
      <p className="small-muted">Only the raw material link of each ingredient can be changed. Quantities and names stay. Saving creates version {f.version + 1}; batches already planned keep using their own version until you choose “Use latest formula version”.</p>
      <LinkTable startOpen item={{ lines }} bom={bom} same={same} onLink={setLink}
        onAdded={(rm, j) => { setBom((b) => ({ ...b, rms: [...b.rms, rm].sort((x, y) => x.id.localeCompare(y.id)) })); setLink(j, rm.id); }}
        onMarkSame={async (keep, other, j) => { const r = await run(supabase.rpc("prod_rm_mark_same", { p_keep: keep, p_other: other }), "Marked as the same material"); if (!r.ok) return; await load(); setLink(j, keep); }} />
      {changed.length > 0 && <div className="rg-note amber" style={{ marginTop: 8 }}><b>Changes to save</b>{changed.map(({ l, o }) => <div key={l.sr}>{l.sr}. {l.ingredient}: {name(o.rm_id)} → {l.rm_id ? name(l.rm_id) : "(choose one)"}</div>)}</div>}
    </>}
  </Modal>);
}

function RenameFormula({ f, onClose }) {
  const [prods, setProds] = useState(null); const [name, setName] = useState(""); const [busy, setBusy] = useState(false);
  useEffect(() => { supabase.rpc("prod_products").then(({ data, error }) => { if (error) toast(error.message, "err"); else setProds(data); }); }, []);
  const list = useMemo(() => (prods ? buildProducts(prods.batch, prods.tpo, f.kind === "third_party") : []), [prods, f.kind]);
  const m = findProduct(name, list);
  const go = async () => { setBusy(true); const r = await run(supabase.rpc("prod_formula_rename", { p_formula: f.id, p_name: m.name }), "Renamed"); setBusy(false); if (r.ok) onClose(true); };
  return (<Modal title={`Rename “${f.name}”`} onClose={() => onClose(false)} actions={<><button className="btn-ghost" onClick={() => onClose(false)}>Cancel</button><button className="btn-primary" disabled={!m || busy || m.name === f.name} onClick={go}>Rename</button></>}>
    <p className="small-muted">Pick the product from Batch Detail (without the pack size). Plans made with this formula show the new name.</p>
    <input list="prod-names2" style={{ width: "100%" }} placeholder="Search Batch Detail products…" value={name} onChange={(e) => setName(e.target.value)} />
    <datalist id="prod-names2">{list.map((p) => <option key={p.key} value={p.name} />)}</datalist>
    {name && (m ? <div style={{ color: "#166534", marginTop: 6 }}>✓ {m.name}{m.n ? ` · ${m.n} batches in Batch Detail` : ""}</div> : <div style={{ color: "crimson", marginTop: 6 }}>✖ not a Batch Detail product: pick one from the list</div>)}
  </Modal>);
}

// Single paste or bulk file upload. Each product is checked first; blocked ones cannot be saved, flagged ones need a tick.
function Upload({ onClose }) {
  const [kind, setKind] = useState("velite"); const [party, setParty] = useState(""); const [parties, setParties] = useState([]);
  const [items, setItems] = useState([]); const [text, setText] = useState(""); const [busy, setBusy] = useState(false); const [res, setRes] = useState({});
  const [bom, setBom] = useState(null); // { rms, aliases, synced }
  const [prods, setProds] = useState(null); // Batch Detail products
  useEffect(() => { supabase.rpc("prod_products").then(({ data, error }) => { if (error) toast(error.message, "err"); else setProds(data); }); }, []);
  const plist = useMemo(() => (prods ? buildProducts(prods.batch, prods.tpo, kind === "third_party") : []), [prods, kind]);
  useEffect(() => { supabase.rpc("prod_rm_list").then(({ data, error }) => { if (error) toast(error.message, "err"); else setBom(data); }); }, []);
  const same = useMemo(() => sameMap(bom?.same), [bom]);
  const reloadBom = async () => { const { data, error } = await supabase.rpc("prod_rm_list"); if (error) { toast(error.message, "err"); return null; } setBom(data); return data; };
  const linkAll = (p) => ({ ...p, lines: p.lines.map((l) => ({ ...l, rm_id: l.rm_id || autoLink(l.ingredient, bom.rms, bom.aliases, same).rm_id })) });
  // a duplicate was just marked as the same material: lines already linked to it follow the kept item, and the checks run again
  const afterMerge = (data) => { const sm = sameMap(data.same); setItems((a) => a.map((x) => { const lines = x.lines.map((l) => ({ ...l, rm_id: l.rm_id && sm.get(l.rm_id) ? sm.get(l.rm_id) : l.rm_id || autoLink(l.ingredient, data.rms, data.aliases, sm).rm_id })); return { ...x, lines, check: checkFormula({ ...x, lines }, { requireLinks: true }) }; })); };
  const added = (rm, i, j) => { setBom((b) => ({ ...b, rms: [...b.rms, rm].sort((x, y) => x.id.localeCompare(y.id)) })); setLink(i, j, rm.id); };
  useEffect(() => { supabase.rpc("zq_parties").then(({ data }) => setParties((data || []).map((p) => p.name || p.display_name).filter(Boolean))); }, []);
  const addItems = (arr) => { if (!bom || !prods) { toast("The BOM and Batch Detail lists are still loading. Try again in a moment.", "err"); return; } setItems((cur) => [...cur, ...arr.map(linkAll).map((p) => { const m = findProduct(p.name, plist); const q = { ...p, name: m ? m.name : "", hint: p.name }; return { ...q, check: checkFormula(q, { requireLinks: true }), ok: false }; })]); };
  const setLink = (i, j, rm) => setItems((a) => a.map((x, k) => { if (k !== i) return x; const lines = x.lines.map((l, m) => (m === j ? { ...l, rm_id: rm } : l)); return { ...x, lines, check: checkFormula({ ...x, lines }, { requireLinks: true }) }; }));
  const fromText = () => { const p = parseText(text); if (!p.lines.length) { toast(p.notes[0] || "Nothing found. Paste the rows including the heading", "err"); return; } addItems([p]); setText(""); };
  const fromFile = async (file) => {
    if (!file) return; const ext = file.name.split(".").pop().toLowerCase();
    if (ext === "csv" || ext === "txt") { addItems([parseText(await file.text(), file.name.replace(/\.\w+$/, ""))]); return; }
    const XLSX = await import("xlsx"); const wb = XLSX.read(await file.arrayBuffer(), { type: "array" });
    const found = wb.SheetNames.map((n) => parseRows(XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, defval: "", raw: true }), n)).filter((p) => p.lines.length);
    if (!found.length) toast("No sheet with an Ingredient column was found", "err"); else addItems(found);
  };
  const upd = (i, patch) => setItems((a) => a.map((x, j) => (j === i ? { ...x, ...patch, check: patch.name !== undefined ? checkFormula({ ...x, ...patch }, { requireLinks: true }) : x.check } : x)));
  const save = async () => {
    if (kind === "third_party" && !normName(party)) { toast("Type the party name for third-party formulas", "err"); return; }
    setBusy(true); const out = {};
    for (let i = 0; i < items.length; i++) { const x = items[i]; if (x.check.blockers.length || !findProduct(x.name, plist) || (x.check.warnings.length && !x.ok)) { out[i] = "skipped"; continue; }
      const { data, error } = await supabase.rpc("prod_formula_save", { p_kind: kind, p_party: party, p_name: x.name, p_lines: x.check.lines, p_note: "Uploaded" }); out[i] = error ? error.message : data.status; }
    setRes(out); setBusy(false); const n = Object.values(out).filter((v) => ["created", "new_version", "unchanged"].includes(v)).length; toast(`${n} of ${items.length} saved`);
  };
  return (
    <Modal title="Upload formulas" onClose={onClose} xl actions={<><button className="btn-ghost" onClick={onClose}>Close</button><button className="btn-primary" disabled={busy || !items.length} onClick={save}>Save all that are ready</button></>}>
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
        <label><input type="radio" checked={kind === "velite"} onChange={() => setKind("velite")} /> Velite products</label>
        <label><input type="radio" checked={kind === "third_party"} onChange={() => setKind("third_party")} /> Third-party products</label>
        {kind === "third_party" && <><input list="prod-parties" placeholder="Party name" value={party} onChange={(e) => setParty(e.target.value)} /><datalist id="prod-parties">{parties.map((p) => <option key={p} value={p} />)}</datalist></>}
      </div>
      {bom && <div className="small-muted" style={{ margin: "8px 0" }}>Every ingredient must be linked to a raw material of the BOM app ({bom.rms.length} items, list updated {bom.synced ? new Date(bom.synced).toLocaleString() : "never"}). Same names are linked by themselves; close names are only suggested. A material that is not in the list has to be added in the BOM app first.</div>}
      <datalist id="prod-names">{plist.map((p) => <option key={p.key} value={p.name} />)}</datalist>
      <div className="small-muted" style={{ margin: "6px 0" }}>One formula per product: the name is picked from Batch Detail without the pack size ({plist.length} products{kind === "third_party" ? ", with Third-Party brands" : ""}). A product that is not in Batch Detail has to be added there first.</div>
      {bom && <DupPanel bom={bom} same={same} onChanged={async () => { const d = await reloadBom(); if (d) afterMerge(d); }} />}
      <Field label="One formula: paste from Excel (include the Ingredient heading row)"><textarea rows={5} value={text} onChange={(e) => setText(e.target.value)} placeholder={"Face Gel\nSr No\tIngredient\tUnit\tRequired\n1\tWater\tKG\t60"} style={{ width: "100%" }} /></Field>
      <button className="btn-ghost" disabled={!text.trim()} onClick={fromText}>Read pasted formula</button>
      <Field label="Many formulas: Excel / CSV file (one sheet per product)"><input type="file" accept=".xlsx,.xls,.csv,.txt" multiple onChange={async (e) => { for (const f of e.target.files) await fromFile(f); e.target.value = ""; }} /></Field>
      {items.map((x, i) => (
        <div key={i} style={{ border: "1px solid #ddd", borderRadius: 8, padding: 10, margin: "10px 0" }}>
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <input list="prod-names" value={x.name} placeholder="Choose the product from Batch Detail…" onChange={(e) => { const m = findProduct(e.target.value, plist); upd(i, { name: m ? m.name : e.target.value }); }} style={{ minWidth: 300 }} />
            {findProduct(x.name, plist) ? <span style={{ color: "#166534" }}>✓ in Batch Detail{findProduct(x.name, plist).n ? ` (${findProduct(x.name, plist).n} batches)` : " (Third-Party brand)"}</span> : normName(x.name) ? <span style={{ color: "crimson" }}>✖ not a Batch Detail product: pick one from the list</span> : null}
            <span>{x.lines.length} ingredients · total <b>{x.check.total}</b></span>
            {res[i] && <b style={{ color: ["created", "new_version", "unchanged"].includes(res[i]) ? "green" : "crimson" }}>{res[i]}</b>}
            <button className="fx-mini" onClick={() => setItems((a) => a.filter((_, j) => j !== i))}>Remove</button>
          </div>
          {x.hint && !findProduct(x.name, plist) && <div className="small-muted">Name found in the sheet: “{x.hint}”(not used: it is not a Batch Detail product).</div>}
          {x.check.blockers.map((m, k) => <div key={k} style={{ color: "crimson" }}>✖ {m}</div>)}
          {bom && <LinkTable item={x} bom={bom} same={same} onMarkSame={async (keep, other, j) => { const r = await run(supabase.rpc("prod_rm_mark_same", { p_keep: keep, p_other: other }), "Marked as the same material"); if (!r.ok) return; const d = await reloadBom(); if (d) { afterMerge(d); setLink(i, j, keep); } }} onLink={(j, rm) => setLink(i, j, rm)} onAdded={(rm, j) => added(rm, i, j)} />}
          {x.check.warnings.map((m, k) => <div key={k} style={{ color: "#b45309" }}>⚠ {m}</div>)}
          {x.check.infos.map((m, k) => <div key={k} className="small-muted">ℹ {m}</div>)}
          {!x.check.blockers.length && x.check.warnings.length > 0 && <label><input type="checkbox" checked={x.ok} onChange={(e) => upd(i, { ok: e.target.checked })} /> I have checked these and the formula is correct</label>}
        </div>))}
    </Modal>
  );
}

// Each ingredient with the BOM raw material it is linked to; unlinked ones get a search box, close-name suggestions and "Add to BOM".
export function LinkTable({ item, bom, same, onLink, onAdded, onMarkSame, startOpen }) {
  const vis = useMemo(() => visibleRms(bom.rms, same), [bom, same]);
  const byLabel = useMemo(() => new Map(vis.map((r) => [rmLabel(r), r.id])), [vis]);
  const name = (id) => bom.rms.find((r) => r.id === id)?.name || id;
  const un = item.lines.map((l, j) => [l, j]).filter(([l]) => !l.rm_id);
  const [open, setOpen] = useState(!!startOpen); const [adding, setAdding] = useState(null);
  return (<div style={{ margin: "6px 0" }}>
    <button type="button" className="fx-mini" onClick={() => setOpen((v) => !v)}>{open ? "Hide" : "Show"} BOM links ({item.lines.length - un.length} of {item.lines.length} linked)</button>
    {(open || un.length > 0) && <div className="table-wrap" style={{ marginTop: 6 }}><table className="tbl"><thead><tr><th>#</th><th>Ingredient</th><th>kg</th><th>BOM raw material</th></tr></thead><tbody>
      {(open ? item.lines.map((l, j) => [l, j]) : un).map(([l, j]) => <tr key={j}><td>{j + 1}</td><td>{l.ingredient}</td><td>{l.qty}</td><td>
        {l.rm_id ? <span><span style={{ color: "#166534" }}>✓ {l.rm_id} · {name(l.rm_id)}</span> <button type="button" className="fx-mini" onClick={() => onLink(j, null)}>Change</button></span>
          : adding === j ? <AddRm start={l.ingredient} bom={bom} same={same} onCancel={() => setAdding(null)} onLinkExisting={(id) => { setAdding(null); onLink(j, id); }} onAdded={(rm) => { setAdding(null); onAdded(rm, j); }} />
          : <div><input list="prod-rms" style={{ minWidth: 240 }} placeholder="Search the BOM list…" onChange={(e) => { const id = byLabel.get(e.target.value); if (id) onLink(j, id); }} />
            {(() => { const twins = vis.filter((r) => rmKey(r.name) === rmKey(l.ingredient)); return twins.length > 1 ? <div style={{ margin: "4px 0", padding: 6, background: "#fffbeb", border: "1px solid #fde68a", borderRadius: 6 }}>
              <b>{twins.map((r) => r.id).join(" and ")} look like the same material.</b> Mark them as one and link this ingredient:
              <div>{twins.map((r) => <button type="button" key={r.id} className="fx-mini" style={{ marginRight: 4 }} onClick={() => twins.filter((o) => o.id !== r.id).reduce((p, o) => p.then(() => onMarkSame(r.id, o.id, j)), Promise.resolve())}>Keep {rmLabel(r)}</button>)}</div></div> : null; })()}
            <div>{suggest(l.ingredient, vis).map((r) => <button type="button" key={r.id} className="fx-mini" style={{ marginRight: 4 }} onClick={() => onLink(j, r.id)}>{rmLabel(r)}</button>)}
              <button type="button" className="fx-mini" style={{ color: "#0f766e" }} onClick={() => setAdding(j)}>＋ Add “{l.ingredient}” to the BOM list</button></div></div>}
      </td></tr>)}</tbody></table>
      <datalist id="prod-rms">{vis.map((r) => <option key={r.id} value={rmLabel(r)} />)}</datalist></div>}
  </div>);
}

// Adds a new raw material to the BOM app (owners only). Similar names are shown first and must be ruled out.
function AddRm({ start, bom, same, onCancel, onLinkExisting, onAdded }) {
  const [f, setF] = useState({ name: normName(start), inci: "", fn: "", phase: "W", rate: "" }); const [none, setNone] = useState(false); const [busy, setBusy] = useState(false);
  const sim = useMemo(() => similarTo(f.name, bom.rms, same), [f.name, bom, same]);
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const why = normName(f.name).length < 2 ? "Type a name." : sim.exact.length > 0 ? "This name is already in the BOM list: use the existing item above." : sim.close.length > 0 && !none ? "Tick “None of these is the same material” to continue." : "";
  const go = async () => {
    setBusy(true);
    const { data, error } = await supabase.functions.invoke("bom-add-rm", { body: { name: f.name, inci: f.inci, fn: f.fn, phase: f.phase, rate: f.rate === "" ? 0 : Number(f.rate) } });
    setBusy(false);
    let msg = error ? error.message : data?.error; let body = data;
    if (error?.context?.json) { try { body = await error.context.json(); msg = body.error || msg; } catch { /* keep message */ } }
    if (msg) { toast(msg, "err"); if (body?.id) onLinkExisting(body.id); return; }
    toast(`${data.name} added to the BOM list as ${data.id}`); onAdded({ id: data.id, name: data.name, inci: data.inci, fn: data.fn });
  };
  return (<div style={{ border: "1px solid #99f6e4", background: "#f0fdfa", borderRadius: 8, padding: 8, minWidth: 320 }}>
    <b>Add to the BOM list</b>
    <div className="form-grid" style={{ marginTop: 6 }}>
      <input className="form-inp" placeholder="Name" value={f.name} onChange={set("name")} />
      <input className="form-inp" placeholder="INCI name (optional)" value={f.inci} onChange={set("inci")} />
      <input className="form-inp" placeholder="Function (optional)" value={f.fn} onChange={set("fn")} />
      <select className="form-inp" value={f.phase} onChange={set("phase")}><option value="W">Water phase</option><option value="O">Oil phase</option></select>
      <input className="form-inp" inputMode="decimal" placeholder="Rate ₹/kg (optional)" value={f.rate} onChange={set("rate")} />
    </div>
    {sim.exact.length > 0 && <div style={{ color: "crimson", marginTop: 6 }}>Already in the list: {sim.exact.map((r) => <button type="button" key={r.id} className="fx-mini" style={{ marginRight: 4 }} onClick={() => onLinkExisting(same.get(r.id) || r.id)}>Use {rmLabel(r)}</button>)}</div>}
    {sim.exact.length === 0 && sim.close.length > 0 && <div style={{ marginTop: 6 }}>Similar names: {sim.close.map((r) => <button type="button" key={r.id} className="fx-mini" style={{ marginRight: 4 }} onClick={() => onLinkExisting(r.id)}>Use {rmLabel(r)}</button>)}
      <label style={{ display: "block", marginTop: 4 }}><input type="checkbox" checked={none} onChange={(e) => setNone(e.target.checked)} /> None of these is the same material</label></div>}
    <div style={{ marginTop: 6, display: "flex", gap: 6 }}>
      <button type="button" className="btn-primary sm" disabled={!!why || busy} title={why || ""} onClick={go}>{busy ? "Adding…" : "Add to BOM and link"}</button>
      {why && <span style={{ color: "#b45309", alignSelf: "center" }}>{why}</span>}
      <button type="button" className="btn-ghost sm" onClick={onCancel}>Cancel</button></div>
  </div>);
}

// Duplicates in the BOM list: mark them as the same material here (the BOM app itself is not changed).
export function DupPanel({ bom, same, onChanged }) {
  const groups = useMemo(() => dupGroups(bom.rms, same), [bom, same]);
  const [a, setA] = useState(""); const [b, setB] = useState(""); const [open, setOpen] = useState(false);
  const vis = useMemo(() => visibleRms(bom.rms, same), [bom, same]);
  const byLabel = useMemo(() => new Map(vis.map((r) => [rmLabel(r), r.id])), [vis]);
  const merged = bom.same || [];
  const mark = async (keep, other) => { const r = await run(supabase.rpc("prod_rm_mark_same", { p_keep: keep, p_other: other }), "Marked as the same material"); if (r.ok) onChanged(); };
  const unmark = async (other) => { const r = await run(supabase.rpc("prod_rm_unmark", { p_other: other }), "No longer marked"); if (r.ok) onChanged(); };
  const nm = (id) => bom.rms.find((r) => r.id === id)?.name || id;
  return (<div style={{ margin: "8px 0" }}>
    <button type="button" className="fx-mini" onClick={() => setOpen((v) => !v)}>{open ? "Hide" : "Show"} duplicate raw materials ({groups.length} to check, {merged.length} marked)</button>
    {open && <div style={{ border: "1px solid #e2e8f0", borderRadius: 8, padding: 8, marginTop: 6 }}>
      <div className="small-muted">Two items that are the same material can be marked as one. Formulas then use the item you keep. This does not change the BOM app: costing there still uses both items until they are merged there.</div>
      {groups.map((g) => <div key={g[0].id} style={{ margin: "6px 0" }}>{g.map((r) => rmLabel(r)).join("  =  ")} {g.slice(1).map((r) => <button type="button" key={r.id} className="fx-mini" style={{ marginLeft: 6 }} onClick={() => mark(g[0].id, r.id)}>Keep {g[0].id}, treat {r.id} as the same</button>)}</div>)}
      {groups.length === 0 && <div className="small-muted" style={{ margin: "6px 0" }}>No look-alike names left to check.</div>}
      {bom.rms.some(isJunkRm) && <div className="small-muted" style={{ margin: "6px 0" }}>Stray items in the BOM app (a name with no letters, never suggested here): {bom.rms.filter(isJunkRm).map((r) => rmLabel(r)).join(", ")}. Please check them in the BOM app.</div>}
      <div style={{ marginTop: 8 }}><b>Mark any two as the same</b>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 4 }}>
          <input list="prod-rms2" placeholder="Keep this one…" value={a} onChange={(e) => setA(e.target.value)} /><input list="prod-rms2" placeholder="…and treat this as the same" value={b} onChange={(e) => setB(e.target.value)} />
          <button type="button" className="btn-ghost sm" disabled={!byLabel.get(a) || !byLabel.get(b) || byLabel.get(a) === byLabel.get(b)} onClick={() => { mark(byLabel.get(a), byLabel.get(b)); setA(""); setB(""); }}>Mark as the same</button></div>
        <datalist id="prod-rms2">{vis.map((r) => <option key={r.id} value={rmLabel(r)} />)}</datalist></div>
      {merged.length > 0 && <div style={{ marginTop: 8 }}><b>Marked as the same</b>{merged.map((m) => <div key={m.rm_id}>{m.rm_id} · {nm(m.rm_id)} → {m.canonical_id} · {nm(m.canonical_id)} <button type="button" className="fx-mini" onClick={() => unmark(m.rm_id)}>Undo</button></div>)}</div>}
    </div>}
  </div>);
}

function Access() {
  const [people, setPeople] = useState(null); const [log, setLog] = useState([]);
  const load = useCallback(async () => { const a = await rpc("prod_access_list"); setPeople(a.ok ? a.data : []); const l = await rpc("prod_audit_list", { p_limit: 300 }); if (l.ok) setLog(l.data); }, []);
  useEffect(() => { load(); }, [load]);
  const set = async (p, on, kind = "batch") => { const r = await run(supabase.rpc("prod_access_set", { p_user: p.id, p_on: on, p_kind: kind }), on ? "Access given" : "Access removed"); if (r.ok) load(); };
  return (
    <div>
      <p className="small-muted">Batches access (the chemist): sees only the batches an owner assigns to them, only for the period set there, with the formula scaled to the batch size. Store access: sees a batch from its planned date to tick “Dispensed”, unless an owner hides it. Switch access off when it is no longer needed.</p>
      {people === null ? <Empty>Loading…</Empty> : <div className="table-wrap"><table className="tbl"><thead><tr><th>Person</th><th>Batches (see today's formula, enter data)</th><th>Plan (plan the day)</th><th>Store (tick “Dispensed”)</th></tr></thead><tbody>{people.map((p) => <tr key={p.id}><td>{p.full_name}</td><td><label><input type="checkbox" checked={p.on} onChange={(e) => set(p, e.target.checked)} /> {p.on ? "On" : "Off"}</label></td><td><label><input type="checkbox" checked={p.plan} onChange={(e) => set(p, e.target.checked, "plan")} /> {p.plan ? "On" : "Off"}</label></td><td><label><input type="checkbox" checked={!!p.store} onChange={(e) => set(p, e.target.checked, "store")} /> {p.store ? "On" : "Off"}</label></td></tr>)}</tbody></table></div>}
      <h4 style={{ marginTop: 18 }}>Audit log (latest 300)</h4>
      <div className="table-wrap" style={{ maxHeight: 360, overflow: "auto" }}><table className="tbl"><thead><tr><th>When</th><th>Who</th><th>What</th><th>Detail</th></tr></thead><tbody>{log.map((l) => <tr key={l.id}><td>{new Date(l.at).toLocaleString()}</td><td>{l.actor_name}</td><td>{l.action}</td><td>{l.detail}</td></tr>)}</tbody></table></div>
    </div>
  );
}

function Machines() {
  const [list, setList] = useState(null); const [edit, setEdit] = useState(null);
  const load = useCallback(async () => { const r = await rpc("prod_machine_list"); setList(r.ok ? r.data : []); }, []);
  useEffect(() => { load(); }, [load]);
  const save = async (m) => {
    const r = await run(supabase.rpc("prod_machine_save", { p_id: m.id || null, p_name: m.name, p_floor: m.floor, p_kind: m.kind || null, p_capacity: m.capacity_kg ? Number(m.capacity_kg) : null, p_note: m.note || null, p_active: m.active !== false }), "Saved");
    if (r.ok) { setEdit(null); load(); }
  };
  const blank = { name: "", floor: "ground", kind: "", capacity_kg: "", note: "", active: true };
  return (
    <div>
      <button className="btn-primary" onClick={() => setEdit(blank)}>＋ Add machine</button>
      {list === null ? <Empty>Loading…</Empty> : list.length === 0 ? <Empty>No machines yet. Add the first one.</Empty> :
        <div className="table-wrap" style={{ marginTop: 10 }}><table className="tbl"><thead><tr><th>Floor</th><th>Machine</th><th>Type</th><th>Capacity (kg)</th><th>Note</th><th>Status</th><th></th></tr></thead>
          <tbody>{list.map((m) => <tr key={m.id} style={m.active ? undefined : { opacity: 0.55 }}><td>{FLOORS[m.floor]}</td><td>{m.name}</td><td>{m.kind || "—"}</td><td>{m.capacity_kg ?? "—"}</td><td>{m.note || ""}</td><td>{m.active ? "In use" : "Switched off"}</td>
            <td><button className="fx-mini" onClick={() => setEdit({ ...m, capacity_kg: m.capacity_kg ?? "" })}>Edit</button></td></tr>)}</tbody></table></div>}
      {edit && <Modal title={edit.id ? "Edit machine" : "Add machine"} onClose={() => setEdit(null)} actions={<><button className="btn-ghost" onClick={() => setEdit(null)}>Cancel</button><button className="btn-primary" disabled={normName(edit.name).length < 2} onClick={() => save(edit)}>Save</button></>}>
        <Field label="Machine name"><input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} placeholder="e.g. Homogenizer 500 L" /></Field>
        <Field label="Floor"><select value={edit.floor} onChange={(e) => setEdit({ ...edit, floor: e.target.value })}>{Object.entries(FLOORS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        <Field label="Type (optional)"><input value={edit.kind || ""} onChange={(e) => setEdit({ ...edit, kind: e.target.value })} placeholder="Mixer, filling, packing…" /></Field>
        <Field label="Capacity in kg (optional)"><input type="number" value={edit.capacity_kg} onChange={(e) => setEdit({ ...edit, capacity_kg: e.target.value })} /></Field>
        <Field label="Note (optional)"><input value={edit.note || ""} onChange={(e) => setEdit({ ...edit, note: e.target.value })} /></Field>
        {edit.id && <label><input type="checkbox" checked={edit.active} onChange={(e) => setEdit({ ...edit, active: e.target.checked })} /> In use (untick to switch off; old batches keep it)</label>}
      </Modal>}
    </div>
  );
}

const istDate = (d) => new Date(d.getTime() + 5.5 * 3600e3).toISOString().slice(0, 10);
const stamp = (day, hhmm) => new Date(`${day}T${hhmm}:00+05:30`).toISOString();

function Downtime() {
  const [day, setDay] = useState(today()); const [list, setList] = useState(null); const [machines, setMachines] = useState([]); const [plans, setPlans] = useState([]);
  const [f, setF] = useState({ floor: "ground", machine: "", plan: "", from: "", to: "", reason: "breakdown", note: "" });
  const load = useCallback(async () => { const r = await rpc("prod_downtime_list", { p_from: day, p_to: day }); setList(r.ok ? r.data : []); }, [day]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { rpc("prod_machine_list").then((r) => r.ok && setMachines(r.data.filter((m) => m.active))); rpc("prod_plan_list", { p_date: today() }).then((r) => r.ok && setPlans(r.data.filter((p) => p.status !== "cancelled"))); }, []);
  const add = async () => {
    const r = await run(supabase.rpc("prod_downtime_add", { p_floor: f.floor, p_machine: f.machine || null, p_plan: f.plan || null, p_start: stamp(day, f.from), p_end: stamp(day, f.to), p_reason: f.reason, p_note: f.note }), "Downtime saved");
    if (r.ok) { setF({ ...f, from: "", to: "", note: "", plan: "" }); load(); }
  };
  const byReason = downtimeByReason(list);
  return (
    <div>
      <p className="small-muted">Enter each stop once, with the times it began and ended. Entries are kept for audit and cannot be changed; for a mistake add a note in a new entry.</p>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "8px 0" }}>
        <input type="date" value={day} max={today()} onChange={(e) => setDay(e.target.value)} />
        <select value={f.floor} onChange={(e) => setF({ ...f, floor: e.target.value, machine: "" })}>{Object.entries(FLOORS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <select value={f.machine} onChange={(e) => setF({ ...f, machine: e.target.value })}><option value="">Machine (optional)</option>{machines.filter((m) => m.floor === f.floor).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select>
        <select value={f.plan} onChange={(e) => setF({ ...f, plan: e.target.value })}><option value="">Batch (optional)</option>{plans.filter((p) => p.floor === f.floor).map((p) => <option key={p.id} value={p.id}>{p.name} {p.batch_no || ""}</option>)}</select>
        <label>From <input type="time" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></label>
        <label>To <input type="time" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></label>
        <select value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })}>{Object.entries(REASONS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <input placeholder="Note (what happened)" value={f.note} maxLength={300} onChange={(e) => setF({ ...f, note: e.target.value })} style={{ minWidth: 220 }} />
        <button className="btn-primary" disabled={!f.from || !f.to} onClick={add}>Save downtime</button>
      </div>
      {list === null ? <Empty>Loading…</Empty> : list.length === 0 ? <Empty>No downtime entered for this day.</Empty> : <>
        <p><b>Total {hm(list.reduce((a, d) => a + d.minutes, 0))}</b> · {byReason.map(([r, m]) => `${REASONS[r]} ${hm(m)}`).join(" · ")}</p>
        <div className="table-wrap"><table className="tbl"><thead><tr><th>From – to</th><th>Floor</th><th>Machine</th><th>Batch</th><th>Reason</th><th>Minutes</th><th>Note</th><th>By</th></tr></thead>
          <tbody>{list.map((d) => <tr key={d.id}><td>{new Date(d.started_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} – {new Date(d.ended_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</td><td>{FLOORS[d.floor]}</td><td>{d.machine || "—"}</td><td>{d.product || "—"}</td><td>{REASONS[d.reason]}</td><td>{d.minutes}</td><td>{d.note || ""}</td><td>{d.by_name}</td></tr>)}</tbody></table></div></>}
    </div>
  );
}

function Actual() {
  const [from, setFrom] = useState(istDate(new Date(Date.now() - 6 * 86400e3))); const [to, setTo] = useState(today());
  const [rows, setRows] = useState(null); const [dt, setDt] = useState([]); const [pk, setPk] = useState([]);
  useEffect(() => { setRows(null); rpc("prod_pack_report", { p_from: from, p_to: to }).then((r) => r.ok && setPk(r.data)); rpc("prod_actual_report", { p_from: from, p_to: to }).then((r) => setRows(r.ok ? r.data : [])); rpc("prod_downtime_list", { p_from: from, p_to: to }).then((r) => r.ok && setDt(r.data)); }, [from, to]);
  const sum = useMemo(() => summarise(rows || []), [rows]); const reasons = downtimeByReason(dt);
  const csv = () => { const h = ["Date", "Floor", "Product", "Batch no", "Machine", "Planned kg", "Output kg", "Difference kg", "Status", "Downtime min"]; const esc = (v) => { v = String(v ?? ""); if (/^[=+\-@]/.test(v)) v = "'" + v; return '"' + v.replace(/"/g, '""') + '"'; };
    const body = rows.map((r) => [r.plan_date, FLOORS[r.floor], r.product, r.batch_no, r.machine, r.planned_kg, r.output_kg, rowVariance(r), r.status, r.downtime_min].map(esc).join(","));
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob(["\ufeff" + [h.map(esc).join(","), ...body].join("\n")], { type: "text/csv" })); a.download = `plan-vs-actual-${from}-to-${to}.csv`; a.click(); };
  return (
    <div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
        <label>From <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label>To <input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <button className="btn-ghost" disabled={!rows?.length} onClick={csv}>Download for Excel</button>
      </div>
      {rows === null ? <Empty>Loading…</Empty> : <>
        <div className="table-wrap"><table className="tbl"><thead><tr><th>Floor</th><th>Batches planned</th><th>Done</th><th>Running</th><th>Not started</th><th>Cancelled</th><th>Planned kg</th><th>Output kg (done)</th><th>Yield</th><th>Downtime</th></tr></thead>
          <tbody>{[["ground", "Ground floor"], ["first", "First floor"], ["second", "Second floor"], ["all", "All floors"]].map(([k, l]) => { const s = sum[k]; return <tr key={k} style={k === "all" ? { fontWeight: 700 } : undefined}><td>{l}</td><td>{s.batches}</td><td>{s.done}{s.donePct != null ? ` (${s.donePct}%)` : ""}</td><td>{s.running}</td><td>{s.notStarted}</td><td>{s.cancelled}</td><td>{s.plannedKg}</td><td>{s.outputKg}</td><td>{s.yieldPct != null ? s.yieldPct + "%" : "—"}</td><td>{hm(s.downtime)}</td></tr>; })}</tbody></table></div>
        <p className="small-muted">Yield = output kg ÷ planned kg, for finished batches that have an output entered. Cancelled batches are left out of the planned total.</p>
        {pk.length > 0 && (() => { const t = summarisePack(pk); return <>
          <h4 style={{ marginTop: 16 }}>Packing</h4>
          <p>{t.jobs} jobs ({t.done} finished{t.cancelled ? `, ${t.cancelled} cancelled` : ""}) · target {t.target} pcs · filled {t.filled} · packed <b>{t.packed}</b>{t.packedPct != null ? ` (${t.packedPct}% of target)` : ""} · rejected {t.rejected}{t.rejectPct != null ? ` (${t.rejectPct}% of filled)` : ""}</p>
          <div className="table-wrap"><table className="tbl"><thead><tr><th>Date</th><th>Floor</th><th>Product</th><th>Pack</th><th>Target</th><th>Filled</th><th>Packed</th><th>Rejected</th><th>Bulk loss</th><th>Status</th></tr></thead>
            <tbody>{pk.map((j) => { const c = packReconcile(j, [{ kind: "filled", qty: j.filled }, ...(j.leftover_kg != null ? [{ kind: "leftover_kg", qty: j.leftover_kg }] : [])]); return <tr key={j.id} style={j.status === "cancelled" ? { opacity: 0.5 } : undefined}><td>{j.job_date}</td><td>{FLOORS[j.floor]}</td><td>{j.product}{j.batch_no ? ` · ${j.batch_no}` : ""}</td><td>{j.pack_text}</td><td>{j.target_pcs}</td><td>{j.filled}</td><td>{j.packed}</td><td>{j.rejected}</td><td>{c.loss != null ? `${c.loss} kg (${c.lossPct}%)` : "—"}</td><td>{j.status.replace("_", " ")}</td></tr>; })}</tbody></table></div></>; })()}
        {reasons.length > 0 && <p><b>Downtime by reason:</b> {reasons.map(([r, m]) => `${REASONS[r]} ${hm(m)}`).join(" · ")}</p>}
        {rows.length === 0 ? <Empty>No batches planned in these dates.</Empty> :
          <div className="table-wrap"><table className="tbl"><thead><tr><th>Date</th><th>Floor</th><th>Product</th><th>Batch</th><th>Machine</th><th>Planned kg</th><th>Output kg</th><th>Difference</th><th>Status</th><th>Downtime</th></tr></thead>
            <tbody>{rows.map((r) => { const v = rowVariance(r); return <tr key={r.id} style={r.status === "cancelled" ? { opacity: 0.5 } : undefined}><td>{r.plan_date}</td><td>{FLOORS[r.floor]}</td><td>{r.product}</td><td>{r.batch_no || "—"}</td><td>{r.machine || "—"}</td><td>{r.planned_kg}</td><td>{r.output_kg ?? "—"}</td><td style={v != null ? { color: v < 0 ? "crimson" : "green" } : undefined}>{v != null ? (v > 0 ? "+" : "") + v : "—"}</td><td>{r.status.replace("_", " ")}</td><td>{r.downtime_min ? hm(r.downtime_min) : "—"}</td></tr>; })}</tbody></table></div>}
      </>}
    </div>
  );
}

function Packing({ planner, batch }) {
  const [day, setDay] = useState(today()); const [rows, setRows] = useState(null); const [add, setAdd] = useState(false); const [open, setOpen] = useState(null);
  const load = useCallback(async () => { const r = await rpc("prod_pack_list", { p_date: day }); setRows(r.ok ? r.data : []); }, [day]);
  useEffect(() => { load(); }, [load]);
  const cancel = async (j) => { const reason = window.prompt("Reason for cancelling " + j.product + "?"); if (!reason) return; const r = await run(supabase.rpc("prod_pack_cancel", { p_job: j.id, p_reason: reason }), "Cancelled"); if (r.ok) load(); };
  return (
    <div>
      <div style={{ display: "flex", gap: 8, marginBottom: 10 }}>
        {planner && <input type="date" value={day} onChange={(e) => setDay(e.target.value)} />}
        {planner && <button className="btn-primary" onClick={() => setAdd(true)}>＋ Plan packing</button>}
      </div>
      {rows === null ? <Empty>Loading…</Empty> : rows.length === 0 ? <Empty>No packing is planned {planner ? "for this day" : "for today"}.</Empty> :
        <div className="table-wrap"><table className="tbl"><thead><tr><th>Floor</th><th>Product</th><th>Pack</th><th>Target pcs</th><th>Filled</th><th>Packed</th><th>Rejected</th><th>Machine</th><th>Status</th><th></th></tr></thead>
          <tbody>{rows.map((j) => <tr key={j.id}><td>{FLOORS[j.floor]}</td><td>{j.product}{j.batch_no ? <span className="small-muted"> · {j.batch_no}</span> : null}</td><td>{j.pack_text}</td><td>{j.target_pcs}{j.order_id ? <div className="small-muted" title="Packed so far on finished jobs of this Third-Party order">order: {j.order_packed} of {j.order_qty ?? "?"}{j.order_status ? " · " + j.order_status : ""}</div> : null}</td><td>{j.filled}</td><td>{j.packed}</td><td>{j.rejected}</td><td>{j.machine || "—"}</td><td>{j.status.replace("_", " ")}{j.cancel_reason ? " — " + j.cancel_reason : ""}</td>
            <td>{j.status !== "cancelled" && <button className="fx-mini" onClick={() => setOpen(j.id)}>Open</button>} {planner && j.status === "planned" && <button className="fx-mini" onClick={async () => { if (await moveDate("this packing job", j.id, j.job_date, "prod_pack_move", "p_job")) load(); }}>Move</button>} {planner && (j.status === "planned" || j.status === "in_progress") && <button className="fx-mini" onClick={() => cancel(j)}>Cancel</button>}</td></tr>)}</tbody></table></div>}
      {planner && <Suggested onAccept={(p) => setAdd(p)} />}
      {add && <PackAdd day={day} preset={add === true ? null : add} onClose={() => { setAdd(false); load(); }} />}
      {open && <PackSheet id={open} canEnter={batch} onClose={() => { setOpen(null); load(); }} />}
    </div>
  );
}

function PackAdd({ day, onClose, preset }) {
  const [src, setSrc] = useState(null); const [machines, setMachines] = useState([]); const [oq, setOq] = useState(""); const [grp, setGrp] = useState("");
  const [f, setF] = useState({ plan: "", order: "", product: "", pack_text: "", unit: "g", unit_size: "", target: "", floor: "ground", machine: "", batch_no: "", date: day, ...(preset || {}) }); const [hb, setHb] = useState(preset?.hbObj || null);
  useEffect(() => { rpc("prod_pack_sources").then((r) => r.ok && setSrc(r.data)); rpc("prod_machine_list").then((r) => r.ok && setMachines(r.data.filter((m) => m.active))); }, []);
  const set = (p) => setF((x) => ({ ...x, ...p }));
  const guess = (t) => { const m = String(t || "").toLowerCase().match(/([\d.]+)\s*(ml|ltr|l|gm|g|kg)\b/); if (!m) return {}; const n = Number(m[1]); const u = m[2]; return u === "ml" ? { unit: "ml", unit_size: n } : u === "ltr" || u === "l" ? { unit: "ml", unit_size: n * 1000 } : u === "kg" ? { unit: "g", unit_size: n * 1000 } : { unit: "g", unit_size: n }; };
  const pickBatch = (id) => { const b = src?.batches.find((x) => x.id === id); set(b ? { plan: id, product: b.product, batch_no: b.batch_no || "" } : { plan: "" }); };
  const pickOrder = (id) => { const o = src?.orders.find((x) => x.id === id); set(o ? { order: id, product: f.product || o.brand || "", pack_text: o.pack_size || "", target: o.qty ? String(Math.round(o.qty)) : f.target, ...guess(o.pack_size) } : { order: "" }); };
  const batch = src?.batches.find((x) => x.id === f.plan);
  const save = async () => {
    const r = await run(supabase.rpc("prod_pack_add", { p_date: f.date, p_plan: f.plan || null, p_order: f.order || null, p_product: f.product, p_pack_text: f.pack_text, p_unit: f.unit_size ? f.unit : null, p_unit_size: f.unit_size ? Number(f.unit_size) : null, p_target: Number(f.target), p_floor: f.floor, p_machine: f.machine || null, p_batch_no: hb ? null : (f.batch_no || null), p_hub_batch: hb?.id || null }), "Packing planned");
    if (r.ok) onClose();
  };
  return (
    <Modal title="Plan packing" onClose={onClose} actions={<><button className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={normName(f.product).length < 2 || !f.pack_text || !(Number(f.target) > 0)} onClick={save}>Save</button></>}>
      {!src ? <Empty>Loading…</Empty> : <>
        <Field label="Bulk from a finished batch (marked done, last 45 days)"><select style={FIT} value={f.plan} onChange={(e) => pickBatch(e.target.value)}><option value="">— none / other bulk —</option>{src.batches.map((b) => <option key={b.id} value={b.id}>{clip(`${b.product}${b.party_name ? ` (${b.party_name})` : ""} · ${b.batch_no || "no batch no."} · ${b.plan_date} · ${b.output_kg ?? "?"} kg`)}</option>)}</select></Field>
        <Field label="Third-Party order (optional, fills product, pack and quantity)">
          <div style={{ marginBottom: 4 }}><PackGroupTabs value={grp} onChange={setGrp} counts={groupCounts(src.orders, GRP)} /></div>
          <input placeholder="Search by brand, party or pack…" value={oq} onChange={(e) => setOq(e.target.value)} style={FIT} />
          <select style={{ ...FIT, marginTop: 4 }} value={f.order} onChange={(e) => pickOrder(e.target.value)}><option value="">— none —</option>{src.orders.filter((o) => ((!grp || GRP(o) === grp) && (!oq || `${o.brand} ${o.company} ${o.pack_size}`.toLowerCase().includes(oq.toLowerCase()))) || o.id === f.order).slice(0, 80).map((o) => <option key={o.id} value={o.id}>{clip(`${o.urgent ? "URGENT · " : ""}${o.brand} · ${o.company} · ${o.pack_size} · ${o.qty ?? "?"} · ${o.order_date}`)}</option>)}</select>
          {src.orders.length > 80 && <div className="small-muted">Showing the first 80 matches: type to narrow the list.</div>}</Field>
        <Field label="Product"><input style={FIT} value={f.product} onChange={(e) => set({ product: e.target.value })} /></Field>
        <Field label="Pack size (as written, e.g. 100 ml bottle)"><input style={FIT} value={f.pack_text} onChange={(e) => set({ pack_text: e.target.value, ...guess(e.target.value) })} /></Field>
        <Field label="Content per piece (for the bulk check)"><div style={{ display: "flex", gap: 6 }}><input type="number" value={f.unit_size} onChange={(e) => set({ unit_size: e.target.value })} style={{ width: 110 }} /><select value={f.unit} onChange={(e) => set({ unit: e.target.value })}><option value="g">g</option><option value="ml">ml</option></select></div></Field>
        <Field label="Target pieces"><input type="number" value={f.target} onChange={(e) => set({ target: e.target.value })} /></Field>
        <Field label="Batch number (from Batch Detail)" hint={hb ? null : "Pick it from Batch Detail. If it is not there yet, type it below; it will be marked as not in Batch Detail."}><BatchPick value={hb} onPick={(b) => { setHb(b); if (b) set({ batch_no: b.batch_no, product: f.product || b.product_name, pack_text: f.pack_text || b.pack_size || "", target: f.target || (b.pieces ? String(b.pieces) : "") }); }} />{!hb && <input style={{ ...FIT, marginTop: 4 }} placeholder="Or type a batch number" value={f.batch_no} onChange={(e) => set({ batch_no: e.target.value })} />}</Field>
        <Field label="Date"><input type="date" value={f.date} onChange={(e) => set({ date: e.target.value })} /></Field>
        <Field label="Floor"><select value={f.floor} onChange={(e) => set({ floor: e.target.value, machine: "" })}>{Object.entries(FLOORS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        <Field label="Machine (optional)"><select value={f.machine} onChange={(e) => set({ machine: e.target.value })}><option value="">—</option>{machines.filter((m) => m.floor === f.floor).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></Field>
        {batch && f.unit_size && Number(f.target) > 0 && batch.output_kg ? <p className="small-muted">The target needs about {Math.round(Number(f.target) * Number(f.unit_size)) / 1000} kg; the batch made {batch.output_kg} kg.</p> : null}
      </>}
    </Modal>
  );
}

function PackSheet({ id, canEnter, onClose }) {
  const [j, setJ] = useState(null); const [v, setV] = useState({ kind: "filled", qty: "", note: "" });
  const load = useCallback(async () => { const r = await rpc("prod_pack_get", { p_job: id }); if (!r.ok) { onClose(); return; } setJ(r.data); }, [id]); // eslint-disable-line
  useEffect(() => { load(); }, [load]);
  if (!j) return <Modal title="Opening…" onClose={onClose}><Empty>Loading…</Empty></Modal>;
  const rec = packReconcile(j, j.entries); const started = j.status === "in_progress";
  const KIND = { filled: "Filled", packed: "Packed", rejected: "Rejected", leftover_kg: "Bulk left over (kg)", note: "Remark" };
  const mark = async (s) => { const r = await rpc("prod_pack_status", { p_job: id, p_status: s }); if (r.ok) { if (r.data?.message) toast(r.data.message); load(); } };
  const addE = async () => { const r = await run(supabase.rpc("prod_pack_entry_add", { p_job: id, p_kind: v.kind, p_qty: v.kind === "note" ? null : Number(v.qty), p_note: v.kind === "note" ? v.note : null }), "Saved"); if (r.ok) { setV({ ...v, qty: "", note: "" }); load(); } };
  return (
    <Modal title={`${j.product} — ${j.pack_text}`} onClose={onClose} xl>
      <p className="small-muted">{FLOORS[j.floor]} · target {j.target_pcs} pcs{j.batch_no ? " · batch " + j.batch_no : ""}{j.bulk_kg ? ` · bulk ${j.bulk_kg} kg` : ""}{j.unit_size ? ` · ${j.unit_size} ${j.unit} per piece` : ""}</p>
      <div className="table-wrap"><table className="tbl"><tbody>
        <tr><td>Filled</td><td><b>{rec.filled}</b></td><td>Packed</td><td><b>{rec.packed}</b>{rec.pctTarget != null ? ` (${rec.pctTarget}% of target)` : ""}</td><td>Rejected</td><td><b>{rec.rejected}</b></td></tr>
        <tr><td>Bulk used</td><td>{rec.used ?? "—"}{rec.used != null ? " kg" : ""}</td><td>Should hold</td><td>{rec.expected ?? "—"}{rec.expected != null ? " kg" : ""}</td><td>Loss</td><td style={rec.lossPct > 3 ? { color: "crimson" } : undefined}>{rec.loss != null ? `${rec.loss} kg (${rec.lossPct}%)` : "—"}</td></tr></tbody></table></div>
      {!started && j.status === "planned" && canEnter && <button className="btn-primary" onClick={() => mark("in_progress")}>Start packing</button>}
      {started && canEnter && <div style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "10px 0" }}>
        <select value={v.kind} onChange={(e) => setV({ ...v, kind: e.target.value })}>{Object.entries(KIND).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        {v.kind === "note" ? <input placeholder="Remark" value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} style={{ minWidth: 240 }} /> : <input type="number" step={v.kind === "leftover_kg" ? "0.1" : "1"} placeholder={v.kind === "leftover_kg" ? "kg" : "pieces"} value={v.qty} onChange={(e) => setV({ ...v, qty: e.target.value })} style={{ width: 120 }} />}
        <button className="btn-ghost" disabled={v.kind === "note" ? !normName(v.note) : v.qty === ""} onClick={addE}>Save</button>
        <button className="btn-primary" onClick={() => { if (window.confirm("Finish this packing job? It cannot be reopened.")) mark("done"); }}>Finish job</button>
      </div>}
      {j.entries.length > 0 && <ul className="small-muted">{j.entries.map((e) => <li key={e.id}>{new Date(e.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} · {e.by_name} · {KIND[e.kind]}: {e.kind === "note" ? e.note : e.qty}</li>)}</ul>}
    </Modal>
  );
}

// Suggested packing: open Third-Party orders whose packing material is Available / Partial, with the pieces still to pack and the bulk / batch number found for them.
const GRP = (o) => groupOf(o, o.items);
function Suggested({ onAccept }) {
  const [grp, setGrp] = useState("");
  const [data, setData] = useState(null); const [open, setOpen] = useState(true);
  const key = "pack-skip-" + today(); const [skip, setSkip] = useState(() => { try { return JSON.parse(localStorage.getItem(key) || "[]"); } catch { return []; } });
  useEffect(() => { rpc("prod_pack_suggestions").then((r) => setData(r.ok ? r.data : { orders: [], velite: [] })); }, []);
  const doSkip = (id) => { const n = [...skip, id]; setSkip(n); try { localStorage.setItem(key, JSON.stringify(n)); } catch { /* ignore */ } };
  if (!data) return null;
  const guess = (t) => { const m = String(t || "").toLowerCase().match(/([\d.]+)\s*(ml|ltr|l|gm|g|kg)\b/); if (!m) return {}; const n = Number(m[1]), u = m[2]; return u === "ml" ? { unit: "ml", unit_size: n } : u === "ltr" || u === "l" ? { unit: "ml", unit_size: n * 1000 } : u === "kg" ? { unit: "g", unit_size: n * 1000 } : { unit: "g", unit_size: n }; };
  const open0 = data.orders.filter((o) => !skip.includes(o.order_id)), orders = grp ? open0.filter((o) => GRP(o) === grp) : open0; const ready = orders.filter((o) => o.material === "Available"), partial = orders.filter((o) => o.material === "Partial");
  const accept = (o) => onAccept({ order: o.order_id, product: o.brand || "", pack_text: o.pack_size || "", target: String(Math.round(o.remaining)), ...guess(o.pack_size), plan: o.bulk_batch?.plan_id || "", batch_no: o.batch_detail?.batch_no || o.bulk_batch?.batch_no || "", hbObj: o.batch_detail ? { id: o.batch_detail.id, batch_no: o.batch_detail.batch_no, product_name: o.brand, pack_size: o.batch_detail.pack_size } : null, ...(o.last_line ? { floor: o.last_line.floor, machine: o.last_line.machine_id || "" } : {}) });
  const Row = ({ o }) => (
    <tr><td><span className={o.urgent ? "tp-urgent" : undefined}>{o.brand}</span><div className="small-muted">{o.company}</div></td><td>{o.pack_size || "—"}</td><td>{o.remaining}{o.remaining < o.order_qty ? <span className="small-muted"> of {o.order_qty}</span> : null}</td>
      <td>{o.exp_date || "—"}{o.go ? " · GO" : ""}</td>
      <td>{o.batch_detail ? <>Batch <b>{o.batch_detail.batch_no}</b></> : o.bulk_batch?.batch_no ? <>Batch <b>{o.bulk_batch.batch_no}</b></> : <span style={{ color: "#b45309" }}>no bulk found</span>}{o.bulk_batch?.output_kg ? <div className="small-muted">{o.bulk_batch.output_kg} kg finished</div> : null}</td>
      <td><button className="fx-mini" onClick={() => accept(o)}>Accept</button> <button className="fx-mini" onClick={() => doSkip(o.order_id)}>Skip today</button></td></tr>
  );
  const head = <thead><tr><th>Product / party</th><th>Pack</th><th>Pieces to pack</th><th>Dispatch by</th><th>Bulk / batch</th><th></th></tr></thead>;
  // tubes first, then non-tube, then the ones nobody can tell yet; each under its own heading
  const byGroup = (list) => PACK_GROUPS.map(([k, l]) => [k, l, list.filter((o) => GRP(o) === k)]).filter((x) => x[2].length).map(([k, l, x]) => (
    <tbody key={k}><tr><td colSpan={6} style={{ background: "#eef2ff", fontWeight: 700 }}>{l} ({x.length})</td></tr>{x.map((o) => <Row key={o.order_id} o={o} />)}</tbody>));
  return (
    <div style={{ marginTop: 18 }}>
      <h4 style={{ cursor: "pointer" }} onClick={() => setOpen(!open)}>{open ? "▾" : "▸"} Suggested packing ({ready.length} ready, {partial.length} partly ready{data.velite.length ? `, ${data.velite.length} Velite batches not yet packed` : ""})</h4>
      {open && <>
        <p className="small-muted">Open Third-Party orders with packing material ready, oldest first (urgent orders come first, then those with a dispatch date, soonest first). Nothing is saved until you press Accept and Save. Please ask the Third-Party team to fill the expected dispatch date.</p>
        <div style={{ margin: "6px 0 10px" }}><PackGroupTabs value={grp} onChange={setGrp} counts={groupCounts(open0, GRP)} /></div>
        {ready.length > 0 && <><b>Packing material ready</b><div className="table-wrap"><table className="tbl">{head}{byGroup(ready)}</table></div></>}
        {partial.length > 0 && <><b>Packing material partly ready (start with what is available)</b><div className="table-wrap"><table className="tbl">{head}{byGroup(partial)}</table></div></>}
        {ready.length + partial.length === 0 && <Empty>No open Third-Party order is waiting for packing.</Empty>}
        {data.velite.length > 0 && <><b>Velite batches finished, not yet packed</b><div className="table-wrap"><table className="tbl"><thead><tr><th>Product</th><th>Batch</th><th>Finished</th><th>Output kg</th><th></th></tr></thead><tbody>{data.velite.map((v) => <tr key={v.plan_id}><td>{v.product}</td><td>{v.batch_no || "—"}</td><td>{v.plan_date}</td><td>{v.output_kg ?? "—"}</td><td><button className="fx-mini" onClick={() => onAccept({ plan: v.plan_id, product: v.product, batch_no: v.batch_no || "" })}>Accept</button></td></tr>)}</tbody></table></div></>}
      </>}
    </div>
  );
}
