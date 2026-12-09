import { useEffect, useMemo, useState } from "react";
import { supabase } from "../supabase";
import { useData, run, toast } from "../lib/data";
import { fmtDate, todayISO } from "../lib/dates";
import { Empty, Field, Modal, useConfirm } from "../components/ui";
import { catLabel, STAGES8, STAGE8_LABEL, STAGE8_BY_KEY, stageKey, stagePatch, TYPE_LABEL, formulaTotal, totalState, totalText, usageWarning, batchSheet, nextVersion, latestFormula, trialState, idleDays, isStuck } from "../lib/npd";

// NPD: one project, one page: the brief, the formula (with its live 100% total), the trials and the notes.
const txt = (v) => { const s = String(v ?? "").trim(); return s || null; };
const nm = (v) => { const s = String(v ?? "").replace(/,/g, "").trim(); if (!s) return null; const n = Number(s); return Number.isFinite(n) ? n : null; };
const label = (i) => `${i.inci_name}${i.trade_name && i.trade_name !== i.inci_name ? ` · ${i.trade_name}` : ""}`;
const BRIEF = [["concept", "Concept"], ["target_user", "Who it is for"], ["key_claims", "Key claims"], ["texture_preference", "Texture"], ["fragrance_preference", "Fragrance"], ["pack_size_options", "Pack sizes"], ["target_mrp", "Target MRP"], ["moq", "Minimum order"], ["market", "Market"], ["client_notes", "Client notes"]];

const TABS = [["overview", "📋", "Overview"], ["brief", "📝", "Brief"], ["formula", "🧪", "Formula"], ["trials", "🔬", "Trials"], ["packaging", "📦", "Packaging"], ["artwork", "🎨", "Artwork"], ["costing", "💰", "Costing"], ["stability", "⏱", "Stability"], ["qc", "✅", "QC Specs"], ["gates", "🚦", "Stage Gates"], ["activity", "💬", "Activity"]];

