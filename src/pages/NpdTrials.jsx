import { useMemo, useState } from "react";
import { supabase } from "../supabase";
import { useData, run, toast } from "../lib/data";
import { fmtDate, todayISO } from "../lib/dates";
import { Empty, Field, Modal } from "../components/ui";
import { downloadCsv } from "../lib/csv";
import { npdPdf } from "../lib/npdPdf";
import { trialState, nextVersion, r2 } from "../lib/npd";
import { guessTemplate, trialChecks } from "../lib/npdCheck";
import { ImportTrials } from "./NpdTools";

// NPD · Trials tab: trial list on the left; on the right the batch sheet (with weighing ticks), details, evaluation and decision.
const txt = (v) => { const s = String(v ?? "").trim(); return s || null; };
const nm = (v) => { const s = String(v ?? "").replace(/,/g, "").trim(); if (!s) return null; const n = Number(s); return Number.isFinite(n) ? n : null; };
const PH_COLORS = ["#0d9488", "#7c3aed", "#d97706", "#e11d48", "#2563eb", "#16a34a", "#9333ea", "#0891b2", "#ea580c", "#4b5563"];
const phCol = (k) => PH_COLORS[Math.max(0, "ABCDEFGHIJ".indexOf(k)) % 10];
const DECISIONS = [["approved_pilot_batch", "Approved: pilot batch", "pass"], ["approved_client_sample", "Approved: client sample", "pass"], ["approved_next_trial", "Approved: next trial", "pass"], ["rework_needed", "Rework needed", "change"], ["rejected", "Rejected", "rejected"]];
const DEC_LABEL = Object.fromEntries(DECISIONS.map(([k, l]) => [k, l]));
const PURPOSES = ["Internal Trial", "Client Sample", "Stability", "Packaging Compatibility", "Pilot batch"];
const CHIP = { pass: ["#dcfce7", "#166534"], change: ["#fef3c7", "#92400e"], rejected: ["#fee2e2", "#991b1b"], open: ["#fff7e6", "#b45309"] };
const sizeG = (t) => (Number(t.batch_size) || 0) * (String(t.batch_size_unit || "").toLowerCase() === "kg" ? 1000 : 1);
const sizeText = (t) => (t.batch_size ? `${t.batch_size} ${t.batch_size_unit || "g"}` : "");
const decLabel = (t) => DEC_LABEL[t.decision] || (t.decision ? String(t.decision).replace(/_/g, " ") : "");
const statusText = (t) => (t.trial_status === "closed" ? "Completed" : t.trial_status === "hold" ? "On hold" : "Open");
const chipText = (t) => decLabel(t) || statusText(t);
const fmtG = (g) => (g >= 1000 ? `${(g / 1000).toFixed(3)} kg` : `${(Math.round(g * 100) / 100).toFixed(2)} g`);
const LV = { bad: ["⛔", "#dc2626"], warn: ["⚠️", "#d97706"], ok: ["✓", "#16a34a"], info: ["•", "#64748b"] };

