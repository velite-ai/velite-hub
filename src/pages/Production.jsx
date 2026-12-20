import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "../supabase";
import { useData, run, toast } from "../lib/data";
import { Modal, Field, Empty, useConfirm } from "../components/ui";
import { parseRows, parseText, checkFormula, normName } from "../lib/prodFormula";

// Production: formulas (Velite / Third-party), the day's plan, and the batch sheet the chemist works from.
// Formulas are kept per 100 kg. Only owners see the formula list; the chemist sees only what is planned for today, while access is on.
const FLOORS = { ground: "Ground floor", first: "First floor", second: "Second floor" };
const rpc = (n, a) => run(supabase.rpc(n, a));
const today = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);

export default function Production() {
  const { isOwner, me } = useData();
  const planner = isOwner || !!me.production_plan_access, batch = isOwner || !!me.production_access;
  const tabs = [...(batch ? [["today", "Today's batches"]] : []), ...(planner ? [["plan", "Plan"]] : []), ...(isOwner ? [["formulas", "Formulas"], ["machines", "Machines"], ["access", "Access & audit"]] : [])];
  const [tab0, setTab] = useState(null); const tab = tabs.some(([k]) => k === tab0) ? tab0 : tabs[0]?.[0];
  return (
    <div>
      <h2>🏭 Production</h2>
      <div className="subtabs" style={{ display: "flex", gap: 6, margin: "8px 0 14px", flexWrap: "wrap" }}>
        {tabs.map(([k, l]) => <button key={k} className={tab === k ? "btn-primary" : "btn-ghost"} onClick={() => setTab(k)}>{l}</button>)}
      </div>
      {tab === "today" && <Today />}
      {tab === "plan" && planner && <Plan />}
      {tab === "formulas" && isOwner && <Formulas />}
      {tab === "machines" && isOwner && <Machines />}
      {tab === "access" && isOwner && <Access />}
    </div>
  );
}

function Today() {
  const { isOwner } = useData();
  const [day, setDay] = useState(today()); const [rows, setRows] = useState(null); const [open, setOpen] = useState(null);
  const load = useCallback(async () => { const r = await rpc("prod_plan_list", { p_date: day }); setRows(r.ok ? r.data : []); }, [day]);
  useEffect(() => { load(); }, [load]);
  return (
    <div>
      {isOwner && <div style={{ marginBottom: 10 }}><input type="date" value={day} onChange={(e) => setDay(e.target.value)} /></div>}
      {rows === null ? <Empty>Loading…</Empty> : rows.length === 0 ? <Empty>No batch is planned for today.</Empty> : (
        <div className="table-wrap"><table className="tbl"><thead><tr><th>Floor</th><th>Product</th><th>Batch kg</th><th>Batch no.</th><th>Machine</th><th>Status</th><th></th></tr></thead>
          <tbody>{rows.map((p) => <tr key={p.id}><td>{FLOORS[p.floor]}</td><td>{p.name}{p.kind === "third_party" ? <span className="small-muted"> · {p.party_name}</span> : null}</td><td>{p.batch_kg}</td><td>{p.batch_no || "—"}</td><td>{p.machine || "—"}</td><td>{p.status.replace("_", " ")}</td>
            <td>{p.status !== "cancelled" && <button className="fx-mini" onClick={() => setOpen(p.id)}>Open</button>}</td></tr>)}</tbody></table></div>)}
      {open && <BatchSheet id={open} onClose={() => { setOpen(null); load(); }} />}
    </div>
  );
}