export default function Project({ project: p, onBack, touched }) {
  const d = useData(); const { canNpdEdit, isOwner, npdProjects, profiles } = d;
  const [edit, setEdit] = useState(false); const [tab, setTab] = useState("overview"); const today = todayISO();
  const idle = idleDays(p, touched, today), stuck = isStuck(p, touched, today);
  const sk = stageKey(p), st = STAGE8_BY_KEY[sk];
  const update = async (patch, ok) => { const r = await run(supabase.from("npd_projects").update(patch).eq("id", p.id), ok); if (r.ok) npdProjects.reload(); };
  const people = profiles.rows.filter((x) => x.status === "approved" && x.role !== "owner");
  const named = (p.shared_with || []).map((id) => profiles.rows.find((x) => x.id === id)).filter(Boolean);
  return (
    <>
      <div className="nx-phead" style={{ "--c": st.color, "--s": st.soft }}>
        <button className="nx-back" onClick={onBack} title="Back to the projects">←</button>
        <div className="nx-phead-main"><h2>{p.product_name || p.brand_name || p.code}</h2>
          <div className="npd-meta"><span className="npd-pill mono">{p.code}</span><span className={`npd-pill ${p.project_type === "third_party" ? "tp" : "in"}`}>{TYPE_LABEL[p.project_type] || p.project_type}</span>{p.client_name && <span className="npd-pill">{p.client_name}</span>}{p.brand_name && <span className="npd-pill">Brand: {p.brand_name}</span>}
            <span className="nx-chip" style={{ background: "#fff", color: st.color, borderColor: st.color }}>{st.label}</span>{p.priority && <span className={`nx-prio ${p.priority}`}>{p.priority}</span>}{p.status !== "active" && <span className="npd-pill">{String(p.status).replace(/_/g, " ")}</span>}
            {p.target_launch_date && <span className="npd-pill">Due {fmtDate(p.target_launch_date)}</span>}{stuck && <span className="npd-pill npd-red">{idle} days idle</span>}{p.confidential && <span className="npd-pill lock">🔒 Confidential</span>}</div></div>
        {canNpdEdit && <div className="npd-actions">
          <label>Stage <select className="inp inp-filter" value={sk} onChange={(e) => update(stagePatch(e.target.value), `Moved to ${STAGE8_LABEL[e.target.value]}`)}>{STAGES8.map((s) => <option key={s.k} value={s.k}>{s.label}</option>)}</select></label>
          <label>Status <select className="inp inp-filter" value={p.status || "active"} onChange={(e) => update({ status: e.target.value }, "Status updated")}><option value="active">Active</option><option value="proposed">Proposed</option><option value="on_hold">On hold</option><option value="closed">Closed</option><option value="launched">Launched</option></select></label>
          <button className="nx-edit" onClick={() => setEdit(true)}>✎ Edit</button></div>}
      </div>
      <div className="nx-tabs">{TABS.map(([k, ic, l]) => <button key={k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}><span>{ic}</span>{l}</button>)}</div>
      {tab === "overview" && <>
        <div className="nx-steps">{STAGES8.map((s, i) => { const cur = STAGES8.findIndex((x) => x.k === sk); return <div key={s.k} className={`nx-step${i < cur ? " done" : i === cur ? " now" : ""}`} style={{ "--c": s.color }}><i>{i < cur ? "✓" : i + 1}</i><span>{s.label}</span></div>; })}</div>
        <div className="nx-facts">{[["Product", p.product_name], ["Client", p.client_name], ["Brand", p.brand_name], ["Category", catLabel(p.product_category)], ["Type", TYPE_LABEL[p.project_type]], ["Requested by", p.requested_by], ["Proposed by", p.proposed_by], ["Start date", p.start_date && fmtDate(p.start_date)], ["Target launch", p.target_launch_date && fmtDate(p.target_launch_date)]].map(([k, v]) => <div key={k}><small>{k}</small><b>{v || "—"}</b></div>)}</div>
        {p.remarks && <div className="npd-box"><b>Notes on the project</b><div style={{ whiteSpace: "pre-wrap" }}>{p.remarks}</div></div>}
        {p.confidential && isOwner && (
          <div className="npd-box"><b>Who can open this project</b><div className="small-muted">Owners always can. Add anyone else who should see this client's formula.</div>
            <div className="npd-meta">{named.length === 0 && <span className="small-muted">Nobody else yet</span>}{named.map((x) => <span key={x.id} className="npd-pill">{x.full_name} <button className="npd-x" onClick={() => update({ shared_with: p.shared_with.filter((i) => i !== x.id) }, "Removed")}>✕</button></span>)}
              <select className="inp inp-filter" value="" onChange={(e) => e.target.value && update({ shared_with: [...(p.shared_with || []), e.target.value] }, "Added")}><option value="">+ Add a person…</option>{people.filter((x) => !(p.shared_with || []).includes(x.id)).map((x) => <option key={x.id} value={x.id}>{x.full_name}</option>)}</select></div></div>)}
      </>}
      {tab === "brief" && <Brief project={p} canEdit={canNpdEdit} />}
      {tab === "formula" && <Formula project={p} canEdit={canNpdEdit} />}
      {tab === "trials" && <Trials project={p} canEdit={canNpdEdit} />}
      {tab === "costing" && <Costing project={p} />}
      {tab === "stability" && <Stability project={p} />}
      {tab === "gates" && <Gates project={p} />}
      {tab === "activity" && <Notes project={p} canEdit={canNpdEdit} />}
      {["packaging", "artwork", "qc"].includes(tab) && <div className="nx-soon"><b>{TABS.find((t) => t[0] === tab)[2]}</b><p>This tab comes in the next stage. The old NPD app is still running, so its {TABS.find((t) => t[0] === tab)[2].toLowerCase()} records are safe there.</p></div>}
      {edit && <EditDetails project={p} onClose={() => setEdit(false)} onSaved={npdProjects.reload} />}
    </>
  );
}