export default function Trials({ project: p, canEdit }) {
  const { npdTrials, npdFormulas, npdItems, npdEvals } = useData();
  const trials = useMemo(() => npdTrials.rows.filter((t) => t.project_id === p.id).sort((a, b) => (b.trial_date || "").localeCompare(a.trial_date || "") || (b.created_at || "").localeCompare(a.created_at || "")), [npdTrials.rows, p.id]);
  const forms = useMemo(() => npdFormulas.rows.filter((f) => f.project_id === p.id).sort((a, b) => a.version_number - b.version_number), [npdFormulas.rows, p.id]);
  const fv = (id) => forms.find((f) => f.id === id);
  const [sel, setSel] = useState(null); const [tab, setTab] = useState("sheet"); const [form, setForm] = useState(null); const [importing, setImporting] = useState(false);
  const cur = trials.find((t) => t.id === sel) || trials[0] || null;
  const evalsOf = (id) => npdEvals.rows.filter((e) => e.trial_id === id);
  const avg = (id) => { const r = evalsOf(id).filter((e) => e.rating_value != null).map((e) => Number(e.rating_value)); return r.length ? Math.round((r.reduce((a, b) => a + b, 0) / r.length) * 10) / 10 : null; };
  const exportCsv = () => downloadCsv(`trials-${p.code}.csv`, [["Trial no.", "Date", "Formula version", "Batch size", "Unit", "Prepared by", "Checked by", "Purpose", "Result", "Next action", "Remarks"], ...trials.slice().reverse().map((t) => [t.batch_no, t.trial_date, fv(t.formula_id) ? `v${fv(t.formula_id).version_number}` : "", t.batch_size, t.batch_size_unit, t.prepared_by, t.checked_by, t.purpose, chipText(t), t.next_action, t.remarks])]);
  const listPdf = async (mode) => { try { await npdPdf({ mode, title: `Trials: ${p.product_name || p.code}`, subtitle: `${p.code}${p.client_name ? ` · ${p.client_name}` : ""} · ${trials.length} trial${trials.length === 1 ? "" : "s"} · ${fmtDate(todayISO())}${p.confidential ? " · CONFIDENTIAL" : ""}`, fileName: `trials-${p.code}.pdf`,
    head: ["Trial", "Date", "Formula", "Batch size", "Prepared by", "Purpose", "Result", "Avg rating", "Next action", "Remarks"],
    rows: trials.slice().reverse().map((t) => [t.batch_no || "", t.trial_date ? fmtDate(t.trial_date) : "", fv(t.formula_id) ? `v${fv(t.formula_id).version_number}` : "", sizeText(t), t.prepared_by || "", t.purpose || "", chipText(t), avg(t.id) ?? "", t.next_action || "", t.remarks || ""]) }); } catch (e) { toast(`Could not make the PDF: ${e?.message || e}`, "err"); } };
  const done = trials.filter((t) => trialState(t).key !== "open").length;
  return (
    <div className="fx">
      <div className="fx-bar">
        <div><h3 style={{ margin: 0 }}>Trial Batches</h3><div className="small-muted">{trials.length} trial{trials.length === 1 ? "" : "s"}{trials.length ? ` · ${done} decided · ${trials.length - done} waiting` : ""}</div></div>
        <span className="fx-sp" />
        <button className="btn-ghost sm" onClick={exportCsv}>📗 Excel</button>
        {canEdit && <button className="btn-ghost sm" onClick={() => setImporting(true)}>⬆ Import</button>}
        <button className="btn-ghost sm" onClick={() => listPdf("print")}>🖨 Print</button><button className="btn-ghost sm" onClick={() => listPdf("download")}>⬇ PDF</button>
        {canEdit && <button className="btn-primary sm" onClick={() => setForm({})}>＋ New Trial</button>}
      </div>
      {trials.length === 0 ? <div className="fx-card"><Empty>No trials yet.</Empty></div> : (
        <div className="fx-tgrid">
          <div className="fx-card fx-tlist">
            <div className="fx-card-h"><h3>All Trials</h3></div>
            {trials.map((t) => { const s = trialState(t); const [bg, fg] = CHIP[s.key]; const a = avg(t.id); return (
              <button key={t.id} className={`fx-trial${cur?.id === t.id ? " on" : ""}`} onClick={() => { setSel(t.id); setTab("sheet"); }}>
                <div><b className="mono">{t.batch_no || "Trial"}</b><span className="fx-chip" style={{ background: bg, color: fg }}>{chipText(t)}</span></div>
                <div className="small-muted">{t.trial_date ? fmtDate(t.trial_date) : "No date"}{fv(t.formula_id) ? ` · formula v${fv(t.formula_id).version_number}` : ""}</div>
                <div className="small-muted">{sizeText(t) ? `Batch: ${sizeText(t)}` : "Batch size not set"}{a != null ? ` · ★ ${a}` : ""}</div>
              </button>); })}
          </div>
          {cur && <TrialDetail key={cur.id} trial={cur} trials={trials} project={p} canEdit={canEdit} formula={fv(cur.formula_id)} forms={forms} tab={tab} setTab={setTab} onEdit={() => setForm(cur)} reload={npdTrials.reload} items={npdItems.rows.filter((i) => i.formula_id === cur.formula_id).sort((a, b) => a.position - b.position)} />}
        </div>)}
      {form && <TrialForm trial={form.id ? form : null} project={p} forms={forms} onClose={() => setForm(null)} onSaved={(id) => { setForm(null); npdTrials.reload(); if (id) { setSel(id); setTab("sheet"); } }} />}
      {importing && <ImportTrials project={p} formulas={forms} existing={trials} onClose={() => setImporting(false)} onDone={() => { setImporting(false); npdTrials.reload(); }} />}
    </div>
  );
}