function BatchSheet({ id, onClose }) {
  const { me } = useData();
  const [b, setB] = useState(null); const [ent, setEnt] = useState([]); const [ticks, setTicks] = useState({}); const [out, setOut] = useState(""); const [note, setNote] = useState("");
  const load = useCallback(async () => { const r = await rpc("prod_plan_open", { p_plan: id }); if (!r.ok) { onClose(); return; } setB(r.data); const e = await rpc("prod_entries", { p_plan: id }); if (e.ok) setEnt(e.data); }, [id]); // eslint-disable-line
  useEffect(() => { load(); }, [load]);
  if (!b) return <Modal title="Opening…" onClose={onClose}><Empty>Loading…</Empty></Modal>;
  const started = b.status === "in_progress", done = b.status === "done";
  const setT = (sr, k, v) => setTicks((t) => ({ ...t, [sr]: { ...(t[sr] || {}), [k]: v } }));
  const save = async (entry, msg) => { const r = await rpc("prod_entry_add", { p_plan: id, p_entry: entry }); if (r.ok) { toast(msg); load(); } return r.ok; };
  const saveWeighing = async () => {
    const lines = b.lines.map((l) => ({ sr: l.sr, ingredient: l.ingredient, required: l.qty, actual: ticks[l.sr]?.actual ?? "", lot: ticks[l.sr]?.lot ?? "" }));
    if (lines.some((l) => l.actual === "")) { toast("Enter the weight taken for every ingredient", "err"); return; }
    if (await save({ type: "weighing", lines }, "Weighing saved")) setTicks({});
  };
  const mark = async (s) => { const r = await rpc("prod_plan_status", { p_plan: id, p_status: s }); if (r.ok) load(); };
  const wm = (me?.full_name || "") + " · " + new Date().toLocaleDateString();
  return (
    <Modal title={`${b.name} — ${b.batch_kg} kg${b.batch_no ? " · " + b.batch_no : ""}`} onClose={onClose} xl cls="prod-sheet">
      <div style={{ position: "relative", userSelect: "none" }} onCopy={(e) => e.preventDefault()} onContextMenu={(e) => e.preventDefault()}>
        <style>{`@media print{.prod-sheet{display:none!important}} .prod-wm{position:absolute;inset:0;pointer-events:none;opacity:.07;font-size:28px;transform:rotate(-20deg);display:flex;flex-wrap:wrap;gap:60px;overflow:hidden}`}</style>
        <div className="prod-wm" aria-hidden>{Array.from({ length: 24 }).map((_, i) => <span key={i}>{wm}</span>)}</div>
        <p className="small-muted">{FLOORS[b.floor]} · formula version {b.version} · {b.kind === "third_party" ? "Third-party: " + b.party_name : "Velite"} · Weigh in total {b.weigh_total} kg to make {b.batch_kg} kg{b.weigh_total > b.batch_kg ? " (extra is water lost by evaporation)" : ""}</p>
        <div className="table-wrap"><table className="tbl"><thead><tr><th>#</th><th>Ingredient</th><th>Required (kg)</th>{started && <><th>Weight taken (kg)</th><th>Lot / batch</th></>}</tr></thead>
          <tbody>{b.lines.map((l) => <tr key={l.sr}><td>{l.sr}</td><td>{l.ingredient}</td><td><b>{l.qty}</b></td>
            {started && <><td><input type="number" step="0.001" style={{ width: 100 }} value={ticks[l.sr]?.actual ?? ""} onChange={(e) => setT(l.sr, "actual", e.target.value)} /></td><td><input style={{ width: 120 }} value={ticks[l.sr]?.lot ?? ""} onChange={(e) => setT(l.sr, "lot", e.target.value)} /></td></>}</tr>)}</tbody></table></div>
        {!started && !done && <button className="btn-primary" onClick={() => mark("in_progress")}>Start this batch</button>}
        {started && <div style={{ marginTop: 10 }}><button className="btn-primary" onClick={saveWeighing}>Save weighing</button></div>}
        {(started || done) && <>
          <h4 style={{ marginTop: 16 }}>Notes and output</h4>
          {started && <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <input placeholder="Remark (process step, issue, time…)" value={note} onChange={(e) => setNote(e.target.value)} style={{ flex: 1, minWidth: 220 }} />
            <button className="btn-ghost" disabled={!normName(note)} onClick={async () => { if (await save({ type: "note", text: note }, "Saved")) setNote(""); }}>Add remark</button>
            <input type="number" step="0.1" placeholder="Output kg" value={out} onChange={(e) => setOut(e.target.value)} style={{ width: 110 }} />
            <button className="btn-ghost" disabled={!out} onClick={async () => { if (await save({ type: "output", kg: Number(out) }, "Output saved")) setOut(""); }}>Save output</button>
            <button className="btn-primary" onClick={() => { if (window.confirm("Finish this batch? It cannot be reopened.")) mark("done"); }}>Finish batch</button>
          </div>}
          {ent.length > 0 && <ul className="small-muted" style={{ marginTop: 8 }}>{ent.map((e) => <li key={e.id}>{new Date(e.at).toLocaleTimeString()} · {e.by_name} · {e.entry.type === "weighing" ? `weighing of ${e.entry.lines.length} ingredients` : e.entry.type === "output" ? `output ${e.entry.kg} kg` : e.entry.text}</li>)}</ul>}
        </>}
      </div>
    </Modal>
  );
}