function EditDetails({ project: p, onClose, onSaved }) {
  const [f, setF] = useState({ product_name: p.product_name || "", client_name: p.client_name || "", brand_name: p.brand_name || "", target_launch_date: p.target_launch_date || "", priority: p.priority || "medium", remarks: p.remarks || "", product_category: p.product_category || "" });
  const [busy, setBusy] = useState(false); const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const save = async () => { setBusy(true); const r = await supabase.from("npd_projects").update({ product_name: txt(f.product_name), client_name: txt(f.client_name), brand_name: txt(f.brand_name), target_launch_date: f.target_launch_date || null, priority: f.priority, remarks: txt(f.remarks), product_category: txt(f.product_category) }).eq("id", p.id); setBusy(false); if (r.error) { toast(r.error.message, "err"); return; } toast("Saved"); onSaved(); onClose(); };
  return (
    <Modal wide title="Project details" onClose={onClose} actions={<><button className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" onClick={save} disabled={busy}>Save</button></>}>
      <div className="form-grid"><Field label="Product name"><input className="form-inp" value={f.product_name} onChange={set("product_name")} /></Field><Field label="Client"><input className="form-inp" value={f.client_name} onChange={set("client_name")} /></Field>
        <Field label="Brand"><input className="form-inp" value={f.brand_name} onChange={set("brand_name")} /></Field><Field label="Category"><input className="form-inp" value={f.product_category} onChange={set("product_category")} /></Field>
        <Field label="Target launch date"><input className="form-inp" type="date" value={f.target_launch_date} onChange={set("target_launch_date")} /></Field>
        <Field label="Priority"><select className="form-inp" value={f.priority} onChange={set("priority")}><option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option></select></Field></div>
      <Field label="Notes"><textarea className="form-inp" rows={3} value={f.remarks} onChange={set("remarks")} /></Field>
    </Modal>
  );
}

function Brief({ project: p, canEdit }) {
  const { npdBriefs } = useData(); const row = npdBriefs.rows.find((b) => b.project_id === p.id);
  const [f, setF] = useState(() => Object.fromEntries(BRIEF.map(([k]) => [k, row?.[k] || ""]))); const [dirty, setDirty] = useState(false);
  useEffect(() => { if (!dirty) setF(Object.fromEntries(BRIEF.map(([k]) => [k, row?.[k] || ""]))); }, [row?.updated_at]); // eslint-disable-line
  const filled = BRIEF.filter(([k]) => f[k]).length; const [open, setOpen] = useState(filled > 0);
  const save = async () => { const r = await run(supabase.from("npd_briefs").upsert({ project_id: p.id, ...Object.fromEntries(BRIEF.map(([k]) => [k, txt(f[k])])) }, { onConflict: "project_id" }), "Brief saved"); if (r.ok) { setDirty(false); npdBriefs.reload(); } };
  return (
    <div className="ipanel"><div className="ipanel-head"><div><h3 style={{ cursor: "pointer" }} onClick={() => setOpen(!open)}>{open ? "▾" : "▸"} Brief <span className="section-count">{filled} of {BRIEF.length} filled</span></h3></div></div>
      {open && <><div className="form-grid">{BRIEF.map(([k, l]) => <Field key={k} label={l}><textarea className="form-inp" rows={2} value={f[k]} disabled={!canEdit} onChange={(e) => { setF((x) => ({ ...x, [k]: e.target.value })); setDirty(true); }} /></Field>)}</div>
        {canEdit && dirty && <button className="btn-primary sm" onClick={save}>Save brief</button>}</>}
    </div>
  );
}

function Formula({ project: p, canEdit }) {
  const { npdFormulas, npdItems, npdIngredients } = useData(); const [ask, dialog] = useConfirm();
  const formulas = useMemo(() => npdFormulas.rows.filter((f) => f.project_id === p.id).sort((a, b) => a.version_number - b.version_number), [npdFormulas.rows, p.id]);
  const [pick, setPick] = useState(null); const [ver, setVer] = useState(0); const [newV, setNewV] = useState(null);
  const cur = formulas.find((f) => f.id === pick) || latestFormula(formulas);
  const items = useMemo(() => (cur ? npdItems.rows.filter((i) => i.formula_id === cur.id).sort((a, b) => a.position - b.position) : []), [npdItems.rows, cur?.id]); // eslint-disable-line
  const totals = useMemo(() => Object.fromEntries(formulas.map((f) => [f.id, formulaTotal(npdItems.rows.filter((i) => i.formula_id === f.id))])), [formulas, npdItems.rows]);
  const startFirst = async () => { const r = await supabase.from("npd_formulas").insert({ project_id: p.id, version_number: 1, version_date: todayISO(), status: "draft" }).select("id").single(); if (r.error) { toast(r.error.message, "err"); return; } npdFormulas.reload(); setPick(r.data.id); };
  return (
    <div className="ipanel"><div className="ipanel-head"><div><h3>Formula {formulas.length > 0 && <span className="section-count">{formulas.length} version{formulas.length > 1 ? "s" : ""}</span>}</h3></div>
      {canEdit && formulas.length === 0 && <button className="btn-primary sm" onClick={startFirst}>＋ Start the first formula</button>}</div>
      {formulas.length === 0 ? <Empty>No formula yet.</Empty> : (<>
        <div className="tk-views" style={{ marginBottom: 8 }}>{formulas.map((f) => <button key={f.id} className={cur?.id === f.id ? "on" : ""} onClick={() => { setPick(f.id); setVer((v) => v + 1); }}>v{f.version_number}{totalState(totals[f.id] || 0) !== "ok" && (totals[f.id] || 0) > 0 ? " ⚠" : ""}<small> {f.status}</small></button>)}</div>
        <FormulaEditor key={`${cur.id}-${ver}`} formula={cur} items={items} ingredients={npdIngredients.rows} canEdit={canEdit} project={p} onSaved={() => { npdFormulas.reload(); npdItems.reload(); setVer((v) => v + 1); }} onNewVersion={(lines) => setNewV(lines)} />
      </>)}
      {newV && <NewVersion project={p} formulas={formulas} from={cur} lines={newV} onClose={() => setNewV(null)} onDone={(id) => { setNewV(null); npdFormulas.reload(); npdItems.reload(); setPick(id); setVer((v) => v + 1); }} />}
      {dialog}
    </div>
  );
}

function FormulaEditor({ formula, items, ingredients, canEdit, project, onSaved, onNewVersion }) {
  const byId = useMemo(() => new Map(ingredients.map((i) => [i.id, i])), [ingredients]);
  const byLabel = useMemo(() => new Map(ingredients.map((i) => [label(i).toLowerCase(), i])), [ingredients]);
  const [lines, setLines] = useState(() => items.map((i) => ({ key: i.id, id: i.id, ingredient_id: i.ingredient_id, ingredient_name: i.ingredient_name || "", trade_name: i.trade_name || "", phase: i.phase || "", percentage: String(i.percentage ?? ""), remarks: i.remarks || "" })));
  const [dirty, setDirty] = useState(false); const [busy, setBusy] = useState(false); const [size, setSize] = useState(""); const [status, setStatus] = useState(formula.status);
  const total = formulaTotal(lines.map((l) => ({ percentage: nm(l.percentage) }))); const st = totalState(total);
  const warns = lines.map((l) => usageWarning({ percentage: nm(l.percentage), ingredient_name: l.ingredient_name }, byId.get(l.ingredient_id))).filter(Boolean);
  const setLine = (i, patch) => { setLines((x) => x.map((l, j) => (j === i ? { ...l, ...patch } : l))); setDirty(true); };
  const pickIng = (i, text) => { const hit = byLabel.get(text.trim().toLowerCase()); setLine(i, hit ? { ingredient_id: hit.id, ingredient_name: hit.inci_name, trade_name: hit.trade_name || "" } : { ingredient_id: null, ingredient_name: text, trade_name: "" }); };
  const save = async () => {
    setBusy(true);
    const rows = lines.filter((l) => l.ingredient_name.trim()).map((l, pos) => ({ ...(l.id ? { id: l.id } : {}), formula_id: formula.id, project_id: project.id, ingredient_id: l.ingredient_id || null, ingredient_name: l.ingredient_name.trim(), trade_name: txt(l.trade_name), phase: txt(l.phase), percentage: nm(l.percentage) ?? 0, remarks: txt(l.remarks), position: pos }));
    const keep = new Set(rows.filter((r) => r.id).map((r) => r.id)); const gone = items.filter((i) => !keep.has(i.id)).map((i) => i.id);
    let e = null;
    if (gone.length) e = (await supabase.from("npd_formula_items").delete().in("id", gone)).error;
    const upd = rows.filter((r) => r.id), ins = rows.filter((r) => !r.id);
    if (!e && upd.length) e = (await supabase.from("npd_formula_items").upsert(upd, { onConflict: "id" })).error;
    if (!e && ins.length) e = (await supabase.from("npd_formula_items").insert(ins)).error;
    if (!e) e = (await supabase.from("npd_formulas").update({ total_percentage: formulaTotal(rows), status }).eq("id", formula.id)).error;
    setBusy(false); if (e) { toast(e.message, "err"); return; }
    toast("Formula saved"); setDirty(false); onSaved();
  };
  const sheet = size ? batchSheet(lines.map((l) => ({ ...l, percentage: nm(l.percentage) || 0 })), size) : null;
  return (
    <>
      <div className="npd-fhead small-muted">{formula.version_name ? `${formula.version_name} · ` : ""}{formula.version_date ? `${fmtDate(formula.version_date)} · ` : ""}{formula.prepared_by ? `by ${formula.prepared_by}` : ""}{formula.reason_for_change ? ` · ${formula.reason_for_change}` : ""}</div>
      <datalist id="npd-ing">{ingredients.filter((i) => i.is_active).map((i) => <option key={i.id} value={label(i)} />)}</datalist>
      <div className="table-wrap"><table className="tbl qc-tbl npd-ftable"><thead><tr><th style={{ width: 60 }}>Phase</th><th>Ingredient</th><th style={{ width: 110 }}>%</th>{canEdit && <th style={{ width: 36 }}></th>}</tr></thead>
        <tbody>{lines.map((l, i) => (
          <tr key={l.key}><td>{canEdit ? <input className="form-inp" value={l.phase} onChange={(e) => setLine(i, { phase: e.target.value })} /> : l.phase || "—"}</td>
            <td>{canEdit ? <input className="form-inp" list="npd-ing" value={l.ingredient_id && byId.get(l.ingredient_id) ? label(byId.get(l.ingredient_id)) : l.ingredient_name} onChange={(e) => pickIng(i, e.target.value)} placeholder="Type to search the ingredient list" /> : <>{l.ingredient_name}{l.trade_name && l.trade_name !== l.ingredient_name ? <span className="small-muted"> · {l.trade_name}</span> : ""}</>}
              {canEdit && !l.ingredient_id && l.ingredient_name && <div className="small-muted">Not in the ingredient list</div>}</td>
            <td>{canEdit ? <input className="form-inp" inputMode="decimal" value={l.percentage} onChange={(e) => setLine(i, { percentage: e.target.value })} /> : `${l.percentage}%`}</td>
            {canEdit && <td><button className="icon-btn" title="Remove this line" onClick={() => { setLines((x) => x.filter((_, j) => j !== i)); setDirty(true); }}>✕</button></td>}</tr>))}
          {lines.length === 0 && <tr><td colSpan={4} className="small-muted">No ingredients yet.</td></tr>}</tbody></table></div>
      {canEdit && <button className="btn-ghost sm" onClick={() => { setLines((x) => [...x, { key: Math.random().toString(36).slice(2), id: null, ingredient_id: null, ingredient_name: "", trade_name: "", phase: x.length ? x[x.length - 1].phase : "A", percentage: "", remarks: "" }]); setDirty(true); }}>＋ Add an ingredient</button>}
      <div className="npd-total"><div className="meter"><i className={st} style={{ width: `${Math.min(100, Math.max(0, total))}%` }} /></div><b className={`npd-t-${st}`}>{totalText(total)}</b></div>
      {warns.map((w, i) => <div key={i} className="rg-note amber" style={{ marginTop: 6 }}>⚠ {w}</div>)}
      <div className="npd-actions" style={{ marginTop: 10 }}>
        {canEdit && <label className="small-muted">Version status <select className="inp inp-filter" value={status} onChange={(e) => { setStatus(e.target.value); setDirty(true); }}><option value="draft">Draft</option><option value="trial">In trial</option><option value="approved">Approved</option></select></label>}
        {canEdit && dirty && <button className="btn-primary sm" onClick={save} disabled={busy}>{busy ? "Saving…" : "Save this version"}</button>}
        {canEdit && <button className="btn-ghost sm" onClick={() => onNewVersion(lines)}>New version from this</button>}
        <label className="small-muted">Batch sheet for <input className="inp inp-filter" style={{ width: 70, display: "inline-block" }} inputMode="decimal" placeholder="kg" value={size} onChange={(e) => setSize(e.target.value)} /> kg</label></div>
      {sheet && <div className="table-wrap" style={{ marginTop: 8 }}><table className="tbl qc-tbl"><thead><tr><th>Phase</th><th>Ingredient</th><th>%</th><th>For {size} kg</th></tr></thead><tbody>{sheet.map((l, i) => <tr key={i}><td>{l.phase}</td><td>{l.ingredient_name}</td><td>{l.percentage}</td><td><b>{l.grams >= 1000 ? `${(l.grams / 1000).toFixed(3)} kg` : `${l.grams} g`}</b></td></tr>)}</tbody></table></div>}
    </>
  );
}

function NewVersion({ project, formulas, from, lines, onClose, onDone }) {
  const [why, setWhy] = useState(""); const [busy, setBusy] = useState(false); const { me } = useData();
  const go = async () => {
    setBusy(true);
    const r = await supabase.from("npd_formulas").insert({ project_id: project.id, version_number: nextVersion(formulas), version_date: todayISO(), status: "draft", prepared_by: me.full_name, reason_for_change: txt(why), total_percentage: formulaTotal(lines.map((l) => ({ percentage: nm(l.percentage) }))) }).select("id").single();
    if (r.error) { setBusy(false); toast(r.error.message, "err"); return; }
    const rows = lines.filter((l) => l.ingredient_name.trim()).map((l, pos) => ({ formula_id: r.data.id, project_id: project.id, ingredient_id: l.ingredient_id || null, ingredient_name: l.ingredient_name.trim(), trade_name: txt(l.trade_name), phase: txt(l.phase), percentage: nm(l.percentage) ?? 0, remarks: txt(l.remarks), position: pos }));
    const e = rows.length ? (await supabase.from("npd_formula_items").insert(rows)).error : null;
    setBusy(false); if (e) { toast(e.message, "err"); return; }
    toast(`Version ${nextVersion(formulas)} made`); onDone(r.data.id);
  };
  return (
    <Modal title={`New version from v${from.version_number}`} onClose={onClose} actions={<><button className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" onClick={go} disabled={busy}>Make version {nextVersion(formulas)}</button></>}>
      <p className="small-muted" style={{ marginBottom: 8 }}>A copy of the ingredients as they are on screen now (including changes you haven't saved). The old version stays as it was.</p>
      <Field label="What are you changing, and why?"><textarea className="form-inp" rows={3} value={why} onChange={(e) => setWhy(e.target.value)} placeholder="e.g. less thickener, trial 1 was too sticky" /></Field>
    </Modal>
  );
}

function Trials({ project: p, canEdit }) {
  const { npdTrials, npdFormulas, npdItems, me } = useData(); const [adding, setAdding] = useState(false); const [note, setNote] = useState(null); const [sheetOf, setSheetOf] = useState(null);
  const trials = npdTrials.rows.filter((t) => t.project_id === p.id).sort((a, b) => (b.trial_date || "").localeCompare(a.trial_date || "") || (b.created_at || "").localeCompare(a.created_at || ""));
  const fv = (id) => npdFormulas.rows.find((f) => f.id === id);
  const decide = async (t, key) => { const map = { pass: { trial_status: "closed", decision: "pass" }, change: { trial_status: "closed", decision: "modify_formula" }, reject: { trial_status: "closed", decision: "rejected" }, open: { trial_status: "open", decision: null } }; const r = await run(supabase.from("npd_trials").update(map[key]).eq("id", t.id), "Result recorded"); if (r.ok) npdTrials.reload(); };
  return (
    <div className="ipanel"><div className="ipanel-head"><div><h3>Trials <span className="section-count">{trials.length}</span></h3></div>{canEdit && <button className="btn-primary sm" onClick={() => setAdding(true)}>＋ Add a trial</button>}</div>
      {trials.length === 0 ? <Empty>No trials yet.</Empty> : trials.map((t) => { const s = trialState(t); return (
        <div key={t.id} className="npd-trial">
          <div><b>{t.batch_no || "Trial"}</b> <span className="small-muted">{t.trial_date ? fmtDate(t.trial_date) : ""}{t.batch_size ? ` · ${t.batch_size} ${t.batch_size_unit || ""}` : ""}{fv(t.formula_id) ? ` · formula v${fv(t.formula_id).version_number}` : ""}{t.prepared_by ? ` · ${t.prepared_by}` : ""}</span>
            <div><button className="btn-ghost sm" style={{ marginTop: 4 }} onClick={() => setSheetOf(sheetOf === t.id ? null : t.id)}>{sheetOf === t.id ? "Hide weigh-out sheet" : "🧪 Weigh-out sheet"}</button></div>
            {sheetOf === t.id && <TrialSheet trial={t} formula={fv(t.formula_id)} items={npdItems.rows.filter((i) => i.formula_id === t.formula_id).sort((a, b) => a.position - b.position)} />}
            {t.purpose && <div className="small-muted">{t.purpose}</div>}{t.next_action && <div className="small-muted">Next: {t.next_action}</div>}{t.remarks && <div className="small-muted">{t.remarks}</div>}</div>
          <div className="npd-tr-r"><span className={`npd-pill st-${s.key}`}>{s.label}</span>
            {canEdit && <span className="npd-btns">{s.key !== "pass" && <button className="btn-ghost sm" onClick={() => decide(t, "pass")}>Pass</button>}{s.key !== "change" && <button className="btn-ghost sm" onClick={() => decide(t, "change")}>Change formula</button>}{s.key !== "rejected" && <button className="btn-ghost sm" onClick={() => decide(t, "reject")}>Reject</button>}{s.key !== "open" && <button className="btn-ghost sm" onClick={() => decide(t, "open")}>Reopen</button>}<button className="btn-ghost sm" onClick={() => setNote(t)}>Note</button></span>}</div>
        </div>); })}
      {adding && <AddTrial project={p} trials={trials} onClose={() => setAdding(false)} />}
      {note && <TrialNote trial={note} onClose={() => setNote(null)} />}
    </div>
  );
}
// The formula turned into a trial: each ingredient's % × the trial's batch size = what to weigh for this trial
function TrialSheet({ trial: t, formula, items }) {
  const kg = (Number(t.batch_size) || 0) / (t.batch_size_unit === "kg" ? 1 : 1000);
  if (!formula) return <div className="rg-note amber" style={{ marginTop: 6 }}>This trial has no formula version chosen.</div>;
  if (!kg) return <div className="rg-note amber" style={{ marginTop: 6 }}>This trial has no batch size, so the amounts cannot be worked out.</div>;
  if (!items.length) return <div className="rg-note amber" style={{ marginTop: 6 }}>Formula v{formula.version_number} has no ingredients yet. Add them in the Formula tab.</div>;
  const rows = batchSheet(items.map((l) => ({ ...l, percentage: Number(l.percentage) || 0 })), kg), total = items.reduce((a, l) => a + (Number(l.percentage) || 0), 0);
  const show = (g) => (g >= 1000 ? `${(g / 1000).toFixed(3)} kg` : `${g} g`);
  return (<div style={{ marginTop: 6 }}>
    <div className="table-wrap"><table className="tbl qc-tbl"><thead><tr><th style={{ width: 60 }}>Phase</th><th>Ingredient</th><th style={{ textAlign: "right" }}>%</th><th style={{ textAlign: "right" }}>To weigh for {t.batch_size} {t.batch_size_unit || "g"}</th></tr></thead>
      <tbody>{rows.map((l) => <tr key={l.id}><td>{l.phase || "—"}</td><td>{l.ingredient_name}</td><td style={{ textAlign: "right" }}>{l.percentage}</td><td style={{ textAlign: "right" }}><b>{show(l.grams)}</b></td></tr>)}
        <tr><td></td><td><b>Total</b></td><td style={{ textAlign: "right" }}><b>{Math.round(total * 1000) / 1000}</b></td><td style={{ textAlign: "right" }}><b>{show(Math.round(kg * 1000 * 100) / 100)}</b></td></tr></tbody></table></div>
    <div className="small-muted">From formula v{formula.version_number} as it is now.{Math.abs(total - 100) > 0.01 ? ` The formula adds up to ${Math.round(total * 100) / 100}%, not 100%.` : ""}</div></div>);
}
function AddTrial({ project: p, trials, onClose }) {
  const { npdFormulas, npdTrials, me } = useData(); const fs = npdFormulas.rows.filter((f) => f.project_id === p.id).sort((a, b) => b.version_number - a.version_number);
  const [f, setF] = useState({ batch_no: `T-${trials.length + 1}`, trial_date: todayISO(), batch_size: "", batch_size_unit: "g", formula_id: fs[0]?.id || "", purpose: "", prepared_by: me.full_name || "" }); const [busy, setBusy] = useState(false); const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const save = async () => { setBusy(true); const r = await supabase.from("npd_trials").insert({ project_id: p.id, formula_id: f.formula_id || null, batch_no: txt(f.batch_no), trial_date: f.trial_date || null, batch_size: nm(f.batch_size), batch_size_unit: f.batch_size_unit, purpose: txt(f.purpose), prepared_by: txt(f.prepared_by), trial_status: "open" }); setBusy(false); if (r.error) { toast(r.error.message, "err"); return; } toast("Trial added"); npdTrials.reload(); onClose(); };
  return (
    <Modal wide title="Add a trial" onClose={onClose} actions={<><button className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" onClick={save} disabled={busy}>Save</button></>}>
      <div className="form-grid"><Field label="Trial no."><input className="form-inp" value={f.batch_no} onChange={set("batch_no")} /></Field><Field label="Date"><input className="form-inp" type="date" value={f.trial_date} onChange={set("trial_date")} /></Field>
        <Field label="Formula version"><select className="form-inp" value={f.formula_id} onChange={set("formula_id")}><option value="">—</option>{fs.map((x) => <option key={x.id} value={x.id}>v{x.version_number}</option>)}</select></Field>
        <Field label="Batch size"><div style={{ display: "flex", gap: 6 }}><input className="form-inp" inputMode="decimal" value={f.batch_size} onChange={set("batch_size")} /><select className="form-inp" style={{ maxWidth: 80 }} value={f.batch_size_unit} onChange={set("batch_size_unit")}><option>g</option><option>kg</option></select></div></Field>
        <Field label="Prepared by"><input className="form-inp" value={f.prepared_by} onChange={set("prepared_by")} /></Field></div>
      <Field label="What are you testing?"><textarea className="form-inp" rows={2} value={f.purpose} onChange={set("purpose")} /></Field>
    </Modal>
  );
}
function TrialNote({ trial: t, onClose }) {
  const { npdTrials } = useData(); const [next, setNext] = useState(t.next_action || ""); const [rem, setRem] = useState(t.remarks || "");
  const save = async () => { const r = await run(supabase.from("npd_trials").update({ next_action: txt(next), remarks: txt(rem) }).eq("id", t.id), "Saved"); if (r.ok) { npdTrials.reload(); onClose(); } };
  return (
    <Modal title={`${t.batch_no || "Trial"}: result notes`} onClose={onClose} actions={<><button className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" onClick={save}>Save</button></>}>
      <Field label="Result and observations"><textarea className="form-inp" rows={3} value={rem} onChange={(e) => setRem(e.target.value)} /></Field><Field label="Next step"><input className="form-inp" value={next} onChange={(e) => setNext(e.target.value)} /></Field>
    </Modal>
  );
}

function Notes({ project: p, canEdit }) {
  const { npdNotes } = useData(); const [text, setText] = useState("");
  const list = npdNotes.rows.filter((n) => n.project_id === p.id).sort((a, b) => (b.created_at || "").localeCompare(a.created_at || ""));
  const add = async () => { if (!text.trim()) return; const r = await run(supabase.from("npd_notes").insert({ project_id: p.id, body: text.trim() }), "Note added"); if (r.ok) { setText(""); npdNotes.reload(); } };
  return (
    <div className="ipanel"><div className="ipanel-head"><div><h3>Notes <span className="section-count">{list.length}</span></h3></div></div>
      {canEdit && <div style={{ display: "flex", gap: 6, marginBottom: 8 }}><input className="form-inp" placeholder="Write a note: a call, a decision, a next step…" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} /><button className="btn-primary sm" onClick={add}>Add</button></div>}
      {list.length === 0 ? <div className="small-muted">No notes yet.</div> : list.map((n) => <div key={n.id} className="npd-note"><div>{n.body}</div><small className="small-muted">{n.created_by_name || ""} · {fmtDate(n.created_at)}</small></div>)}
    </div>
  );
}

function Gates({ project: p }) {
  const { npdGates } = useData(); const g = npdGates.rows.filter((x) => x.project_id === p.id);
  return (
    <div className="ipanel"><div className="ipanel-head"><div><h3>Stage gates <span className="section-count">{g.length}</span></h3><p>Approvals recorded in the old NPD app.</p></div></div>
      {g.length === 0 ? <Empty>No stage gates were recorded for this project.</Empty> : g.map((x) => <div key={x.id} className="rowl"><span>{String(x.stage_name || "").replace(/_/g, " ")}</span><span>{x.status}{x.owner_name ? ` · ${x.owner_name}` : ""}{x.approval_date ? ` · approved ${fmtDate(x.approval_date)}` : ""}</span></div>)}
    </div>
  );
}

function Stability({ project: p }) {
  const { npdStability } = useData(); const s = npdStability.rows.filter((x) => x.project_id === p.id);
  return (
    <div className="ipanel"><div className="ipanel-head"><div><h3>Stability <span className="section-count">{s.length}</span></h3><p>Plans recorded in the old NPD app.</p></div></div>
      {s.length === 0 ? <Empty>No stability plan for this project.</Empty> : s.map((x) => <div key={x.id} className="rowl"><span>Plan {x.plan_code}</span><span>{x.status} · started {x.start_date ? fmtDate(x.start_date) : "?"} · {x.duration_days} days</span></div>)}
    </div>
  );
}

// Costing: cost of 1 kg of the latest formula from the ingredient prices in the list. Lines with no price are listed, not guessed.
function Costing({ project: p }) {
  const { npdFormulas, npdItems, npdIngredients } = useData();
  const f = latestFormula(npdFormulas.rows.filter((x) => x.project_id === p.id));
  if (!f) return <div className="ipanel"><Empty>No formula yet, so nothing to cost.</Empty></div>;
  const lines = npdItems.rows.filter((i) => i.formula_id === f.id).map((l) => { const ing = npdIngredients.rows.find((x) => x.id === l.ingredient_id); const price = ing?.price_per_kg != null ? Number(ing.price_per_kg) : null; return { ...l, price, cost: price == null ? null : (Number(l.percentage) || 0) / 100 * price }; });
  const known = lines.filter((l) => l.cost != null), missing = lines.filter((l) => l.cost == null && Number(l.percentage) > 0);
  const total = known.reduce((s, l) => s + l.cost, 0);
  return (
    <div className="ipanel"><div className="ipanel-head"><div><h3>Costing · formula version {f.version_number}</h3><p>Cost of 1 kg from the prices in the Ingredients list.</p></div></div>
      <div className="nx-stats" style={{ marginBottom: 10 }}><div className="nx-stat" style={{ "--c": "#0d9488" }}><div><small>Cost per kg (priced lines)</small><b>₹{total.toFixed(2)}</b></div><span style={{ background: "#ccfbf1" }}>💰</span></div>
        <div className="nx-stat" style={{ "--c": missing.length ? "#dc2626" : "#10b981" }}><div><small>Lines with no price</small><b>{missing.length}</b></div><span style={{ background: missing.length ? "#fee2e2" : "#dcf7ea" }}>{missing.length ? "⚠️" : "✔"}</span></div></div>
      {missing.length > 0 && <div className="rg-note amber">The total is too low until these have a price: {missing.map((l) => l.ingredient_name).join(", ")}. Add prices under Ingredients.</div>}
      <table className="tbl nx-tbl"><thead><tr><th>Ingredient</th><th>%</th><th>Price / kg</th><th>Cost in 1 kg</th></tr></thead><tbody>{lines.map((l) => <tr key={l.id}><td>{l.ingredient_name}</td><td>{Number(l.percentage).toFixed(2)}</td><td>{l.price == null ? <span className="npd-red">no price</span> : `₹${l.price}`}</td><td>{l.cost == null ? "—" : `₹${l.cost.toFixed(2)}`}</td></tr>)}</tbody></table>
    </div>
  );
}
