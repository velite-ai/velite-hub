import { useState } from "react";
import { supabase } from "../supabase";
import { useData, toast } from "../lib/data";
import { todayISO } from "../lib/dates";
import { Field, Modal } from "../components/ui";
import { downloadCsv, parseCsv, tableFrom, isoDate, readFile, numIn } from "../lib/csv";
import { formulaTotal, nextVersion } from "../lib/npd";

// NPD: helpers used by the Formula and Trials screens: import a formula / trials from Excel (CSV), clone or branch a formula version.
const txt = (v) => { const s = String(v ?? "").trim(); return s || null; };
const nm = (v) => { const s = String(v ?? "").replace(/,/g, "").trim(); if (!s) return null; const n = Number(s); return Number.isFinite(n) ? n : null; };
const ikey = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
const label = (i) => `${i.inci_name}${i.trade_name && i.trade_name !== i.inci_name ? ` · ${i.trade_name}` : ""}`;
const FORMULA_COLS = { phase: ["phase"], ingredient_name: ["ingredient", "ingredientname", "inci", "inciname", "material"], trade_name: ["tradename", "trade"], percentage: ["percentage", "percent", "percentww", "w", "ww", "wwpercent", "qty"], remarks: ["remarks", "notes", "note"], role_note: ["role", "rolenote", "function"] };
export function ImportFormula({ ingredients, hasLines, onClose, onLines }) {
  const { npdIngredients } = useData(); const [plan, setPlan] = useState(null); const [mode, setMode] = useState("replace"); const [busy, setBusy] = useState(false);
  const pick = async (e) => {
    const f = e.target.files?.[0]; if (!f) return;
    const { items, missing } = tableFrom(parseCsv(await readFile(f)), FORMULA_COLS);
    if (missing.includes("ingredient_name") || missing.includes("percentage")) { setPlan({ error: "The file needs the columns Ingredient and % (Phase, Trade name and Remarks are optional)." }); return; }
    const byKey = new Map(); ingredients.forEach((i) => { byKey.set(ikey(i.inci_name), i); if (i.trade_name) byKey.set(ikey(i.trade_name), byKey.get(ikey(i.trade_name)) || i); byKey.set(ikey(label(i)), i); });
    const rows = items.filter((r) => r.ingredient_name && !/^total$/i.test(r.ingredient_name)).map((r) => {
      const pct = numIn(r.percentage); const hit = byKey.get(ikey(r.ingredient_name)) || (r.trade_name ? byKey.get(ikey(r.trade_name)) : null);
      return { ...r, pct, hit, bad: pct == null ? `"${r.percentage}" is not a number` : null };
    });
    setPlan({ rows, name: f.name });
  };
  const unknown = plan?.rows ? [...new Map(plan.rows.filter((r) => !r.hit && !r.bad).map((r) => [ikey(r.ingredient_name), r])).values()] : [];
  const bad = plan?.rows?.filter((r) => r.bad).length || 0;
  const go = async () => {
    setBusy(true); const made = new Map();
    if (unknown.length) {
      const res = await supabase.from("npd_ingredients").insert(unknown.map((r) => ({ inci_name: r.ingredient_name, trade_name: txt(r.trade_name), is_active: true, notes: "Added from a formula import" }))).select("id,inci_name,trade_name");
      if (res.error) { setBusy(false); toast(res.error.message, "err"); return; }
      res.data.forEach((i) => made.set(ikey(i.inci_name), i)); npdIngredients.reload();
    }
    const lines = plan.rows.filter((r) => !r.bad).map((r) => { const h = r.hit || made.get(ikey(r.ingredient_name)); return { key: Math.random().toString(36).slice(2), id: null, ingredient_id: h?.id || null, ingredient_name: h?.inci_name || r.ingredient_name, trade_name: h?.trade_name || r.trade_name || "", phase: r.phase, percentage: String(r.pct), role_note: r.role_note, remarks: r.remarks }; });
    setBusy(false); onLines(lines, mode === "replace");
  };
  const ok = plan?.rows ? plan.rows.length - bad : 0;
  return (
    <Modal wide title="Import a formula from Excel" onClose={onClose} actions={<><button className="btn-ghost" onClick={onClose}>Cancel</button>{plan?.rows && <button className="btn-primary" onClick={go} disabled={busy || !ok}>{busy ? "Working…" : `Load ${ok} lines`}</button>}</>}>
      <p className="small-muted">Save your Excel sheet as <b>CSV</b> and choose it here. Columns: Phase, Ingredient, Trade name, %, Role, Remarks. The lines are loaded on screen only: nothing is saved until you press <b>Save this version</b>. Ingredients that are not in the Ingredients list are added to it first.</p>
      <input type="file" accept=".csv,text/csv" onChange={pick} />
      {plan?.error && <div className="rg-note amber" style={{ marginTop: 8 }}>{plan.error}</div>}
      {plan?.rows && <>
        {hasLines && <p style={{ marginTop: 8 }}><label><input type="radio" checked={mode === "replace"} onChange={() => setMode("replace")} /> Replace the lines on screen</label> &nbsp; <label><input type="radio" checked={mode === "add"} onChange={() => setMode("add")} /> Add to the lines on screen</label></p>}
        <p className="small-muted">{plan.rows.length} lines read; total {plan.rows.reduce((a, r) => a + (r.pct || 0), 0).toFixed(2)}%.{unknown.length ? ` ${unknown.length} ingredient${unknown.length > 1 ? "s are" : " is"} not in the Ingredients list and will be added: ${unknown.slice(0, 8).map((r) => r.ingredient_name).join(", ")}${unknown.length > 8 ? "…" : ""}.` : " All ingredients are in the list."}{bad ? ` ${bad} line${bad > 1 ? "s" : ""} with a wrong % will be skipped.` : ""}</p>
        <div className="table-wrap" style={{ maxHeight: 260, overflow: "auto" }}><table className="tbl"><thead><tr><th>Phase</th><th>Ingredient</th><th>%</th><th></th></tr></thead><tbody>{plan.rows.map((r) => <tr key={r._row}><td>{r.phase}</td><td>{r.ingredient_name}</td><td>{r.percentage}</td><td>{r.bad ? <span className="npd-red">{r.bad}</span> : r.hit ? "✓" : <span className="small-muted">new</span>}</td></tr>)}</tbody></table></div></>}
    </Modal>
  );
}

