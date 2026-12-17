import { useEffect, useMemo, useState } from "react";
import { supabase } from "../supabase";
import { useData, run, toast } from "../lib/data";
import { fmtDate, todayISO } from "../lib/dates";
import { Empty, Field, Modal, useConfirm } from "../components/ui";
import Formula from "./NpdFormula";
import Trials from "./NpdTrials";
import { catLabel, STAGES8, STAGE8_LABEL, STAGE8_BY_KEY, stageKey, stagePatch, TYPE_LABEL, formulaTotal, totalState, totalText, usageWarning, batchSheet, nextVersion, latestFormula, trialState, idleDays, isStuck } from "../lib/npd";

// NPD: one project, one page: the brief, the formula (with its live 100% total), the trials and the notes.
const txt = (v) => { const s = String(v ?? "").trim(); return s || null; };
const nm = (v) => { const s = String(v ?? "").replace(/,/g, "").trim(); if (!s) return null; const n = Number(s); return Number.isFinite(n) ? n : null; };
const ikey = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
const label = (i) => `${i.inci_name}${i.trade_name && i.trade_name !== i.inci_name ? ` · ${i.trade_name}` : ""}`;
const BRIEF = [["concept", "Concept"], ["target_user", "Who it is for"], ["key_claims", "Key claims"], ["texture_preference", "Texture"], ["fragrance_preference", "Fragrance"], ["pack_size_options", "Pack sizes"], ["target_mrp", "Target MRP"], ["moq", "Minimum order"], ["market", "Market"], ["client_notes", "Client notes"]];

const TABS = [["overview", "📋", "Overview"], ["brief", "📝", "Brief"], ["formula", "🧪", "Formula"], ["trials", "🔬", "Trials"], ["packaging", "📦", "Packaging"], ["artwork", "🎨", "Artwork"], ["costing", "💰", "Costing"], ["stability", "⏱", "Stability"], ["qc", "✅", "QC Specs"], ["gates", "🚦", "Stage Gates"], ["activity", "💬", "Activity"]];

export default function Project({ project: p, onBack, touched }) {
  const d = useData(); const { canNpdEdit, isOwner, npdProjects, profiles } = d;
  const [edit, setEdit] = useState(false); const [tab, setTab] = useState("overview"); const today = todayISO(); const [ask, dialog] = useConfirm();
  const del = async () => { if (!(await ask({ title: "Delete project", body: `Delete "${p.product_name || p.code}" (${p.code})? It disappears from the lists. Its formulas and trials are kept in the database, and an owner can bring it back.`, okText: "Delete project", danger: true }))) return; const r = await run(supabase.from("npd_projects").update({ deleted_at: new Date().toISOString() }).eq("id", p.id), "Project deleted"); if (r.ok) { npdProjects.reload(); onBack(); } };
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
          <button className="nx-edit" onClick={() => setEdit(true)}>✎ Edit</button>{isOwner && <button className="nx-edit" style={{ color: "#dc2626" }} onClick={del}>🗑 Delete project</button>}</div>}
      {dialog}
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
