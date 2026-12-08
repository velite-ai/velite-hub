import { useMemo, useState } from "react";
import { supabase } from "../supabase";
import { useData, run, toast } from "../lib/data";
import { fmtDate, todayISO } from "../lib/dates";
import { Empty, Field, Modal, SearchBox } from "../components/ui";
import { STAGES, TYPE_LABEL, isLive, isStuck, idleDays } from "../lib/npd";
import Project from "./NpdProject";
import Ingredients from "./NpdIngredients";

// NPD: the project board is the first screen. Projects with no activity for 30 days are marked red.
const txt = (v) => { const s = String(v ?? "").trim(); return s || null; };
const CATS = [["skin_care", "Skin care"], ["sun_care", "Sun care"], ["hair_care", "Hair care"], ["lip_care", "Lip care"], ["body_care", "Body care"], ["face_wash", "Face wash"]];
export const catLabel = (c) => (CATS.find((x) => x[0] === c)?.[1]) || (c ? String(c).replace(/_/g, " ") : "");
const FILTERS = [["all", "All projects"], ["third_party", "Third-party"], ["internal", "Internal"], ["stuck", "Stuck over 30 days"], ["closed", "Closed"]];

export default function Npd() {
  const { npdProjects, npdFormulas, npdTrials, npdNotes, canNpdEdit } = useData();
  const [view, setView] = useState("board"); const [openId, setOpenId] = useState(null); const [filter, setFilter] = useState("all"); const [q, setQ] = useState(""); const [adding, setAdding] = useState(false);
  const today = todayISO();
  // when anything last happened on a project: the project, its formulas, trials and notes
  const touched = useMemo(() => { const m = {}; const add = (id, t) => { if (id && t) (m[id] ||= []).push(t); }; npdFormulas.rows.forEach((f) => add(f.project_id, f.updated_at)); npdTrials.rows.forEach((t) => add(t.project_id, t.updated_at)); npdNotes.rows.forEach((n) => add(n.project_id, n.created_at)); return m; }, [npdFormulas.rows, npdTrials.rows, npdNotes.rows]);
  const counts = useMemo(() => { const f = {}, t = {}; npdFormulas.rows.forEach((x) => { f[x.project_id] = (f[x.project_id] || 0) + 1; }); npdTrials.rows.forEach((x) => { t[x.project_id] = (t[x.project_id] || 0) + 1; }); return { f, t }; }, [npdFormulas.rows, npdTrials.rows]);
  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    return npdProjects.rows.filter((p) => !p.deleted_at
      && (filter === "closed" ? p.status === "closed" : isLive(p))
      && (filter !== "third_party" || p.project_type === "third_party") && (filter !== "internal" || p.project_type !== "third_party")
      && (filter !== "stuck" || isStuck(p, touched[p.id] || [], today))
      && (!s || [p.product_name, p.brand_name, p.client_name, p.code].join(" ").toLowerCase().includes(s)));
  }, [npdProjects.rows, filter, q, touched, today]);
  const opened = openId ? npdProjects.rows.find((p) => p.id === openId) : null;
  const stuckN = useMemo(() => npdProjects.rows.filter((p) => isStuck(p, touched[p.id] || [], today)).length, [npdProjects.rows, touched, today]);

  if (opened) return <div className="section qcp"><Project project={opened} onBack={() => setOpenId(null)} touched={touched[opened.id] || []} /></div>;
  const card = (p) => {
    const idle = idleDays(p, touched[p.id] || [], today), stuck = isStuck(p, touched[p.id] || [], today), late = p.target_launch_date && p.target_launch_date < today && isLive(p);
    return (
      <button key={p.id} className={`npd-card${stuck ? " stuck" : ""}`} onClick={() => setOpenId(p.id)}>
        <b>{p.product_name || p.brand_name || p.code}</b>
        <span className="npd-sub">{[p.client_name, p.brand_name && p.brand_name !== p.product_name ? p.brand_name : null].filter(Boolean).join(" · ") || "No client"}</span>
        <span className="npd-meta"><span className="npd-pill">{TYPE_LABEL[p.project_type] || p.project_type || "—"}</span>{p.confidential && <span className="npd-pill lock" title="Confidential: only owners and the people named on the project can open it">🔒</span>}{p.priority === "high" && <span className="npd-pill hi">High</span>}{p.status === "on_hold" && <span className="npd-pill">On hold</span>}{p.status === "proposed" && <span className="npd-pill">Proposed</span>}</span>
        <span className="npd-foot"><span>{counts.f[p.id] ? `Formula v${counts.f[p.id]}` : "No formula"}{counts.t[p.id] ? ` · ${counts.t[p.id]} trial${counts.t[p.id] > 1 ? "s" : ""}` : ""}</span>
          {stuck ? <span className="npd-red">{idle} days idle</span> : late ? <span className="npd-red">Past {fmtDate(p.target_launch_date)}</span> : p.target_launch_date ? <span>Due {fmtDate(p.target_launch_date)}</span> : null}</span>
      </button>);
  };
  return (
    <div className="section qcp">
      <div className="mt-hero npd-hero"><div><div className="mt-hero-title">🧪 NPD</div><div className="mt-hero-sub">New product development · projects, formulas and trials{!canNpdEdit && " · view only"}</div></div>
        {canNpdEdit && view === "board" && <button className="qc-add" onClick={() => setAdding(true)}>＋ New project</button>}</div>
      <div className="tk-views qc-tabs">{[["board", `📋 Board (${npdProjects.rows.filter(isLive).length})`], ["ingredients", "🧴 Ingredients"]].map(([k, l]) => <button key={k} className={view === k ? "on" : ""} onClick={() => setView(k)}>{l}</button>)}</div>
      {view === "ingredients" ? <Ingredients /> : (<>
        <div className="qc-filters" style={{ marginBottom: 10, flexWrap: "wrap" }}>
          <div className="rg-search" style={{ flex: 1, minWidth: 200 }}><SearchBox value={q} onChange={setQ} placeholder="🔎 Search product, client, brand, code" /></div>
          <div className="tk-views">{FILTERS.map(([k, l]) => <button key={k} className={filter === k ? "on" : ""} onClick={() => setFilter(k)}>{l}{k === "stuck" && stuckN ? ` (${stuckN})` : ""}</button>)}</div>
        </div>
        {npdProjects.loading ? <div className="loading">Loading…</div> : filter === "closed" ? (
          rows.length === 0 ? <Empty>No closed projects.</Empty> : <div className="npd-grid">{rows.map(card)}</div>
        ) : (
          <div className="npd-scroll"><div className="npd-board">{STAGES.map((st) => {
            const list = rows.filter((p) => p.stage === st.k).sort((a, b) => (isStuck(b, touched[b.id] || [], today) ? 1 : 0) - (isStuck(a, touched[a.id] || [], today) ? 1 : 0) || (a.target_launch_date || "9999").localeCompare(b.target_launch_date || "9999"));
            return <div key={st.k} className="npd-col"><h4>{st.label}<span>{list.length}</span></h4><div className="npd-hint">{st.hint}</div>{list.length === 0 ? <div className="small-muted" style={{ padding: 6 }}>Nothing here</div> : list.map(card)}</div>;
          })}</div></div>)}
      </>)}
      {adding && <NewProject onClose={() => setAdding(false)} onCreated={(id) => { setAdding(false); setOpenId(id); }} />}
    </div>
  );
}