function TrialDetail({ trial: t, trials, project: p, canEdit, formula, forms, tab, setTab, onEdit, reload, items }) {
  const { npdEvals, npdReference, npdFormulas, npdItems, me } = useData();
  const s = trialState(t); const [bg, fg] = CHIP[s.key];
  const templates = useMemo(() => npdReference.rows.filter((r) => r.kind === "template").map((r) => r.data).filter((x) => x.is_active !== false), [npdReference.rows]);
  const [tplId, setTplId] = useState(() => { try { return localStorage.getItem(`npdTpl:${p.id}`) || ""; } catch { return ""; } });
  const template = tplId === "none" ? null : templates.find((x) => x.id === tplId) || guessTemplate(templates, p);
  const params = useMemo(() => (template ? npdReference.rows.filter((r) => r.kind === "template_param" && r.data.template_id === template.id).map((r) => r.data).sort((a, b) => (a.sequence_no || 0) - (b.sequence_no || 0)) : []), [npdReference.rows, template]);
  const evals = npdEvals.rows.filter((e) => e.trial_id === t.id);
  const weighed = t.weighed || {};
  const chk = trialChecks({ trial: t, items, weighed, params, evals });
  const clone = async () => { const r = await run(supabase.from("npd_trials").insert({ project_id: p.id, formula_id: t.formula_id, batch_no: `${t.batch_no || "Trial"} (copy)`, trial_date: todayISO(), batch_size: t.batch_size, batch_size_unit: t.batch_size_unit, prepared_by: t.prepared_by, checked_by: t.checked_by, purpose: t.purpose, trial_status: "open" }), "Trial cloned: change its number and date"); if (r.ok) reload(); };
  const TABS = [["sheet", "Batch Sheet"], ["details", "Details"], ["eval", `Evaluation${evals.length ? ` (${evals.length})` : ""}`], ["decision", "Decision"]];
  return (
    <div className="fx-card">
      <div className="fx-thead">
        <div><h2 className="mono" style={{ margin: 0 }}>{t.batch_no || "Trial"}</h2><div className="small-muted">{formula ? `Formula: version ${formula.version_number}` : "No formula linked"}{t.trial_date ? ` · ${fmtDate(t.trial_date)}` : ""}{t.purpose ? ` · ${t.purpose}` : ""}</div></div>
        <div className="fx-sp" />
        {canEdit && <button className="btn-ghost sm" onClick={clone}>⧉ Clone</button>}
        {canEdit && <button className="btn-ghost sm" onClick={onEdit}>✎ Edit Trial</button>}
        <span className="fx-chip big" style={{ background: bg, color: fg }}>{chipText(t)}</span>
      </div>
      <div className="fx-ready">{chk.items.map((i) => <span key={i.key} className="fx-rchip" style={{ borderColor: LV[i.level][1], color: LV[i.level][1] }} title={i.detail}>{LV[i.level][0]} {i.title}</span>)}</div>
      <div className="fx-tabs">{TABS.map(([k, l]) => <button key={k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{l}</button>)}</div>
      {tab === "sheet" && <BatchSheet trial={t} items={items} formula={formula} project={p} canEdit={canEdit} reload={reload} />}
      {tab === "details" && <div className="fx-facts">{[["Trial no.", t.batch_no], ["Date", t.trial_date && fmtDate(t.trial_date)], ["Formula", formula && `Version ${formula.version_number}`], ["Batch size", sizeText(t)], ["Prepared by", t.prepared_by], ["Checked by", t.checked_by], ["Purpose", t.purpose], ["Status", statusText(t)], ["Decision", decLabel(t)], ["Next action", t.next_action], ["Remarks", t.remarks]].map(([k, v]) => <div key={k}><small>{k}</small><b>{v || "—"}</b></div>)}</div>}
      {tab === "details" && (t.eval_observations || t.eval_conditions || t.eval_remarks) && <div className="fx-facts" style={{ marginTop: 8 }}>{[["General observations", t.eval_observations], ["Test conditions", t.eval_conditions], ["Additional remarks", t.eval_remarks]].map(([k, v]) => <div key={k}><small>{k}</small><b>{v || "—"}</b></div>)}</div>}
      {tab === "eval" && <Evaluation trial={t} trials={trials} params={params} templates={templates} template={template} setTpl={(v) => { setTplId(v); try { localStorage.setItem(`npdTpl:${p.id}`, v); } catch { /* ignore */ } }} evals={evals} project={p} canEdit={canEdit} reload={npdEvals.reload} allEvals={npdEvals.rows} reloadTrials={reload} />}
      {tab === "decision" && <Decision trial={t} project={p} canEdit={canEdit} reload={reload} chk={chk} formula={formula} forms={forms} items={items} onNewVersion={async () => {
        const from = formula; if (!from) { toast("This trial has no formula linked.", "err"); return; }
        const r = await supabase.from("npd_formulas").insert({ project_id: p.id, version_number: nextVersion(forms), version_date: todayISO(), status: "draft", prepared_by: me.full_name, reason_for_change: `From trial ${t.batch_no || ""}: rework needed${t.next_action ? ` - ${t.next_action}` : ""}`, total_percentage: from.total_percentage }).select("id").single();
        if (r.error) { toast(r.error.message, "err"); return; }
        const rows = items.map((i, pos) => ({ formula_id: r.data.id, project_id: p.id, ingredient_id: i.ingredient_id, ingredient_name: i.ingredient_name, trade_name: i.trade_name, phase: i.phase, percentage: i.percentage, role_note: i.role_note, remarks: i.remarks, position: pos }));
        const e = rows.length ? (await supabase.from("npd_formula_items").insert(rows)).error : null; if (e) { toast(e.message, "err"); return; }
        npdFormulas.reload(); npdItems.reload(); toast(`Formula version ${nextVersion(forms)} created: open the Formula tab to change it`); }} />}
    </div>
  );
}

function BatchSheet({ trial: t, items, formula, project, canEdit, reload }) {
  const [size, setSize] = useState(String(t.batch_size ?? "")); const [unit, setUnit] = useState(String(t.batch_size_unit || "g").toLowerCase() === "kg" ? "kg" : "g");
  const [w, setW] = useState(t.weighed || {}); const [busy, setBusy] = useState(false);
  const g = (Number(size) || 0) * (unit === "kg" ? 1000 : 1);
  const qty = (i) => ((Number(i.percentage) || 0) / 100) * g;
  const persist = async (next) => { setW(next); const e = (await supabase.from("npd_trials").update({ weighed: next }).eq("id", t.id)).error; if (e) toast(e.message, "err"); else reload(); };
  const tick = (i, patch) => persist({ ...w, [i.id]: { ...(w[i.id] || {}), ...patch } });
  const saveSize = async () => { setBusy(true); const r = await run(supabase.from("npd_trials").update({ batch_size: nm(size), batch_size_unit: unit }).eq("id", t.id), "Batch size saved"); setBusy(false); if (r.ok) reload(); };
  const done = items.filter((i) => w[i.id]?.w).length;
  const total = r2(items.reduce((s, i) => s + (Number(i.percentage) || 0), 0));
  const groups = []; items.forEach((i) => { const k = String(i.phase || "").trim() || "—"; let x = groups.find((y) => y.k === k); if (!x) { x = { k, rows: [] }; groups.push(x); } x.rows.push(i); }); groups.sort((a, b) => a.k.localeCompare(b.k));
  let n = 0;
  const pdf = async (mode) => { try { await npdPdf({ mode, landscape: false, title: `Trial batch sheet: ${t.batch_no || ""}`, fileName: `batch-sheet-${t.batch_no || "trial"}.pdf`,
    subtitle: [project.product_name, project.code, project.client_name, formula && `Formula v${formula.version_number}`, t.trial_date && fmtDate(t.trial_date), g && `Batch ${fmtG(g)}`, t.prepared_by && `Prepared by ${t.prepared_by}`, project.confidential && "CONFIDENTIAL"].filter(Boolean).join(" · "),
    head: ["Sr", "Ingredient / INCI", "Phase", "%", g ? "Qty" : "Qty (set batch size)", "Weighed", "Actual"], rows: groups.flatMap((x) => x.rows).map((i, k) => [k + 1, i.ingredient_name + (i.trade_name && i.trade_name !== i.ingredient_name ? ` (${i.trade_name})` : ""), i.phase || "", (Number(i.percentage) || 0).toFixed(4), g ? fmtG(qty(i)) : "", w[i.id]?.w ? "Yes" : "[   ]", w[i.id]?.actual ?? ""]),
    totalRow: ["", "Total", "", total.toFixed(4), g ? fmtG(g) : "", "", ""], columnStyles: { 3: { halign: "right" }, 4: { halign: "right" } },
    extra: (doc) => { const y = doc.lastAutoTable.finalY + 40; doc.setFontSize(9); doc.text("Prepared by: ______________________", 28, y); doc.text("Checked by: ______________________", 300, y); } }); } catch (e) { toast(`Could not make the PDF: ${e?.message || e}`, "err"); } };
  if (!formula) return <div className="rg-note amber">This trial has no formula linked. Use <b>Edit Trial</b> to choose one.</div>;
  return (
    <div>
      <div className="fx-bs-h"><div><h4 style={{ margin: 0 }}>Trial Batch Sheet</h4><div className="small-muted">Formula: version {formula.version_number}</div></div><span className="fx-sp" /><button className="btn-ghost sm" onClick={() => pdf("download")}>⬇ PDF</button><button className="btn-ghost sm" onClick={() => pdf("print")}>🖨 Print</button></div>
      <div className="fx-size"><label>Batch Size: <input className="form-inp" style={{ width: 110 }} inputMode="decimal" value={size} onChange={(e) => setSize(e.target.value)} disabled={!canEdit} /></label>
        <select className="inp inp-filter" value={unit} onChange={(e) => setUnit(e.target.value)} disabled={!canEdit}><option value="g">g</option><option value="kg">kg</option></select>
        {canEdit && <button className="btn-primary sm" onClick={saveSize} disabled={busy}>Save</button>}
        <span className="small-muted">{g ? `= ${fmtG(g)} (ml is treated as g)` : "Enter a batch size to see the quantity of each ingredient."}</span></div>
      <div className="fx-prog"><div><i style={{ width: `${items.length ? (done / items.length) * 100 : 0}%` }} /></div><b>{done} of {items.length} weighed</b>
        {canEdit && items.length > 0 && <><button className="fx-mini" onClick={() => persist(Object.fromEntries(items.map((i) => [i.id, { ...(w[i.id] || {}), w: true }])))}>Mark all</button><button className="fx-mini" onClick={() => persist({})}>Clear</button></>}</div>
      {items.length === 0 ? <div className="rg-note amber">Formula v{formula.version_number} has no ingredients yet. Add them in the Formula tab.</div> : (
        <div className="fx-bs">
          <div className="fx-bs-r head"><span>Sr.</span><span>Ingredient / INCI Name</span><span>Phase</span><span className="r">%</span><span className="r">Qty</span><span className="c">Weighed</span><span className="r">Actual (g)</span></div>
          {groups.map((x) => <div key={x.k}><div className="fx-phase" style={{ "--c": phCol(x.k) }}><b>Phase {x.k}</b><span>{x.rows.length} ingredient{x.rows.length > 1 ? "s" : ""}{g ? ` · ${fmtG(x.rows.reduce((s, i) => s + qty(i), 0))}` : ""}</span></div>
            {x.rows.map((i) => { n += 1; const wi = w[i.id] || {}; const diff = wi.actual != null && wi.actual !== "" && qty(i) > 0 ? ((Number(wi.actual) - qty(i)) / qty(i)) * 100 : null; return (
              <div key={i.id} className={`fx-bs-r${wi.w ? " done" : ""}`}><span>{n}</span><span><b>{i.trade_name || i.ingredient_name}</b>{i.trade_name && i.trade_name !== i.ingredient_name && <div className="small-muted">{i.ingredient_name}</div>}</span>
                <span><i className="fx-badge sm" style={{ background: phCol(x.k) + "22", color: phCol(x.k) }}>{x.k}</i></span><span className="r mono">{(Number(i.percentage) || 0).toFixed(4)}%</span><span className="r mono"><b>{g ? fmtG(qty(i)) : "—"}</b></span>
                <span className="c"><input type="checkbox" disabled={!canEdit} checked={!!wi.w} onChange={(e) => tick(i, { w: e.target.checked })} /></span>
                <span className="r">{wi.w && <input className="form-inp r mono" style={{ width: 90 }} disabled={!canEdit} inputMode="decimal" defaultValue={wi.actual ?? ""} placeholder={g ? String(Math.round(qty(i) * 100) / 100) : ""} onBlur={(e) => { const v = e.target.value.trim(); if (String(wi.actual ?? "") !== v) tick(i, { actual: v === "" ? null : nm(v) }); }} />}{diff != null && Math.abs(diff) >= 2 && <div className="npd-red" style={{ fontSize: 11 }}>{diff > 0 ? "+" : ""}{diff.toFixed(1)}%</div>}</span></div>); })}</div>)}
          <div className="fx-bs-r total"><span /><span><b>Total</b></span><span /><span className="r mono"><b>{total.toFixed(4)}%</b></span><span className="r mono"><b>{g ? fmtG(g) : ""}</b></span><span /><span /></div>
        </div>)}
    </div>
  );
}

function Evaluation({ trial: t, trials, params, templates, template, setTpl, evals, project, canEdit, reload, allEvals, reloadTrials }) {
  const byName = new Map(evals.map((e) => [String(e.parameter_name).toLowerCase(), e]));
  const base = params.map((p) => ({ name: p.parameter_name, type: p.parameter_type, mandatory: !!p.is_mandatory }));
  evals.forEach((e) => { if (!base.some((b) => b.name.toLowerCase() === String(e.parameter_name).toLowerCase())) base.push({ name: e.parameter_name, type: e.parameter_type || "text", mandatory: false }); });
  const [custom, setCustom] = useState([]); const [vals, setVals] = useState({}); const [newName, setNewName] = useState(""); const [newType, setNewType] = useState("rating"); const [busy, setBusy] = useState(false);
  const all = [...base, ...custom.filter((c) => !base.some((b) => b.name.toLowerCase() === c.name.toLowerCase()))];
  const val = (b) => { const e = byName.get(b.name.toLowerCase()); const v = vals[b.name] || {}; return { rating: v.rating ?? e?.rating_value ?? null, text: v.text ?? e?.text_value ?? "", num: v.num ?? e?.numeric_value ?? "", unit: v.unit ?? e?.unit ?? "", remarks: v.remarks ?? e?.remarks ?? "" }; };
  const set = (name, patch) => setVals((x) => ({ ...x, [name]: { ...(x[name] || {}), ...patch } }));
  const [notes, setNotes] = useState({ eval_observations: t.eval_observations || "", eval_conditions: t.eval_conditions || "", eval_remarks: t.eval_remarks || "" });
  const notesDirty = ["eval_observations", "eval_conditions", "eval_remarks"].some((k) => (txt(notes[k]) || "") !== (t[k] || ""));
  const changed = Object.keys(vals);
  const prev = trials.filter((x) => x.id !== t.id && allEvals.some((e) => e.trial_id === x.id))[0];
  const copyPrev = () => { const o = {}; allEvals.filter((e) => e.trial_id === prev.id).forEach((e) => { const b = all.find((x) => x.name.toLowerCase() === String(e.parameter_name).toLowerCase()); if (b) o[b.name] = { rating: e.rating_value ?? null, text: e.text_value ?? "", num: e.numeric_value ?? "", unit: e.unit ?? "", remarks: e.remarks ?? "" }; }); setVals((x) => ({ ...x, ...o })); toast(`Copied from ${prev.batch_no}: check and press Save`); };
  const quick = (n) => { const o = {}; all.filter((b) => b.type === "rating").forEach((b) => { if (val(b).rating == null) o[b.name] = { rating: n }; }); setVals((x) => { const m = { ...x }; Object.entries(o).forEach(([k, v]) => { m[k] = { ...(m[k] || {}), ...v }; }); return m; }); };
  const save = async () => {
    setBusy(true); let err = null;
    for (const name of changed) {
      const b = all.find((x) => x.name === name); if (!b) continue; const v = val(b); const ex = byName.get(name.toLowerCase());
      const row = { trial_id: t.id, project_id: project.id, parameter_name: name, parameter_type: b.type === "passfail" ? "passfail" : b.type, rating_value: b.type === "rating" ? (v.rating === "" ? null : v.rating) : null, text_value: b.type === "text" || b.type === "passfail" ? txt(v.text) : null, numeric_value: b.type === "number" ? nm(v.num) : null, unit: txt(v.unit), remarks: txt(v.remarks) };
      const r = ex ? await supabase.from("npd_trial_evals").update(row).eq("id", ex.id) : await supabase.from("npd_trial_evals").insert(row); if (r.error) { err = r.error; break; }
    }
    if (!err && notesDirty) { const r = await supabase.from("npd_trials").update({ eval_observations: txt(notes.eval_observations), eval_conditions: txt(notes.eval_conditions), eval_remarks: txt(notes.eval_remarks) }).eq("id", t.id); err = r.error; if (!err) reloadTrials(); }
    setBusy(false); if (err) { toast(err.message, "err"); return; } toast("Evaluation saved"); setVals({}); reload();
  };
  const ratings = all.map((b) => val(b)).filter((v, i) => all[i].type === "rating" && v.rating != null).map((v) => Number(v.rating));
  const avg = ratings.length ? Math.round((ratings.reduce((a, b) => a + b, 0) / ratings.length) * 10) / 10 : null;
  // compare with the other trials of this project
  const others = trials.filter((x) => allEvals.some((e) => e.trial_id === x.id)).slice(0, 6);
  const show = (e) => (!e ? "" : e.rating_value != null ? String(e.rating_value) : e.numeric_value != null ? `${e.numeric_value}${e.unit ? ` ${e.unit}` : ""}` : String(e.text_value || "").slice(0, 14));
  const names = [...new Set(allEvals.filter((e) => others.some((x) => x.id === e.trial_id)).map((e) => e.parameter_name))];
  return (
    <div>
      <div className="fx-bs-h"><div><h4 style={{ margin: 0 }}>Evaluation</h4><div className="small-muted">{avg != null ? `Average rating ${avg} of 5` : "Enter the checks done on this trial."} {params.filter((p) => p.is_mandatory).length ? "* = required" : ""}</div></div><span className="fx-sp" />
        <label className="small-muted">Checks for <select className="inp inp-filter" value={template ? template.id : "none"} onChange={(e) => setTpl(e.target.value)}>{templates.map((x) => <option key={x.id} value={x.id}>{x.template_name}</option>)}<option value="none">Only my own checks</option></select></label>
        {canEdit && <button className="btn-primary sm" disabled={(!changed.length && !notesDirty) || busy} onClick={save}>{busy ? "Saving…" : `Save evaluation${changed.length + (notesDirty ? 1 : 0) ? ` (${changed.length + (notesDirty ? 1 : 0)})` : ""}`}</button>}</div>
      {canEdit && <div className="fx-quick small-muted">Quick rate empty stars: {[1, 2, 3, 4, 5].map((n) => <button key={n} className="fx-mini" onClick={() => quick(n)}>★ {n}</button>)}{prev && <button className="fx-mini" onClick={copyPrev}>Copy from {prev.batch_no}</button>}</div>}
      <div className="fx-ev">{all.map((b) => { const v = val(b); return (
        <div key={b.name} className="fx-ev-r"><div className="fx-ev-n"><b>{b.name}{b.mandatory ? " *" : ""}</b><small>{b.type === "rating" ? "rating 1-5" : b.type === "passfail" ? "pass / fail" : b.type}</small></div>
          <div>{b.type === "rating" ? <div className="fx-stars fx-star5">{[1, 2, 3, 4, 5].map((n) => <button key={n} disabled={!canEdit} className={Number(v.rating) >= n ? "on" : ""} title={`${n} of 5`} onClick={() => set(b.name, { rating: Number(v.rating) === n ? "" : n })}>★</button>)}</div>
            : b.type === "passfail" ? <div className="fx-stars">{[["pass", "Pass"], ["fail", "Fail"]].map(([k, l]) => <button key={k} disabled={!canEdit} className={`${v.text === k ? "on" : ""} ${k}`} onClick={() => set(b.name, { text: v.text === k ? "" : k })}>{l}</button>)}</div>
            : b.type === "number" ? <div className="fx-num"><input className="form-inp" disabled={!canEdit} inputMode="decimal" value={v.num} onChange={(e) => set(b.name, { num: e.target.value })} /><input className="form-inp" style={{ width: 70 }} disabled={!canEdit} placeholder="unit" value={v.unit} onChange={(e) => set(b.name, { unit: e.target.value })} /></div>
            : <input className="form-inp" disabled={!canEdit} value={v.text} onChange={(e) => set(b.name, { text: e.target.value })} placeholder="Write what you observed" />}</div>
          <input className="form-inp" disabled={!canEdit} value={v.remarks} onChange={(e) => set(b.name, { remarks: e.target.value })} placeholder="Remarks" /></div>); })}
        {all.length === 0 && <div className="small-muted" style={{ padding: 10 }}>No checks yet. Choose a formula type above, or add your own below.</div>}</div>
      {canEdit && <div className="fx-addchk"><input className="form-inp" placeholder="Add your own check, e.g. Viscosity" value={newName} onChange={(e) => setNewName(e.target.value)} /><select className="inp inp-filter" value={newType} onChange={(e) => setNewType(e.target.value)}><option value="rating">Rating 1-5</option><option value="text">Text</option><option value="number">Number</option><option value="passfail">Pass/Fail</option></select><button className="btn-ghost sm" disabled={!newName.trim()} onClick={() => { setCustom((c) => [...c, { name: newName.trim(), type: newType, mandatory: false }]); setNewName(""); }}>＋ Add check</button></div>}
      <div className="fx-sec" style={{ marginTop: 14 }}>Evaluation Notes</div>
      <div className="fx-notes fx-notes3 fx-evn">{[["eval_observations", "General observations", "Overall look, feel and behaviour of this trial"], ["eval_conditions", "Test conditions", "e.g. room 25 °C, 24 h after making, 50 g in glass jar"], ["eval_remarks", "Additional remarks", "Anything else worth remembering"]].map(([k, l, ph]) => <label key={k}>{l}<textarea className="form-inp" rows={2} disabled={!canEdit} value={notes[k]} placeholder={ph} onChange={(e) => setNotes((x) => ({ ...x, [k]: e.target.value }))} /></label>)}</div>
      {others.length > 1 && names.length > 0 && <><div className="fx-sec" style={{ marginTop: 14 }}>Compared with the other trials</div>
        <div className="table-wrap"><table className="tbl"><thead><tr><th>Check</th>{others.map((x) => <th key={x.id} className={x.id === t.id ? "fx-cur" : ""}>{x.batch_no}</th>)}</tr></thead><tbody>{names.map((n) => <tr key={n}><td>{n}</td>{others.map((x) => { const e = allEvals.find((y) => y.trial_id === x.id && String(y.parameter_name).toLowerCase() === n.toLowerCase()); return <td key={x.id} className={x.id === t.id ? "fx-cur" : ""}>{show(e)}</td>; })}</tr>)}</tbody></table></div></>}
    </div>
  );
}

function Decision({ trial: t, project, canEdit, reload, chk, formula, onNewVersion }) {
  const [dec, setDec] = useState(t.decision || ""); const [next, setNext] = useState(t.next_action || ""); const [rem, setRem] = useState(t.remarks || ""); const [busy, setBusy] = useState(false); const [st, setSt] = useState(t.trial_status === "closed" || t.trial_status === "hold" ? t.trial_status : "open");
  const missing = chk.items.filter((i) => i.level === "bad" || i.level === "warn");
  const save = async (value, status) => {
    setBusy(true); const d = value === undefined ? dec : value; const st2 = status || st;
    const r = await run(supabase.from("npd_trials").update({ decision: d || null, trial_status: d ? (st2 === "open" ? "closed" : st2) : st2, next_action: txt(next), remarks: txt(rem) }).eq("id", t.id), d ? "Decision recorded" : status === "open" ? "Trial reopened" : "Status saved"); setBusy(false); if (r.ok) reload();
  };
  return (
    <div>
      <div className="fx-bs-h"><div><h4 style={{ margin: 0 }}>Decision</h4><div className="small-muted">What happens to this trial?</div></div></div>
      {missing.length > 0 && <div className="rg-note amber" style={{ marginBottom: 10 }}>Before deciding: {missing.map((i) => i.title).join(" · ")}</div>}
      <div className="fx-dec">{DECISIONS.map(([k, l, kind]) => <button key={k} disabled={!canEdit} className={`${dec === k ? "on" : ""} ${kind}`} onClick={() => { setDec(k); if (st === "open") setSt("closed"); }}>{dec === k ? "● " : "○ "}{l}</button>)}</div>
      <div className="fx-notes fx-notes3"><label>Status<select className="form-inp" disabled={!canEdit} value={st} onChange={(e) => setSt(e.target.value)}><option value="open">Open</option><option value="closed">Completed</option><option value="hold">On Hold</option></select></label>
        <label>Next action<textarea className="form-inp" rows={2} disabled={!canEdit} value={next} onChange={(e) => setNext(e.target.value)} placeholder="e.g. reduce thickener by 0.2%, make trial 3" /></label>
        <label>Remarks<textarea className="form-inp" rows={2} disabled={!canEdit} value={rem} onChange={(e) => setRem(e.target.value)} placeholder="Result notes" /></label></div>
      {canEdit && <div className="npd-actions" style={{ marginTop: 10 }}><button className="btn-primary" disabled={busy || (!dec && st === (t.trial_status || "open"))} onClick={() => save()}>{dec ? "Save decision" : "Save status"}</button>{t.decision && <button className="btn-ghost" disabled={busy} onClick={() => { setDec(""); setSt("open"); save("", "open"); }}>Reopen trial</button>}
        {(dec === "rework_needed" || t.decision === "rework_needed") && formula && <button className="btn-ghost" onClick={onNewVersion} title="Makes a new draft formula version from this trial's formula, with this trial as the reason">Start the next formula version</button>}</div>}
    </div>
  );
}

function TrialForm({ trial: t, project: p, forms, onClose, onSaved }) {
  const { npdTrials, me } = useData(); const year = new Date().getFullYear();
  const nextNo = () => { const n = npdTrials.rows.map((x) => { const m = String(x.batch_no || "").match(new RegExp(`^TB-${year}-(\\d+)$`)); return m ? Number(m[1]) : 0; }); return `TB-${year}-${String((n.length ? Math.max(...n) : 0) + 1).padStart(3, "0")}`; };
  const latest = forms.slice().sort((a, b) => b.version_number - a.version_number)[0];
  const [f, setF] = useState({ batch_no: t?.batch_no || nextNo(), trial_date: t?.trial_date || todayISO(), formula_id: t ? t.formula_id || "" : latest?.id || "", batch_size: t?.batch_size ?? "", batch_size_unit: String(t?.batch_size_unit || "g").toLowerCase() === "kg" ? "kg" : "g", purpose: t?.purpose || PURPOSES[0], prepared_by: t?.prepared_by || me.full_name || "", checked_by: t?.checked_by || "", remarks: t?.remarks || "" });
  const [busy, setBusy] = useState(false); const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const save = async () => {
    if (!f.batch_no.trim()) { toast("Enter the trial number.", "err"); return; }
    setBusy(true); const row = { project_id: p.id, formula_id: f.formula_id || null, batch_no: f.batch_no.trim(), trial_date: f.trial_date || null, batch_size: nm(f.batch_size), batch_size_unit: f.batch_size_unit, purpose: txt(f.purpose), prepared_by: txt(f.prepared_by), checked_by: txt(f.checked_by), remarks: txt(f.remarks) };
    const r = t ? await supabase.from("npd_trials").update(row).eq("id", t.id) : await supabase.from("npd_trials").insert({ ...row, trial_status: "open" }).select("id").single();
    setBusy(false); if (r.error) { toast(r.error.message, "err"); return; } toast(t ? "Trial updated" : "Trial added"); onSaved(t ? t.id : r.data?.id);
  };
  return (
    <Modal wide title={t ? "Edit trial" : "New trial"} onClose={onClose} actions={<><button className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" onClick={save} disabled={busy}>{busy ? "Saving…" : t ? "Save" : "Add trial"}</button></>}>
      <div className="form-grid">
        <Field label="Trial no."><input className="form-inp" value={f.batch_no} onChange={set("batch_no")} /></Field>
        <Field label="Date"><input className="form-inp" type="date" value={f.trial_date} onChange={set("trial_date")} /></Field>
        <Field label="Formula version"><select className="form-inp" value={f.formula_id} onChange={set("formula_id")}><option value="">—</option>{forms.slice().sort((a, b) => b.version_number - a.version_number).map((x) => <option key={x.id} value={x.id}>Version {x.version_number} ({x.status})</option>)}</select></Field>
        <Field label="Purpose"><select className="form-inp" value={f.purpose} onChange={set("purpose")}>{[...new Set([...PURPOSES, f.purpose].filter(Boolean))].map((x) => <option key={x}>{x}</option>)}</select></Field>
        <Field label="Batch size"><div style={{ display: "flex", gap: 6 }}><input className="form-inp" inputMode="decimal" value={f.batch_size} onChange={set("batch_size")} /><select className="form-inp" style={{ width: 80 }} value={f.batch_size_unit} onChange={set("batch_size_unit")}><option>g</option><option>kg</option></select></div></Field>
        <Field label="Prepared by"><input className="form-inp" value={f.prepared_by} onChange={set("prepared_by")} /></Field>
        <Field label="Checked by"><input className="form-inp" value={f.checked_by} onChange={set("checked_by")} /></Field>
      </div>
      <Field label="Remarks"><textarea className="form-inp" rows={2} value={f.remarks} onChange={set("remarks")} /></Field>
    </Modal>
  );
}