function Plan() {
  const [day, setDay] = useState(today()); const [rows, setRows] = useState(null); const [forms, setForms] = useState([]); const [ask, dlg] = useConfirm();
  const [f, setF] = useState({ floor: "ground", formula: "", kg: "", batch_no: "", machine: "" }); const [machines, setMachines] = useState([]);
  const load = useCallback(async () => { const r = await rpc("prod_plan_list", { p_date: day }); setRows(r.ok ? r.data : []); }, [day]);
  useEffect(() => { load(); rpc("prod_formula_list").then((r) => r.ok && setForms(r.data)); rpc("prod_machine_list").then((r) => r.ok && setMachines(r.data.filter((m) => m.active))); }, [load]);
  const add = async () => { const r = await run(supabase.rpc("prod_plan_add", { p_date: day, p_floor: f.floor, p_formula: f.formula, p_kg: Number(f.kg), p_batch_no: f.batch_no, p_machine: f.machine || null }), "Planned"); if (r.ok) { setF({ ...f, formula: "", kg: "", batch_no: "", machine: "" }); load(); } };
  const cancel = async (p) => { const reason = window.prompt("Reason for cancelling " + p.name + "?"); if (!reason) return; const r = await run(supabase.rpc("prod_plan_cancel", { p_plan: p.id, p_reason: reason }), "Cancelled"); if (r.ok) load(); };
  return (
    <div>{dlg}
      <input type="date" value={day} onChange={(e) => setDay(e.target.value)} />
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "12px 0" }}>
        <select value={f.floor} onChange={(e) => setF({ ...f, floor: e.target.value, machine: "" })}>{Object.entries(FLOORS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <select value={f.formula} onChange={(e) => setF({ ...f, formula: e.target.value })}><option value="">Choose product…</option>{forms.map((x) => <option key={x.id} value={x.id}>{x.name}{x.kind === "third_party" ? " (" + x.party_name + ")" : ""}</option>)}</select>
        <select value={f.machine} onChange={(e) => setF({ ...f, machine: e.target.value })}><option value="">Machine (optional)</option>{machines.filter((m) => m.floor === f.floor).map((m) => <option key={m.id} value={m.id}>{m.name}{m.capacity_kg ? ` · ${m.capacity_kg} kg` : ""}</option>)}</select>
        <input type="number" placeholder="Batch kg" value={f.kg} onChange={(e) => setF({ ...f, kg: e.target.value })} style={{ width: 110 }} />
        <input placeholder="Batch no." value={f.batch_no} onChange={(e) => setF({ ...f, batch_no: e.target.value })} style={{ width: 130 }} />
        <button className="btn-primary" disabled={!f.formula || !(Number(f.kg) > 0)} onClick={add}>Add to plan</button>
      </div>
      {rows === null ? <Empty>Loading…</Empty> : rows.length === 0 ? <Empty>Nothing planned for this day.</Empty> :
        <div className="table-wrap"><table className="tbl"><thead><tr><th>Floor</th><th>Product</th><th>kg</th><th>Batch no.</th><th>Machine</th><th>Status</th><th>Planned by</th><th></th></tr></thead>
          <tbody>{rows.map((p) => <tr key={p.id}><td>{FLOORS[p.floor]}</td><td>{p.name} <span className="small-muted">v{p.version}</span></td><td>{p.batch_kg}</td><td>{p.batch_no || "—"}</td><td>{p.machine || "—"}</td><td>{p.status.replace("_", " ")}{p.cancel_reason ? " — " + p.cancel_reason : ""}</td><td>{p.planned_by_name}</td>
            <td>{(p.status === "planned" || p.status === "in_progress") && <button className="fx-mini" onClick={() => cancel(p)}>Cancel</button>}</td></tr>)}</tbody></table></div>}
    </div>
  );
}