function NewProject({ onClose, onCreated }) {
  const { npdProjects } = useData();
  const [f, setF] = useState({ product_name: "", client_name: "", project_type: "internal", product_category: "", brand_name: "", target_launch_date: "", priority: "medium", remarks: "" });
  const [busy, setBusy] = useState(false); const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const save = async () => {
    if (!f.product_name.trim()) { toast("Enter the product name.", "err"); return; }
    if (f.project_type === "third_party" && !f.client_name.trim()) { toast("Enter the client for a third-party project.", "err"); return; }
    setBusy(true);
    const year = new Date().getFullYear(); const n = npdProjects.rows.filter((p) => String(p.code || "").includes(`-${year}-`)).map((p) => Number(String(p.code).split("-").pop()) || 0);
    const code = `VH-NPD-${year}-${String((n.length ? Math.max(...n) : 0) + 1).padStart(3, "0")}`;
    const r = await supabase.from("npd_projects").insert({ code, product_name: f.product_name.trim(), client_name: txt(f.client_name), project_type: f.project_type, product_category: txt(f.product_category), brand_name: txt(f.brand_name), target_launch_date: f.target_launch_date || null, priority: f.priority, remarks: txt(f.remarks), stage: "idea", status: "active", confidential: f.project_type === "third_party" }).select("id").single();
    setBusy(false);
    if (r.error) { toast(r.error.message, "err"); return; }
    toast(`Project ${code} created`); npdProjects.reload(); onCreated(r.data.id);
  };
  return (
    <Modal wide title="New project" onClose={onClose} actions={<><button className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" onClick={save} disabled={busy}>{busy ? "Saving…" : "Create project"}</button></>}>
      <div className="form-grid">
        <Field label="Product name"><input className="form-inp" value={f.product_name} onChange={set("product_name")} placeholder="e.g. Niacinamide serum 10%" /></Field>
        <Field label="Type"><select className="form-inp" value={f.project_type} onChange={set("project_type")}><option value="internal">Internal</option><option value="third_party">Third-party (confidential)</option><option value="new_product">New product</option></select></Field>
        <Field label="Client" hint={f.project_type === "third_party" ? "Needed for a third-party project." : "Leave empty for an internal product."}><input className="form-inp" value={f.client_name} onChange={set("client_name")} /></Field>
        <Field label="Brand"><input className="form-inp" value={f.brand_name} onChange={set("brand_name")} /></Field>
        <Field label="Category"><select className="form-inp" value={f.product_category} onChange={set("product_category")}><option value="">—</option>{CATS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        <Field label="Target launch date"><input className="form-inp" type="date" value={f.target_launch_date} onChange={set("target_launch_date")} /></Field>
        <Field label="Priority"><select className="form-inp" value={f.priority} onChange={set("priority")}><option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option></select></Field>
      </div>
      <Field label="Notes"><textarea className="form-inp" rows={2} value={f.remarks} onChange={set("remarks")} /></Field>
      {f.project_type === "third_party" && <div className="rg-note amber">Third-party projects are confidential: only owners and the people you name on the project can open them.</div>}
    </Modal>
  );
}