export function CloneFormula({ project, formulas, from, lines, onClose, onDone }) {
  const { npdProjects, npdFormulas, me } = useData(); const [dest, setDest] = useState("same"); const [why, setWhy] = useState(""); const [busy, setBusy] = useState(false); const [q, setQ] = useState("");
  const others = npdProjects.rows.filter((x) => !x.deleted_at && x.id !== project.id && (!q || [x.product_name, x.client_name, x.brand_name, x.code].join(" ").toLowerCase().includes(q.toLowerCase()))).slice(0, 80);
  const go = async () => {
    setBusy(true);
    const target = dest === "same" ? project : npdProjects.rows.find((x) => x.id === dest);
    const tForms = dest === "same" ? formulas : npdFormulas.rows.filter((f) => f.project_id === target.id);
    const reason = txt(why) || (dest === "same" ? null : `Cloned from ${project.code} ${project.product_name || ""} v${from.version_number}`);
    const r = await supabase.from("npd_formulas").insert({ project_id: target.id, version_number: nextVersion(tForms), version_date: todayISO(), status: "draft", prepared_by: me.full_name, reason_for_change: reason, total_percentage: formulaTotal(lines.map((l) => ({ percentage: nm(l.percentage) }))) }).select("id").single();
    if (r.error) { setBusy(false); toast(r.error.message, "err"); return; }
    const rows = lines.filter((l) => l.ingredient_name.trim()).map((l, pos) => ({ formula_id: r.data.id, project_id: target.id, ingredient_id: l.ingredient_id || null, ingredient_name: l.ingredient_name.trim(), trade_name: txt(l.trade_name), phase: txt(l.phase), percentage: nm(l.percentage) ?? 0, role_note: txt(l.role_note), remarks: txt(l.remarks), position: pos }));
    const e = rows.length ? (await supabase.from("npd_formula_items").insert(rows)).error : null;
    setBusy(false); if (e) { toast(e.message, "err"); return; }
    toast(dest === "same" ? `Version ${nextVersion(tForms)} made` : `Cloned into ${target.product_name || target.code} as v${nextVersion(tForms)}`); onDone(dest === "same" ? r.data.id : null);
  };
  return (
    <Modal title={`Clone formula v${from.version_number}`} onClose={onClose} actions={<><button className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" onClick={go} disabled={busy}>{busy ? "Cloning…" : "Clone"}</button></>}>
      <p className="small-muted" style={{ marginBottom: 8 }}>Copies the ingredients as they are on screen now, as a new draft version. The original stays as it was.</p>
      <Field label="Copy it to"><select className="form-inp" value={dest} onChange={(e) => setDest(e.target.value)}><option value="same">This project: a new version</option>{others.map((x) => <option key={x.id} value={x.id}>{x.product_name || x.brand_name} · {x.client_name || "Internal"} · {x.code}</option>)}</select></Field>
      <Field label="Find a project"><input className="form-inp" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Type a product, client, brand or code to narrow the list" /></Field>
      <Field label="Note (optional)"><textarea className="form-inp" rows={2} value={why} onChange={(e) => setWhy(e.target.value)} placeholder={dest === "same" ? "What are you changing, and why?" : "e.g. repeat of the formula for another brand"} /></Field>
    </Modal>
  );
}

export function NewVersion({ project, formulas, from, lines, onClose, onDone }) {
  const [why, setWhy] = useState(""); const [busy, setBusy] = useState(false); const { me } = useData();
  const go = async () => {
    setBusy(true);
    const r = await supabase.from("npd_formulas").insert({ project_id: project.id, version_number: nextVersion(formulas), version_date: todayISO(), status: "draft", prepared_by: me.full_name, reason_for_change: txt(why), total_percentage: formulaTotal(lines.map((l) => ({ percentage: nm(l.percentage) }))) }).select("id").single();
    if (r.error) { setBusy(false); toast(r.error.message, "err"); return; }
    const rows = lines.filter((l) => l.ingredient_name.trim()).map((l, pos) => ({ formula_id: r.data.id, project_id: project.id, ingredient_id: l.ingredient_id || null, ingredient_name: l.ingredient_name.trim(), trade_name: txt(l.trade_name), phase: txt(l.phase), percentage: nm(l.percentage) ?? 0, role_note: txt(l.role_note), remarks: txt(l.remarks), position: pos }));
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

const TRIAL_COLS = { batch_no: ["trialno", "trial", "batchno", "batch"], trial_date: ["date", "trialdate"], version: ["formulaversion", "version", "formula"], batch_size: ["batchsize", "size", "quantity"], batch_size_unit: ["unit"], prepared_by: ["preparedby"], checked_by: ["checkedby"], purpose: ["purpose"], next_action: ["nextaction", "next"], remarks: ["remarks", "notes", "note"] };
export function ImportTrials({ project, formulas, existing, onClose, onDone }) {
  const [plan, setPlan] = useState(null); const [busy, setBusy] = useState(false);
  const pick = async (e) => {
    const f = e.target.files?.[0]; if (!f) return;
    const { items, missing } = tableFrom(parseCsv(await readFile(f)), TRIAL_COLS);
    if (missing.includes("batch_no") && missing.includes("trial_date")) { setPlan({ error: "The file needs a Trial no. or a Date column." }); return; }
    const have = new Set(existing.map((t) => `${String(t.batch_no || "").toLowerCase()}|${t.trial_date || ""}`));
    const rows = items.map((r) => {
      const date = isoDate(r.trial_date); const vn = Number(String(r.version).replace(/[^0-9]/g, "")) || null; const form = vn ? formulas.find((x) => Number(x.version_number) === vn) : null;
      const size = numIn(r.batch_size); const dup = have.has(`${r.batch_no.toLowerCase()}|${date || ""}`);
      const bad = !r.batch_no && !date ? "Empty row" : r.trial_date && !date ? `Date "${r.trial_date}" not understood` : r.batch_size && size == null ? `Batch size "${r.batch_size}" is not a number` : r.version && !form ? `This project has no formula ${r.version}` : null;
      return { ...r, date, form, size, bad, dup };
    });
    setPlan({ rows });
  };
  const good = plan?.rows?.filter((r) => !r.bad && !r.dup) || [];
  const go = async () => {
    setBusy(true);
    const e = (await supabase.from("npd_trials").insert(good.map((r) => ({ project_id: project.id, formula_id: r.form?.id || null, batch_no: txt(r.batch_no), trial_date: r.date, batch_size: r.size, batch_size_unit: txt(r.batch_size_unit) || "kg", purpose: txt(r.purpose), prepared_by: txt(r.prepared_by), checked_by: txt(r.checked_by), next_action: txt(r.next_action), remarks: txt(r.remarks), trial_status: "open" })))).error;
    setBusy(false); if (e) { toast(e.message, "err"); return; }
    toast(`${good.length} trial${good.length > 1 ? "s" : ""} added`); onDone();
  };
  return (
    <Modal wide title="Import trials from Excel" onClose={onClose} actions={<><button className="btn-ghost" onClick={onClose}>Cancel</button>{plan?.rows && <button className="btn-primary" onClick={go} disabled={busy || !good.length}>{busy ? "Adding…" : `Add ${good.length} trial${good.length === 1 ? "" : "s"}`}</button>}</>}>
      <p className="small-muted">Save your Excel sheet as <b>CSV</b>. Columns: Trial no., Date, Formula version (e.g. v2), Batch size, Unit, Prepared by, Checked by, Purpose, Next action, Remarks. A file made with <b>Export Excel</b> can be loaded again. Trials with the same number and date that already exist are skipped. New trials start as Open.</p>
      <input type="file" accept=".csv,text/csv" onChange={pick} />
      {plan?.error && <div className="rg-note amber" style={{ marginTop: 8 }}>{plan.error}</div>}
      {plan?.rows && <div className="table-wrap" style={{ maxHeight: 280, overflow: "auto", marginTop: 8 }}><table className="tbl"><thead><tr><th>Row</th><th>Trial</th><th>Date</th><th>Formula</th><th>Size</th><th></th></tr></thead><tbody>{plan.rows.map((r) => <tr key={r._row}><td>{r._row}</td><td>{r.batch_no}</td><td>{r.date || ""}</td><td>{r.form ? `v${r.form.version_number}` : ""}</td><td>{r.batch_size}</td><td>{r.bad ? <span className="npd-red">{r.bad}</span> : r.dup ? <span className="small-muted">already exists</span> : "✓"}</td></tr>)}</tbody></table></div>}
    </Modal>
  );
}