function Formulas() {
  const [list, setList] = useState(null); const [add, setAdd] = useState(false); const [view, setView] = useState(null); const [q, setQ] = useState(""); const [kind, setKind] = useState("all");
  const load = useCallback(async () => { const r = await rpc("prod_formula_list"); setList(r.ok ? r.data : []); }, []);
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
          <tbody>{shown.map((x) => <tr key={x.id}><td>{x.name}</td><td>{x.kind === "third_party" ? "Third-party · " + x.party_name : "Velite"}</td><td>v{x.version}</td><td>{x.ingredients}</td><td>{x.total}</td><td>{new Date(x.updated).toLocaleDateString()}</td><td><button className="fx-mini" onClick={() => open(x)}>View</button></td></tr>)}</tbody></table></div>}
      {add && <Upload onClose={() => { setAdd(false); load(); }} />}
      {view && <Modal title={`${view.name} — v${view.version}`} onClose={() => setView(null)}>
        <div className="table-wrap"><table className="tbl"><thead><tr><th>#</th><th>Ingredient</th><th>kg per 100 kg</th></tr></thead><tbody>{view.lines.map((l) => <tr key={l.sr}><td>{l.sr}</td><td>{l.ingredient}</td><td>{l.qty}</td></tr>)}<tr><td></td><td><b>Total</b></td><td><b>{view.total}</b></td></tr></tbody></table></div>
        <p className="small-muted">Versions: {view.versions.map((v) => `v${v.version} (${new Date(v.at).toLocaleDateString()}, ${v.by})`).join(" · ")}</p>
      </Modal>}
    </div>
  );
}

