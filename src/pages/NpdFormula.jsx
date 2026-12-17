import { useEffect, useMemo, useState } from "react";
import { supabase } from "../supabase";
import { useData, toast } from "../lib/data";
import { fmtDate, todayISO } from "../lib/dates";
import { Empty, useConfirm } from "../components/ui";
import { downloadCsv } from "../lib/csv";
import { npdPdf } from "../lib/npdPdf";
import { formulaTotal, nextVersion, latestFormula, batchSheet, r2 } from "../lib/npd";
import { formulaChecks, guessTemplate } from "../lib/npdCheck";
import { ImportFormula, CloneFormula, NewVersion } from "./NpdTools";

// NPD · Formula tab: the formula builder (grouped by phase, live 100% total) beside a live "Completeness check",
// cost and mix, and what changed since the previous version.
const txt = (v) => { const s = String(v ?? "").trim(); return s || null; };
const nm = (v) => { const s = String(v ?? "").replace(/,/g, "").trim(); if (!s) return null; const n = Number(s); return Number.isFinite(n) ? n : null; };
const label = (i) => `${i.inci_name}${i.trade_name && i.trade_name !== i.inci_name ? ` · ${i.trade_name}` : ""}`;
const PH_COLORS = ["#0d9488", "#7c3aed", "#d97706", "#e11d48", "#2563eb", "#16a34a", "#9333ea", "#0891b2", "#ea580c", "#4b5563"];
const PHASES = "ABCDEFGHIJ".split("");
const STATUSES = [["draft", "Draft"], ["trial", "Trial"], ["approved", "Approved"], ["hold", "Hold"]];
const LV = { bad: ["⛔", "#dc2626", "#fef2f2"], warn: ["⚠️", "#b45309", "#fffbeb"], ok: ["✓", "#15803d", "#f0fdf4"], info: ["ℹ️", "#475569", "#f8fafc"] };
const newKey = () => Math.random().toString(36).slice(2);
const dotOf = (ing) => !ing ? ["#9ca3af", "Not in the Ingredients list"] : ing.availability_status === "commercially_available" ? ["#16a34a", "Commercially available"] : ing.availability_status === "sample_available" ? ["#f59e0b", "Sample only"] : ing.availability_status === "proposed" ? ["#f59e0b", "Proposed"] : ["#9ca3af", "Availability not recorded"];

export default function Formula({ project: p, canEdit }) {
  const { npdFormulas, npdItems, npdIngredients } = useData(); const [ask, dialog] = useConfirm();
  const formulas = useMemo(() => npdFormulas.rows.filter((f) => f.project_id === p.id).sort((a, b) => a.version_number - b.version_number), [npdFormulas.rows, p.id]);
  const [pick, setPick] = useState(null); const [ver, setVer] = useState(0); const [newV, setNewV] = useState(null); const [cloneV, setCloneV] = useState(null);
  const cur = formulas.find((f) => f.id === pick) || latestFormula(formulas);
  const startFirst = async () => { const r = await supabase.from("npd_formulas").insert({ project_id: p.id, version_number: 1, version_date: todayISO(), status: "draft" }).select("id").single(); if (r.error) { toast(r.error.message, "err"); return; } npdFormulas.reload(); setPick(r.data.id); };
  const del = async (f) => {
    if (!(await ask({ title: "Delete formula version", body: `Delete version ${f.version_number}? Its ingredient lines are deleted too. Trials that used it stay, without a formula link.`, okText: "Delete version", danger: true }))) return;
    const r = await supabase.from("npd_formulas").delete().eq("id", f.id); if (r.error) { toast(r.error.message, "err"); return; }
    toast(`Version ${f.version_number} deleted`); setPick(null); npdFormulas.reload(); npdItems.reload();
  };
  if (formulas.length === 0) return (
    <div className="ipanel"><div className="ipanel-head"><div><h3>Formula</h3></div>{canEdit && <button className="btn-primary sm" onClick={startFirst}>＋ Start the first formula</button>}</div><Empty>No formula yet.</Empty></div>);
  const items = npdItems.rows.filter((i) => i.formula_id === cur.id).sort((a, b) => a.position - b.position);
  const prev = formulas.filter((f) => f.version_number < cur.version_number).pop();
  const prevItems = prev ? npdItems.rows.filter((i) => i.formula_id === prev.id) : null;
  return (
    <>
      <FormulaView key={`${cur.id}-${ver}`} project={p} canEdit={canEdit} formula={cur} formulas={formulas} items={items} prevItems={prevItems} ingredients={npdIngredients.rows}
        onPick={(id) => { setPick(id); setVer((v) => v + 1); }} onDelete={() => del(cur)} onNewVersion={(lines) => setNewV(lines)} onClone={(lines) => setCloneV(lines)}
        onSaved={() => { npdFormulas.reload(); npdItems.reload(); setVer((v) => v + 1); }} />
      {newV && <NewVersion project={p} formulas={formulas} from={cur} lines={newV} onClose={() => setNewV(null)} onDone={(id) => { setNewV(null); npdFormulas.reload(); npdItems.reload(); setPick(id); setVer((v) => v + 1); }} />}
      {cloneV && <CloneFormula project={p} formulas={formulas} from={cur} lines={cloneV} onClose={() => setCloneV(null)} onDone={(id) => { setCloneV(null); npdFormulas.reload(); npdItems.reload(); if (id) { setPick(id); setVer((v) => v + 1); } }} />}
      {dialog}
    </>
  );
}
function FormulaView({ project, canEdit, formula, formulas, items, prevItems, ingredients, onPick, onDelete, onNewVersion, onClone, onSaved }) {
  const { npdReference } = useData();
  const byId = useMemo(() => new Map(ingredients.map((i) => [i.id, i])), [ingredients]);
  const byLabel = useMemo(() => new Map(ingredients.map((i) => [label(i).toLowerCase(), i])), [ingredients]);
  const templates = useMemo(() => npdReference.rows.filter((r) => r.kind === "template").map((r) => r.data).filter((t) => t.is_active !== false), [npdReference.rows]);
  const tagNames = useMemo(() => { const m = {}; templates.forEach((t) => (t.required_categories || []).forEach((c) => { m[c.tag_id] = c.tag_name; })); return m; }, [templates]);
  const [tplId, setTplId] = useState(() => { try { return localStorage.getItem(`npdTpl:${project.id}`) || ""; } catch { return ""; } });
  const template = tplId === "none" ? null : templates.find((t) => t.id === tplId) || guessTemplate(templates, project);
  const chooseTpl = (v) => { setTplId(v); try { localStorage.setItem(`npdTpl:${project.id}`, v); } catch { /* ignore */ } };
  const [lines, setLines] = useState(() => items.map((i) => ({ key: i.id, id: i.id, ingredient_id: i.ingredient_id, ingredient_name: i.ingredient_name || "", trade_name: i.trade_name || "", phase: i.phase || "", percentage: String(i.percentage ?? ""), role_note: i.role_note || "", remarks: i.remarks || "" })));
  const [meta, setMeta] = useState({ reason: formula.reason_for_change || "", notes: formula.notes || "", ph_min: formula.ph_min ?? "", ph_max: formula.ph_max ?? "" });
  const [status, setStatus] = useState(formula.status || "draft");
  const [dirty, setDirty] = useState(false); const [metaDirty, setMetaDirty] = useState(false); const [busy, setBusy] = useState(false); const [size, setSize] = useState(""); const [importing, setImporting] = useState(false); const [showOk, setShowOk] = useState(false);
  const [balanceKey, setBalanceKey] = useState("");
  const setLine = (i, patch) => { setLines((x) => x.map((l, j) => (j === i ? { ...l, ...patch } : l))); setDirty(true); };
  const pickIng = (i, text) => { const hit = byLabel.get(text.trim().toLowerCase()); setLine(i, hit ? { ingredient_id: hit.id, ingredient_name: hit.inci_name, trade_name: hit.trade_name || "" } : { ingredient_id: null, ingredient_name: text, trade_name: "" }); };
  const addLine = (phase) => { setLines((x) => [...x, { key: newKey(), id: null, ingredient_id: null, ingredient_name: "", trade_name: "", phase: phase || (x.length ? x[x.length - 1].phase : "A") || "A", percentage: "", role_note: "", remarks: "" }]); setDirty(true); };
  const setMetaF = (k) => (e) => { setMeta((m) => ({ ...m, [k]: e.target.value })); setMetaDirty(true); };

  const ordered = useMemo(() => lines.map((l, idx) => ({ ...l, idx })).sort((a, b) => String(a.phase || "~").localeCompare(String(b.phase || "~")) || a.idx - b.idx), [lines]);
  const groups = useMemo(() => { const g = []; ordered.forEach((l) => { const k = String(l.phase || "").trim() || "—"; let x = g.find((y) => y.phase === k); if (!x) { x = { phase: k, rows: [] }; g.push(x); } x.rows.push(l); }); return g; }, [ordered]);
  const prevLines = prevItems ? prevItems.map((i) => ({ ingredient_id: i.ingredient_id, ingredient_name: i.ingredient_name, percentage: i.percentage })) : null;
  const meta2 = { ...formula, reason_for_change: meta.reason, ph_min: meta.ph_min === "" ? null : meta.ph_min, ph_max: meta.ph_max === "" ? null : meta.ph_max };
  const chk = useMemo(() => formulaChecks({ lines: lines.map((l) => ({ ...l, percentage: nm(l.percentage) ?? 0 })), ingredients, template, tagNames, prevLines, formula: meta2, versionNo: formula.version_number }), [lines, ingredients, template, tagNames, prevItems, meta.reason, meta.ph_min, meta.ph_max]); // eslint-disable-line
  const total = chk.total; const gap = r2(100 - total);
  const balTarget = lines.find((l) => l.key === balanceKey) || lines.find((l) => /^(aqua|water)/i.test(l.ingredient_name)) || lines.slice().sort((a, b) => (nm(b.percentage) || 0) - (nm(a.percentage) || 0))[0];

  const saveMeta = async () => {
    const e = (await supabase.from("npd_formulas").update({ reason_for_change: txt(meta.reason), notes: txt(meta.notes), ph_min: nm(meta.ph_min), ph_max: nm(meta.ph_max) }).eq("id", formula.id)).error;
    if (e) { toast(e.message, "err"); return false; } setMetaDirty(false); return true;
  };
  const save = async () => {
    setBusy(true);
    const rows = ordered.filter((l) => l.ingredient_name.trim()).map((l, pos) => ({ ...(l.id ? { id: l.id } : {}), formula_id: formula.id, project_id: project.id, ingredient_id: l.ingredient_id || null, ingredient_name: l.ingredient_name.trim(), trade_name: txt(l.trade_name), phase: txt(l.phase), percentage: nm(l.percentage) ?? 0, role_note: txt(l.role_note), remarks: txt(l.remarks), position: pos }));
    const keep = new Set(rows.filter((r) => r.id).map((r) => r.id)); const gone = items.filter((i) => !keep.has(i.id)).map((i) => i.id);
    let e = null;
    if (gone.length) e = (await supabase.from("npd_formula_items").delete().in("id", gone)).error;
    const upd = rows.filter((r) => r.id), ins = rows.filter((r) => !r.id);
    if (!e && upd.length) e = (await supabase.from("npd_formula_items").upsert(upd, { onConflict: "id" })).error;
    if (!e && ins.length) e = (await supabase.from("npd_formula_items").insert(ins)).error;
    if (!e) e = (await supabase.from("npd_formulas").update({ total_percentage: formulaTotal(rows), status, reason_for_change: txt(meta.reason), notes: txt(meta.notes), ph_min: nm(meta.ph_min), ph_max: nm(meta.ph_max) }).eq("id", formula.id)).error;
    setBusy(false); if (e) { toast(e.message, "err"); return; }
    toast("Formula saved"); setDirty(false); setMetaDirty(false); onSaved();
  };
  const changeStatus = async (v) => { setStatus(v); if (!dirty) { const r = await supabase.from("npd_formulas").update({ status: v }).eq("id", formula.id); if (r.error) toast(r.error.message, "err"); else { toast("Status updated"); onSaved(); } } else setDirty(true); };
  const outLines = ordered.filter((l) => l.ingredient_name.trim());
  const exportCsv = () => downloadCsv(`formula-${project.code}-v${formula.version_number}.csv`, [["Phase", "Ingredient", "Trade name", "%", "Role", "Remarks"], ...outLines.map((l) => [l.phase, l.ingredient_name, l.trade_name, l.percentage, l.role_note, l.remarks]), ["", "Total", "", total.toFixed(2), "", ""]]);
  const pdf = async (mode) => {
    const sh = size ? batchSheet(outLines.map((l) => ({ ...l, percentage: nm(l.percentage) || 0 })), size) : null;
    const rows = outLines.map((l, i) => [l.phase, l.ingredient_name + (l.trade_name && l.trade_name !== l.ingredient_name ? ` (${l.trade_name})` : ""), nm(l.percentage) == null ? "" : String(nm(l.percentage)), ...(sh ? [sh[i].grams >= 1000 ? `${(sh[i].grams / 1000).toFixed(3)} kg` : `${sh[i].grams} g`] : []), l.role_note, l.remarks]);
    try {
      await npdPdf({ mode, landscape: false, title: `Formula v${formula.version_number}: ${project.product_name || project.code}`, fileName: `formula-${project.code}-v${formula.version_number}.pdf`,
        subtitle: [project.code, project.client_name, project.brand_name && `Brand: ${project.brand_name}`, `Status: ${status}`, formula.version_date && fmtDate(formula.version_date), formula.prepared_by && `Prepared by ${formula.prepared_by}`, (meta.ph_min !== "" || meta.ph_max !== "") && `pH ${meta.ph_min || "?"} to ${meta.ph_max || "?"}`, size && `Batch of ${size} kg`, project.confidential && "CONFIDENTIAL"].filter(Boolean).join(" · "),
        head: ["Phase", "Ingredient", "%", ...(sh ? [`For ${size} kg`] : []), "Role", "Remarks"], rows, totalRow: ["", "Total", total.toFixed(2), ...(sh ? [""] : []), "", ""], columnStyles: { 2: { halign: "right" } },
        extra: (doc) => { let y = doc.lastAutoTable.finalY + 18; const H = doc.internal.pageSize.getHeight(); const line = (t, bold) => { if (y > H - 50) { doc.addPage(); y = 40; } doc.setFont("helvetica", bold ? "bold" : "normal"); doc.setFontSize(bold ? 10 : 8.5); doc.text(doc.splitTextToSize(t, 530), 28, y); y += bold ? 14 : 11 * Math.ceil(t.length / 120); };
          line(`Completeness check: ${chk.verdict.label} (score ${chk.score}/100)`, true); chk.items.filter((i) => i.level === "bad" || i.level === "warn").forEach((i) => line(`${i.level === "bad" ? "FIX" : "CHECK"}: ${i.title}${i.detail ? ` - ${i.detail}` : ""}`));
          if (chk.cost.perKg) { y += 4; line(`Raw material cost about Rs ${chk.cost.perKg.toFixed(2)} per kg (${chk.cost.coveredPct}% of the formula has a price)`); }
          if (meta.notes) { y += 4; line("Chemist notes", true); line(meta.notes); } } });
    } catch (e) { toast(`Could not make the PDF: ${e?.message || e}`, "err"); }
  };
  const idx = formulas.findIndex((f) => f.id === formula.id);
  const dim = (k) => (k === "bad" ? "#dc2626" : k === "warn" ? "#d97706" : "#16a34a");
  const ringBg = `conic-gradient(${dim(chk.verdict.key)} ${chk.score * 3.6}deg, #e5e7eb 0)`;
  const sections = [["bad", "Fix first"], ["warn", "Look at"], ["info", "Good to know"]];
  const oks = chk.items.filter((i) => i.level === "ok");
  const cStat = (n, one, tail) => (n ? `${n} ${one}${n > 1 ? "s" : ""} ${tail}` : "");
  return (
    <div className="fx">
      <div className="fx-bar">
        <label className="fx-lbl">Version <select className="inp inp-filter" value={formula.id} onChange={(e) => onPick(e.target.value)}>{formulas.map((f) => <option key={f.id} value={f.id}>V{f.version_number} ({f.status})</option>)}</select></label>
        {canEdit && <label className="fx-lbl">Status <select className="inp inp-filter" value={status} onChange={(e) => changeStatus(e.target.value)}>{STATUSES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>}
        <span className="fx-sp" />
        {canEdit && <button className="btn-ghost sm" onClick={() => onClone(outLines)} title="Copy this formula as a new version here, or into another project">⧉ Clone</button>}
        <button className="btn-ghost sm" onClick={exportCsv}>📗 Excel</button>
        {canEdit && <button className="btn-ghost sm" onClick={() => setImporting(true)}>⬆ Import</button>}
        <button className="btn-ghost sm" onClick={() => pdf("print")}>🖨 Print</button>
        <button className="btn-ghost sm" onClick={() => pdf("download")}>⬇ PDF</button>
        {canEdit && <button className="btn-ghost sm fx-del" onClick={onDelete}>🗑 Delete</button>}
        {canEdit && <button className="btn-primary sm" onClick={() => onNewVersion(outLines)}>＋ New Version</button>}
      </div>
      <div className="small-muted" style={{ margin: "-2px 0 8px" }}>{formula.version_name ? `${formula.version_name} · ` : ""}{formula.version_date ? `${fmtDate(formula.version_date)} · ` : ""}{formula.prepared_by ? `by ${formula.prepared_by}` : ""}{idx > 0 ? ` · changed from V${formulas[idx - 1].version_number}` : ""}</div>
      <div className="fx-grid">
        <div className="fx-main">
          <div className="fx-card">
            <div className="fx-card-h"><h3>Formula Builder</h3>
              <span className="small-muted">{outLines.length} ingredients · {groups.filter((g) => g.phase !== "—").length || (outLines.length ? 1 : 0)} phases</span>
              {canEdit && <button className="btn-ghost sm" onClick={() => addLine()}>＋ Add Ingredient</button>}</div>
            <datalist id="npd-ing">{ingredients.filter((i) => i.is_active).map((i) => <option key={i.id} value={label(i)} />)}</datalist>
            <div className="fx-head"><span>Phase</span><span>Ingredient</span><span>INCI name</span><span className="r">% w/w</span><span>Role</span><span title="Availability">Status</span><span /></div>
            {groups.length === 0 && <div className="small-muted" style={{ padding: 16 }}>No ingredients yet. Add them one by one, or use Import.</div>}
            {groups.map((g, gi) => { const col = PH_COLORS[Math.max(0, PHASES.indexOf(g.phase)) % PH_COLORS.length] || PH_COLORS[gi % 10]; const sub = r2(g.rows.reduce((s, l) => s + (nm(l.percentage) || 0), 0)); return (
              <div key={g.phase}>
                <div className="fx-phase" style={{ "--c": col }}><b>Phase {g.phase}</b><span>{g.rows.length} ingredient{g.rows.length > 1 ? "s" : ""} · {sub.toFixed(2)}%</span>{canEdit && <button className="fx-mini" onClick={() => addLine(g.phase === "—" ? "" : g.phase)}>＋ add</button>}</div>
                {g.rows.map((l) => { const ing = l.ingredient_id ? byId.get(l.ingredient_id) : null; const [dc, dt] = dotOf(ing); const dupe = chk.items.find((i) => i.key === "dup")?.detail.includes(l.ingredient_name); return (
                  <div key={l.key} className="fx-row" style={{ "--c": col }}>
                    <span>{canEdit ? <select className="fx-ph" value={PHASES.includes(l.phase) ? l.phase : l.phase || ""} onChange={(e) => setLine(l.idx, { phase: e.target.value })}><option value="">?</option>{[...new Set([...PHASES, l.phase].filter(Boolean))].map((x) => <option key={x}>{x}</option>)}</select> : <i className="fx-badge">{l.phase || "?"}</i>}</span>
                    <span>{canEdit ? <input className="form-inp" list="npd-ing" value={ing ? label(ing) : l.ingredient_name} onChange={(e) => pickIng(l.idx, e.target.value)} placeholder="Type to search the ingredient list" /> : <b>{l.trade_name || l.ingredient_name}</b>}{canEdit && !ing && l.ingredient_name && <div className="small-muted">Not in the Ingredients list</div>}{dupe && <div className="npd-red" style={{ fontSize: 12 }}>used more than once</div>}</span>
                    <span className="fx-inci">{l.ingredient_name || "—"}</span>
                    <span className="r">{canEdit ? <input className="form-inp r mono" inputMode="decimal" value={l.percentage} onChange={(e) => setLine(l.idx, { percentage: e.target.value })} /> : <b className="mono">{(nm(l.percentage) ?? 0).toFixed(4)}</b>}</span>
                    <span>{canEdit ? <input className="form-inp" value={l.role_note} onChange={(e) => setLine(l.idx, { role_note: e.target.value })} placeholder={ing?.main_type || "role"} /> : l.role_note || <span className="small-muted">-</span>}</span>
                    <span><i className="fx-dot" style={{ background: dc }} title={dt} /></span>
                    <span>{canEdit && <button className="icon-btn" title="Remove this line" onClick={() => { setLines((x) => x.filter((y) => y.key !== l.key)); setDirty(true); }}>✕</button>}</span>
                  </div>); })}
              </div>); })}
            <div className="fx-total">
              <span>Total</span>
              <div className="meter"><i className={chk.total === 100 ? "ok" : total > 100 ? "high" : "low"} style={{ width: `${Math.min(100, Math.max(0, total))}%` }} /></div>
              <b className={gap === 0 ? "ok" : "bad"}>{total.toFixed(4)}%</b>
            </div>
            {canEdit && gap !== 0 && lines.length > 0 && balTarget && (
              <div className="fx-balance">{gap > 0 ? `${gap.toFixed(2)}% short.` : `${(-gap).toFixed(2)}% too much.`} Balance with <select className="inp inp-filter" value={balTarget.key} onChange={(e) => setBalanceKey(e.target.value)}>{lines.filter((l) => l.ingredient_name).map((l) => <option key={l.key} value={l.key}>{l.trade_name || l.ingredient_name} ({l.percentage || 0}%)</option>)}</select>
                <button className="btn-ghost sm" onClick={() => { const i = lines.findIndex((l) => l.key === balTarget.key); const nv = r2((nm(balTarget.percentage) || 0) + gap); if (nv < 0) { toast("That line is too small to take it off.", "err"); return; } setLine(i, { percentage: String(nv) }); }}>{gap > 0 ? "Add" : "Take off"} {Math.abs(gap).toFixed(2)}% there → {r2((nm(balTarget.percentage) || 0) + gap)}%</button></div>)}
          </div>

          <div className="fx-card">
            <div className="fx-card-h"><h3>Chemist Notes <small className="small-muted">V{formula.version_number}</small></h3>{canEdit && <button className="btn-primary sm" disabled={!metaDirty || dirty} title={dirty ? "Use Save this version below: it saves the ingredients and the notes together" : ""} onClick={async () => { if (await saveMeta()) { toast("Notes saved"); onSaved(); } }}>Save Notes</button>}</div>
            <div className="fx-notes">
              <label>Reason for this version / change<textarea className="form-inp" rows={3} disabled={!canEdit} value={meta.reason} onChange={setMetaF("reason")} placeholder="Why was this version created? What changed from the previous version?" /></label>
              <div>Target pH range<div className="fx-ph2"><input className="form-inp" disabled={!canEdit} inputMode="decimal" placeholder="Min" value={meta.ph_min} onChange={setMetaF("ph_min")} /><span>to</span><input className="form-inp" disabled={!canEdit} inputMode="decimal" placeholder="Max" value={meta.ph_max} onChange={setMetaF("ph_max")} /></div></div>
              <label className="fx-wide">Formulator observations and notes<textarea className="form-inp" rows={4} disabled={!canEdit} value={meta.notes} onChange={setMetaF("notes")} placeholder="Record observations, decisions, compatibility notes, process instructions, or any remarks for this formula version…" /></label>
            </div>
          </div>
          <div className="fx-card fx-batch"><label className="small-muted">Batch sheet for <input className="inp inp-filter" style={{ width: 80, display: "inline-block" }} inputMode="decimal" placeholder="kg" value={size} onChange={(e) => setSize(e.target.value)} /> kg</label>
            {size && Number(size) > 0 && <div className="fx-batch-t">{batchSheet(outLines.map((l) => ({ ...l, percentage: nm(l.percentage) || 0 })), size).map((l, i) => <div key={i}><span><i className="fx-badge sm">{l.phase || "?"}</i> {l.ingredient_name}</span><b>{l.grams >= 1000 ? `${(l.grams / 1000).toFixed(3)} kg` : `${l.grams} g`}</b></div>)}</div>}</div>
        </div>

        <aside className="fx-side">
          <div className="fx-card">
            <div className="fx-card-h"><h3>Completeness Check</h3><span className="small-muted" title="Updates as you type">● live</span></div>
            <div className="fx-verdict" style={{ "--c": dim(chk.verdict.key) }}>
              <div className="fx-ring" style={{ background: ringBg }}><b>{chk.score}</b></div>
              <div><b>{chk.verdict.label}</b><div className="small-muted">{[cStat(chk.bad, "thing", "to fix"), cStat(chk.warn, "thing", "to look at")].filter(Boolean).join(" · ") || "Nothing to fix"}</div></div>
            </div>
            <label className="fx-tpl small-muted">Formula type <select className="inp inp-filter" value={template ? template.id : "none"} onChange={(e) => chooseTpl(e.target.value)}>{templates.map((t) => <option key={t.id} value={t.id}>{t.template_name}</option>)}<option value="none">None (basic checks)</option></select></label>
            {sections.map(([lv, title]) => { const list = chk.items.filter((i) => i.level === lv); if (!list.length) return null; const [ic, fg, bg] = LV[lv]; return (
              <div key={lv}><div className="fx-sec">{title}</div>{list.map((i) => <div key={i.key} className="fx-chk" style={{ background: bg, borderLeftColor: fg }}><span>{ic}</span><div><b>{i.title}</b>{i.detail && <div className="small-muted">{i.detail}</div>}</div></div>)}</div>); })}
            {oks.length > 0 && <div><button className="fx-sec fx-toggle" onClick={() => setShowOk(!showOk)}>{showOk ? "▾" : "▸"} {oks.length} good</button>{showOk && oks.map((i) => <div key={i.key} className="fx-chk" style={{ background: LV.ok[2], borderLeftColor: LV.ok[1] }}><span>{LV.ok[0]}</span><div><b>{i.title}</b>{i.detail && <div className="small-muted">{i.detail}</div>}</div></div>)}</div>}
          </div>

          <div className="fx-card">
            <div className="fx-card-h"><h3>Cost and Mix</h3></div>
            {chk.cost.perKg > 0 ? <><div className="fx-cost"><div><small>Raw material cost / kg</small><b>₹{chk.cost.perKg.toLocaleString("en-IN", { maximumFractionDigits: 2 })}</b></div><div><small>per 100 g</small><b>₹{chk.cost.per100g.toLocaleString("en-IN", { maximumFractionDigits: 2 })}</b></div></div>
              <div className="small-muted">{chk.cost.coveredPct}% of the formula has a price in the Ingredients list. Raw materials only: no packing, processing or wastage.</div>
              {chk.cost.drivers.map((d) => <div key={d.name} className="fx-drv"><span>{d.name}</span><div><i style={{ width: `${d.share}%` }} /></div><b>{d.share}%</b></div>)}</> : <div className="small-muted">No prices yet: add price per kg in the Ingredients list to see the cost.</div>}
            {Object.keys(chk.phases).length > 0 && <><div className="fx-sec">Share by phase</div>
              <div className="fx-stack">{Object.entries(chk.phases).sort().map(([k, v]) => <i key={k} title={`Phase ${k}: ${v}%`} style={{ width: `${Math.max(1, Math.min(100, v))}%`, background: PH_COLORS[Math.max(0, PHASES.indexOf(k)) % 10] }} />)}</div>
              <div className="fx-legend">{Object.entries(chk.phases).sort().map(([k, v]) => <span key={k}><i style={{ background: PH_COLORS[Math.max(0, PHASES.indexOf(k)) % 10] }} />{k} {v}%</span>)}</div></>}
          </div>

          {chk.diff && <div className="fx-card">
            <div className="fx-card-h"><h3>Changes from the previous version</h3></div>
            {!chk.diff.added.length && !chk.diff.removed.length && !chk.diff.changed.length ? <div className="small-muted">Same as the previous version.</div> : <>
              {chk.diff.added.map((d) => <div key={"a" + d.name} className="fx-diff add"><b>＋</b> {d.name} <span>{d.to}%</span></div>)}
              {chk.diff.removed.map((d) => <div key={"r" + d.name} className="fx-diff rem"><b>−</b> {d.name} <span>was {d.from}%</span></div>)}
              {chk.diff.changed.map((d) => <div key={"c" + d.name} className="fx-diff chg"><b>↔</b> {d.name} <span>{d.from}% → {d.to}%</span></div>)}</>}
          </div>}
        </aside>
      </div>

      {canEdit && (dirty || metaDirty) && <div className="fx-save"><span>You have changes that are not saved.</span><button className="btn-ghost sm" onClick={onSaved}>Discard</button><button className="btn-primary" onClick={save} disabled={busy}>{busy ? "Saving…" : "Save this version"}</button></div>}
      {importing && <ImportFormula ingredients={ingredients} hasLines={lines.some((l) => l.ingredient_name.trim())} onClose={() => setImporting(false)} onLines={(add, replace) => { setLines((x) => (replace ? add : [...x, ...add])); setDirty(true); setImporting(false); toast(`${add.length} lines loaded: check them, then press Save this version`); }} />}
    </div>
  );
}