// Single paste or bulk file upload. Each product is checked first; blocked ones cannot be saved, flagged ones need a tick.
function Upload({ onClose }) {
  const [kind, setKind] = useState("velite"); const [party, setParty] = useState(""); const [parties, setParties] = useState([]);
  const [items, setItems] = useState([]); const [text, setText] = useState(""); const [busy, setBusy] = useState(false); const [res, setRes] = useState({});
  useEffect(() => { supabase.rpc("zq_parties").then(({ data }) => setParties((data || []).map((p) => p.name || p.display_name).filter(Boolean))); }, []);
  const addItems = (arr) => setItems((cur) => [...cur, ...arr.map((p) => ({ ...p, check: checkFormula(p), ok: false }))]);
  const fromText = () => { const p = parseText(text); if (!p.lines.length) { toast(p.notes[0] || "Nothing found. Paste the rows including the heading", "err"); return; } addItems([p]); setText(""); };
  const fromFile = async (file) => {
    if (!file) return; const ext = file.name.split(".").pop().toLowerCase();
    if (ext === "csv" || ext === "txt") { addItems([parseText(await file.text(), file.name.replace(/\.\w+$/, ""))]); return; }
    const XLSX = await import("xlsx"); const wb = XLSX.read(await file.arrayBuffer(), { type: "array" });
    const found = wb.SheetNames.map((n) => parseRows(XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, defval: "", raw: true }), n)).filter((p) => p.lines.length);
    if (!found.length) toast("No sheet with an Ingredient column was found", "err"); else addItems(found);
  };
  const upd = (i, patch) => setItems((a) => a.map((x, j) => (j === i ? { ...x, ...patch, check: patch.name !== undefined ? checkFormula({ ...x, ...patch }) : x.check } : x)));
  const save = async () => {
    if (kind === "third_party" && !normName(party)) { toast("Type the party name for third-party formulas", "err"); return; }
    setBusy(true); const out = {};
    for (let i = 0; i < items.length; i++) { const x = items[i]; if (x.check.blockers.length || (x.check.warnings.length && !x.ok)) { out[i] = "skipped"; continue; }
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
      <Field label="One formula: paste from Excel (include the Ingredient heading row)"><textarea rows={5} value={text} onChange={(e) => setText(e.target.value)} placeholder={"Face Gel\nSr No\tIngredient\tUnit\tRequired\n1\tWater\tKG\t60"} style={{ width: "100%" }} /></Field>
      <button className="btn-ghost" disabled={!text.trim()} onClick={fromText}>Read pasted formula</button>
      <Field label="Many formulas: Excel / CSV file (one sheet per product)"><input type="file" accept=".xlsx,.xls,.csv,.txt" multiple onChange={async (e) => { for (const f of e.target.files) await fromFile(f); e.target.value = ""; }} /></Field>
      {items.map((x, i) => (
        <div key={i} style={{ border: "1px solid #ddd", borderRadius: 8, padding: 10, margin: "10px 0" }}>
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <input value={x.name} placeholder="Product name" onChange={(e) => upd(i, { name: e.target.value })} style={{ minWidth: 260 }} />
            <span>{x.lines.length} ingredients · total <b>{x.check.total}</b></span>
            {res[i] && <b style={{ color: ["created", "new_version", "unchanged"].includes(res[i]) ? "green" : "crimson" }}>{res[i]}</b>}
            <button className="fx-mini" onClick={() => setItems((a) => a.filter((_, j) => j !== i))}>Remove</button>
          </div>
          {x.check.blockers.map((m, k) => <div key={k} style={{ color: "crimson" }}>✖ {m}</div>)}
          {x.check.warnings.map((m, k) => <div key={k} style={{ color: "#b45309" }}>⚠ {m}</div>)}
          {x.check.infos.map((m, k) => <div key={k} className="small-muted">ℹ {m}</div>)}
          {!x.check.blockers.length && x.check.warnings.length > 0 && <label><input type="checkbox" checked={x.ok} onChange={(e) => upd(i, { ok: e.target.checked })} /> I have checked these and the formula is correct</label>}
        </div>))}
    </Modal>
  );
}

function Access() {
  const [people, setPeople] = useState(null); const [log, setLog] = useState([]);
  const load = useCallback(async () => { const a = await rpc("prod_access_list"); setPeople(a.ok ? a.data : []); const l = await rpc("prod_audit_list", { p_limit: 300 }); if (l.ok) setLog(l.data); }, []);
  useEffect(() => { load(); }, [load]);
  const set = async (p, on, kind = "batch") => { const r = await run(supabase.rpc("prod_access_set", { p_user: p.id, p_on: on, p_kind: kind }), on ? "Access given" : "Access removed"); if (r.ok) load(); };
  return (
    <div>
      <p className="small-muted">Batches access: people see only the batches planned for the day (with the formula scaled to the batch size). Switch access off when it is no longer needed.</p>
      {people === null ? <Empty>Loading…</Empty> : <div className="table-wrap"><table className="tbl"><thead><tr><th>Person</th><th>Batches (see today's formula, enter data)</th><th>Plan (plan the day)</th></tr></thead><tbody>{people.map((p) => <tr key={p.id}><td>{p.full_name}</td><td><label><input type="checkbox" checked={p.on} onChange={(e) => set(p, e.target.checked)} /> {p.on ? "On" : "Off"}</label></td><td><label><input type="checkbox" checked={p.plan} onChange={(e) => set(p, e.target.checked, "plan")} /> {p.plan ? "On" : "Off"}</label></td></tr>)}</tbody></table></div>}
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
