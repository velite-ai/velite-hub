import { useMemo, useState } from "react";
import { supabase } from "../supabase";
import { useData, toast } from "../lib/data";
import { fmtDate, todayISO } from "../lib/dates";
import { Empty, Field, Modal, SearchBox } from "../components/ui";
import { CATS, catLabel, STAGES8, STAGE8_BY_KEY, stageKey, stagePatch, TYPE_LABEL, isLive, isStuck, idleDays, latestFormula, formulaTotal, totalState } from "../lib/npd";
import { downloadCsv, parseCsv, tableFrom, isoDate, readFile } from "../lib/csv";
import { npdPdf } from "../lib/npdPdf";
import Project from "./NpdProject";
import Ingredients from "./NpdIngredients";

// NPD: laid out like the old NPD app (left menu: Dashboard, Projects, Masters, Reports) with the eight stages as board columns.
const txt = (v) => { const s = String(v ?? "").trim(); return s || null; };
const FILTERS = [["all", "All projects"], ["third_party", "Third-party"], ["internal", "Internal"], ["stuck", "Stuck over 30 days"], ["closed", "Closed"]];
const NAV = [["dashboard", "🏠", "Dashboard"], ["projects", "📁", "Projects"], ["_m", "Masters"], ["ingredients", "🧴", "Ingredients"], ["templates", "📑", "Templates"], ["_r", "Reports"], ["reports", "📊", "Reports"]];

export default function Npd() {
  const { npdProjects, npdFormulas, npdTrials, npdNotes, npdItems, npdReference, canNpdEdit } = useData();
  const [view, setView] = useState("dashboard"); const [shape, setShape] = useState("board"); const [openId, setOpenId] = useState(null); const [sort, setSort] = useState("default"); const [importing, setImporting] = useState(false); const [filter, setFilter] = useState("all"); const [q, setQ] = useState(""); const [adding, setAdding] = useState(false);
  const today = todayISO();
  // when anything last happened on a project: the project, its formulas, trials and notes
  const touched = useMemo(() => { const m = {}; const add = (id, t) => { if (id && t) (m[id] ||= []).push(t); }; npdFormulas.rows.forEach((f) => add(f.project_id, f.updated_at)); npdTrials.rows.forEach((t) => add(t.project_id, t.updated_at)); npdNotes.rows.forEach((n) => add(n.project_id, n.created_at)); return m; }, [npdFormulas.rows, npdTrials.rows, npdNotes.rows]);
  const counts = useMemo(() => { const f = {}, t = {}; npdFormulas.rows.forEach((x) => { f[x.project_id] = (f[x.project_id] || 0) + 1; }); npdTrials.rows.forEach((x) => { t[x.project_id] = (t[x.project_id] || 0) + 1; }); return { f, t }; }, [npdFormulas.rows, npdTrials.rows]);
  const live = useMemo(() => npdProjects.rows.filter((p) => !p.deleted_at && isLive(p)), [npdProjects.rows]);
  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    return npdProjects.rows.filter((p) => !p.deleted_at
      && (filter === "closed" ? p.status === "closed" : isLive(p))
      && (filter !== "third_party" || p.project_type === "third_party") && (filter !== "internal" || p.project_type !== "third_party")
      && (filter !== "stuck" || isStuck(p, touched[p.id] || [], today))
      && (!s || [p.product_name, p.brand_name, p.client_name, p.code].join(" ").toLowerCase().includes(s)));
  }, [npdProjects.rows, filter, q, touched, today]);
  const sorted = useMemo(() => {
    const d = (p) => String(p.created_at || ""); const nm = (p) => String(p.product_name || p.brand_name || "").toLowerCase();
    const by = { newest: (a, b) => d(b).localeCompare(d(a)), oldest: (a, b) => d(a).localeCompare(d(b)), due: (a, b) => (a.target_launch_date || "9999").localeCompare(b.target_launch_date || "9999"), name: (a, b) => nm(a).localeCompare(nm(b)) }[sort];
    return by ? rows.slice().sort(by) : rows;
  }, [rows, sort]);
  const exportProjects = () => downloadCsv(`npd-projects-${todayISO()}.csv`, [["Code", "Product", "Client", "Brand", "Type", "Category", "Stage", "Status", "Priority", "Start date", "Target launch date", "Created on", "Notes"], ...sorted.map((p) => [p.code, p.product_name, p.client_name, p.brand_name, TYPE_LABEL[p.project_type] || p.project_type, catLabel(p.product_category) === "—" ? "" : catLabel(p.product_category), STAGE8_BY_KEY[stageKey(p)].label, String(p.status || "").replace(/_/g, " "), p.priority, p.start_date, p.target_launch_date, String(p.created_at || "").slice(0, 10), p.remarks])]);
  const printProjects = async (mode) => {
    try { await npdPdf({ mode, title: "NPD projects", subtitle: `${sorted.length} project${sorted.length === 1 ? "" : "s"} · ${FILTERS.find((f) => f[0] === filter)[1]}${q.trim() ? ` · Search: ${q.trim()}` : ""} · ${fmtDate(today)}`, fileName: `npd-projects-${today}.pdf`,
      head: ["Code", "Product", "Client", "Brand", "Type", "Stage", "Status", "Priority", "Target launch", "Created"],
      rows: sorted.map((p) => [p.code, p.product_name || "", p.client_name || "", p.brand_name || "", TYPE_LABEL[p.project_type] || "", STAGE8_BY_KEY[stageKey(p)].label, String(p.status || "").replace(/_/g, " "), p.priority || "", p.target_launch_date ? fmtDate(p.target_launch_date) : "", p.created_at ? fmtDate(String(p.created_at).slice(0, 10)) : ""]) }); }
    catch (e) { toast(`Could not make the PDF: ${e?.message || e}`, "err"); }
  };
  const stuckList = useMemo(() => live.filter((p) => isStuck(p, touched[p.id] || [], today)), [live, touched, today]);
  const opened = openId ? npdProjects.rows.find((p) => p.id === openId) : null;
  const go = (k) => { setView(k); setOpenId(null); };
  const open = (id) => setOpenId(id);

  const card = (p) => {
    const idle = idleDays(p, touched[p.id] || [], today), stuck = isStuck(p, touched[p.id] || [], today), late = p.target_launch_date && p.target_launch_date < today && isLive(p);
    const st = STAGE8_BY_KEY[stageKey(p)];
    return (
      <button key={p.id} className={`nx-card${stuck ? " stuck" : ""}`} style={{ "--c": st.color }} onClick={() => open(p.id)}>
        <b>{p.product_name || p.brand_name || p.code}</b>
        <span className="npd-sub">{[p.client_name, p.brand_name && p.brand_name !== p.product_name ? p.brand_name : null].filter(Boolean).join(" · ") || "No client"}</span>
        <span className="npd-meta"><span className={`npd-pill ${p.project_type === "third_party" ? "tp" : "in"}`}>{TYPE_LABEL[p.project_type] || p.project_type || "—"}</span>{p.confidential && <span className="npd-pill lock" title="Confidential: only owners and the people named on the project can open it">🔒</span>}{p.priority === "high" && <span className="npd-pill hi">High</span>}{p.status === "on_hold" && <span className="npd-pill">On hold</span>}{p.status === "proposed" && <span className="npd-pill">Proposed</span>}</span>
        <span className="npd-foot"><span>{counts.f[p.id] ? `Formula v${counts.f[p.id]}` : "No formula"}{counts.t[p.id] ? ` · ${counts.t[p.id]} trial${counts.t[p.id] > 1 ? "s" : ""}` : ""}</span>
          {stuck ? <span className="npd-red">{idle} days idle</span> : late ? <span className="npd-red">Past {fmtDate(p.target_launch_date)}</span> : p.target_launch_date ? <span>Due {fmtDate(p.target_launch_date)}</span> : null}</span>
      </button>);
  };
  const stageChip = (p) => { const st = STAGE8_BY_KEY[stageKey(p)]; return <span className="nx-chip" style={{ background: st.soft, color: st.color, borderColor: st.color }}>{st.label}</span>; };

  const projectsView = (
    <>
      <div className="nx-bar">
        <div className="rg-search" style={{ flex: 1, minWidth: 220 }}><SearchBox value={q} onChange={setQ} placeholder="🔎 Search product, client, brand, code" /></div>
        <div className="tk-views">{FILTERS.map(([k, l]) => <button key={k} className={filter === k ? "on" : ""} onClick={() => setFilter(k)}>{l}{k === "stuck" && stuckList.length ? ` (${stuckList.length})` : ""}</button>)}</div>
        <div className="tk-views">{[["board", "▦ Board"], ["list", "☰ List"]].map(([k, l]) => <button key={k} className={shape === k ? "on" : ""} onClick={() => setShape(k)}>{l}</button>)}</div>
        <label className="small-muted">Sort <select className="inp inp-filter" value={sort} onChange={(e) => setSort(e.target.value)}><option value="default">Standard</option><option value="newest">Newest first</option><option value="oldest">Oldest first</option><option value="due">Due date (soonest)</option><option value="name">Name A to Z</option></select></label>
        <button className="btn-ghost sm" onClick={exportProjects} title="Download the projects shown, for Excel">⬇ Export Excel</button>
        <button className="btn-ghost sm" onClick={() => printProjects("download")} title="Download the projects shown as a PDF">⬇ PDF</button>
        <button className="btn-ghost sm" onClick={() => printProjects("print")} title="Print the projects shown">🖨 Print</button>
        {canNpdEdit && <button className="btn-ghost sm" onClick={() => setImporting(true)}>⬆ Import Excel</button>}
      </div>
      {npdProjects.loading ? <div className="loading">Loading…</div> : shape === "list" || filter === "closed" ? (
        rows.length === 0 ? <Empty>{filter === "closed" ? "No closed projects." : "No projects match."}</Empty> : (
          <div className="nx-panel"><table className="tbl nx-tbl"><thead><tr><th>Code</th><th>Product</th><th>Client</th><th>Type</th><th>Stage</th><th>Priority</th><th>Status</th><th>Target</th><th>Last activity</th></tr></thead>
            <tbody>{(sort === "default" ? rows.slice().sort((a, b) => String(b.code || "").localeCompare(String(a.code || ""))) : sorted).map((p) => { const idle = idleDays(p, touched[p.id] || [], today); const stuck = isStuck(p, touched[p.id] || [], today); return (
              <tr key={p.id} className="clickable" onClick={() => open(p.id)}><td className="mono">{p.code}</td><td><b>{p.product_name || p.brand_name}</b>{p.confidential && " 🔒"}</td><td>{p.client_name || "—"}</td><td>{TYPE_LABEL[p.project_type] || "—"}</td><td>{stageChip(p)}</td>
                <td><span className={`nx-prio ${p.priority}`}>{p.priority}</span></td><td>{String(p.status || "").replace(/_/g, " ")}</td><td>{p.target_launch_date ? fmtDate(p.target_launch_date) : "—"}</td><td className={stuck ? "npd-red" : ""}>{idle == null ? "—" : idle === 0 ? "today" : `${idle} days ago`}</td></tr>); })}</tbody></table></div>)
      ) : (
        <div className="npd-scroll"><div className="nx-board">{STAGES8.map((st, i) => {
          const list = sort === "default" ? rows.filter((p) => stageKey(p) === st.k).sort((a, b) => (isStuck(b, touched[b.id] || [], today) ? 1 : 0) - (isStuck(a, touched[a.id] || [], today) ? 1 : 0) || (a.target_launch_date || "9999").localeCompare(b.target_launch_date || "9999")) : sorted.filter((p) => stageKey(p) === st.k);
          return <div key={st.k} className="nx-col" style={{ "--c": st.color, "--s": st.soft }}><h4><span><em className="nx-no">{i + 1}</em>{st.label}</span><i>{list.length}</i></h4><div className="npd-hint">{st.hint}</div>{list.length === 0 ? <div className="small-muted" style={{ padding: 6 }}>Nothing here</div> : list.map(card)}</div>;
        })}</div></div>)}
    </>
  );

  let body;
  if (opened) body = <Project project={opened} onBack={() => setOpenId(null)} touched={touched[opened.id] || []} />;
  else if (view === "dashboard") body = <Dashboard live={live} touched={touched} today={today} stuckList={stuckList} counts={counts} open={open} go={go} stageChip={stageChip} loading={npdProjects.loading} />;
  else if (view === "projects") body = projectsView;
  else if (view === "ingredients") body = <Ingredients />;
  else if (view === "templates") body = <Templates rows={npdReference.rows} />;
  else body = <Reports live={live} formulas={npdFormulas.rows} items={npdItems.rows} counts={counts} stuckList={stuckList} touched={touched} today={today} open={open} />;
  const title = opened ? "Project" : NAV.find((n) => n[0] === view)?.[2];

  return (
    <div className="nx">
      <aside className="nx-side">
        <div className="nx-brand"><span className="nx-logo">🧪</span><div><b>Velite NPD</b><small>Healthcare</small></div></div>
        {NAV.map((n) => n.length === 2 ? <div key={n[0]} className="nx-sec">{n[1]}</div> : <button key={n[0]} className={`nx-link${!opened && view === n[0] ? " on" : opened && n[0] === "projects" ? " on" : ""}`} onClick={() => go(n[0])}><span>{n[1]}</span>{n[2]}{n[0] === "projects" && <em>{live.length}</em>}</button>)}
        <div className="nx-side-foot">{canNpdEdit ? "You can edit" : "View only"}</div>
      </aside>
      <div className="nx-main">
        {!opened && <div className="nx-top"><div><h2>{title}</h2><p>{{ dashboard: "Overview of your NPD projects", projects: "Every project, by stage", ingredients: "Ingredient list with supplier and price", templates: "Standard formula and trial-test templates (as in the old app)", reports: "Counts and things that need a look" }[view]}</p></div>
          {canNpdEdit && (view === "dashboard" || view === "projects") && <button className="nx-new" onClick={() => setAdding(true)}>＋ New project</button>}</div>}
        {body}
      </div>
      {importing && <ImportProjects existing={npdProjects.rows} onClose={() => setImporting(false)} onDone={() => { setImporting(false); npdProjects.reload(); }} />}
      {adding && <NewProject onClose={() => setAdding(false)} onCreated={(id) => { setAdding(false); setView("projects"); setOpenId(id); }} />}
    </div>
  );
}

function Dashboard({ live, touched, today, stuckList, counts, open, go, stageChip, loading }) {
  if (loading) return <div className="loading">Loading…</div>;
  const n = (ks) => live.filter((p) => ks.includes(stageKey(p))).length;
  const third = live.filter((p) => p.project_type === "third_party").length;
  const max = Math.max(1, ...STAGES8.map((s) => n([s.k])));
  const recent = live.slice().sort((a, b) => String(b.updated_at || "").localeCompare(String(a.updated_at || ""))).slice(0, 8);
  const cards = [["Active projects", live.length, "📁", "#0d9488", "#ccfbf1"], ["In formula work", n(["formulation", "formula_development"]), "🧪", "#7c3aed", "#ede9fe"], ["Third-party (confidential)", third, "🔒", "#2563eb", "#dbeafe"], ["Idle over 30 days", stuckList.length, "⏳", "#dc2626", "#fee2e2"]];
  return (
    <>
      <div className="nx-stats">{cards.map(([l, v, ic, c, bg]) => <div key={l} className="nx-stat" style={{ "--c": c }}><div><small>{l}</small><b style={l.startsWith("Idle") && v ? { color: c } : null}>{v}</b></div><span style={{ background: bg }}>{ic}</span></div>)}</div>
      <div className="nx-two">
        <div className="nx-panel"><h3>Projects by stage</h3>
          {STAGES8.map((s) => { const c = n([s.k]); return <div key={s.k} className="nx-bar-row"><span>{s.label}</span><div><i style={{ width: `${(c / max) * 100}%`, background: s.color }} /></div><b>{c}</b></div>; })}
        </div>
        <div className="nx-panel"><h3>Needs attention <small>idle over 30 days</small></h3>
          {stuckList.length === 0 ? <div className="small-muted">Nothing is stuck.</div> : stuckList.slice(0, 8).map((p) => <button key={p.id} className="nx-li" onClick={() => open(p.id)}><span><b>{p.product_name || p.brand_name}</b><small>{p.client_name || "Internal"}</small></span><span>{stageChip(p)}<em className="npd-red">{idleDays(p, touched[p.id] || [], today)} days</em></span></button>)}
          {stuckList.length > 8 && <button className="btn-ghost sm" onClick={() => go("projects")}>See all {stuckList.length}</button>}
        </div>
      </div>
      <div className="nx-panel"><h3>Recently updated</h3>
        {recent.map((p) => <button key={p.id} className="nx-li" onClick={() => open(p.id)}><span><b>{p.product_name || p.brand_name}</b><small>{p.code} · {p.client_name || "Internal"}</small></span><span>{stageChip(p)}<em>{counts.f[p.id] ? `v${counts.f[p.id]}` : "no formula"}</em></span></button>)}
      </div>
    </>
  );
}

function Templates({ rows }) {
  const t = rows.filter((r) => r.kind === "template").map((r) => r.data), pr = rows.filter((r) => r.kind === "template_param").map((r) => r.data);
  if (!t.length) return <Empty>No templates.</Empty>;
  const REQ = { mandatory: "#dc2626", conditional: "#d97706", optional: "#64748b" };
  return (
    <div className="nx-grid">{t.map((x) => { const ps = pr.filter((p) => p.template_id === x.id).sort((a, b) => (a.sequence_no || 0) - (b.sequence_no || 0)); return (
      <div key={x.id} className="nx-panel"><h3>{x.template_name} <small>{catLabel(x.product_category)}</small></h3>{x.description && <p className="small-muted">{x.description}</p>}
        <div className="nx-sub-h">Ingredient groups the formula needs</div><div className="npd-meta">{(x.required_categories || []).map((c) => <span key={c.tag_id || c.tag_name} className="npd-pill" style={{ background: "#fff", border: `1px solid ${REQ[c.requirement_type] || "#64748b"}`, color: REQ[c.requirement_type] || "#64748b" }}>{c.tag_name} · {c.requirement_type}</span>)}</div>
        <div className="nx-sub-h">Trial checks ({ps.length})</div><div className="npd-meta">{ps.map((p) => <span key={p.id} className="npd-pill">{p.parameter_name}{p.is_mandatory ? " *" : ""}</span>)}</div></div>); })}</div>
  );
}

function Reports({ live, formulas, items, counts, stuckList, touched, today, open }) {
  const byProj = useMemo(() => { const m = {}; formulas.forEach((f) => { (m[f.project_id] ||= []).push(f); }); return m; }, [formulas]);
  const off = useMemo(() => live.map((p) => { const f = latestFormula(byProj[p.id] || []); if (!f) return null; const t = formulaTotal(items.filter((i) => i.formula_id === f.id)); return totalState(t) === "ok" ? null : { p, f, t }; }).filter(Boolean), [live, byProj, items]);
  const noF = live.filter((p) => !counts.f[p.id] && !["idea_intake", "feasibility"].includes(stageKey(p)));
  return (
    <>
      <div className="nx-panel"><h3>By stage</h3><table className="tbl nx-tbl"><thead><tr><th>Stage</th><th>Projects</th><th>Third-party</th><th>Internal</th><th>With a formula</th><th>With trials</th></tr></thead>
        <tbody>{STAGES8.map((s) => { const l = live.filter((p) => stageKey(p) === s.k); return <tr key={s.k}><td><span className="nx-dot" style={{ background: s.color }} />{s.label}</td><td><b>{l.length}</b></td><td>{l.filter((p) => p.project_type === "third_party").length}</td><td>{l.filter((p) => p.project_type !== "third_party").length}</td><td>{l.filter((p) => counts.f[p.id]).length}</td><td>{l.filter((p) => counts.t[p.id]).length}</td></tr>; })}</tbody></table></div>
      <div className="nx-two">
        <div className="nx-panel"><h3>Latest formula does not total 100% <small>{off.length}</small></h3>{off.length === 0 ? <div className="small-muted">All good.</div> : off.slice(0, 15).map(({ p, f, t }) => <button key={p.id} className="nx-li" onClick={() => open(p.id)}><span><b>{p.product_name || p.brand_name}</b><small>version {f.version_number}</small></span><em className="npd-red">{t.toFixed(2)}%</em></button>)}</div>
        <div className="nx-panel"><h3>Past formulation, no formula yet <small>{noF.length}</small></h3>{noF.length === 0 ? <div className="small-muted">None.</div> : noF.slice(0, 15).map((p) => <button key={p.id} className="nx-li" onClick={() => open(p.id)}><span><b>{p.product_name || p.brand_name}</b><small>{p.client_name || "Internal"}</small></span><em>{STAGE8_BY_KEY[stageKey(p)].label}</em></button>)}</div>
      </div>
      <div className="nx-panel"><h3>Idle over 30 days <small>{stuckList.length}</small></h3>{stuckList.slice(0, 30).map((p) => <button key={p.id} className="nx-li" onClick={() => open(p.id)}><span><b>{p.product_name || p.brand_name}</b><small>{p.client_name || "Internal"}</small></span><em className="npd-red">{idleDays(p, touched[p.id] || [], today)} days</em></button>)}</div>
    </>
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
    const r = await supabase.from("npd_projects").insert({ code, product_name: f.product_name.trim(), client_name: txt(f.client_name), project_type: f.project_type, product_category: txt(f.product_category), brand_name: txt(f.brand_name), target_launch_date: f.target_launch_date || null, priority: f.priority, remarks: txt(f.remarks), ...stagePatch("idea_intake"), status: "active", confidential: f.project_type === "third_party" }).select("id").single();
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

const TYPE_IN = { internal: "internal", thirdparty: "third_party", third: "third_party", tp: "third_party", newproduct: "new_product", new: "new_product" };
const IMPORT_COLS = { product_name: ["product", "productname", "name"], client_name: ["client", "clientname", "party"], project_type: ["type", "projecttype"], brand_name: ["brand", "brandname"], product_category: ["category"], target_launch_date: ["targetlaunchdate", "targetdate", "duedate", "due", "target"], priority: ["priority"], remarks: ["notes", "remarks", "note"] };
function ImportProjects({ existing, onClose, onDone }) {
  const [plan, setPlan] = useState(null); const [busy, setBusy] = useState(false);
  const template = () => downloadCsv("npd-projects-import-template.csv", [["Product", "Client", "Type", "Brand", "Category", "Target launch date", "Priority", "Notes"], ["Niacinamide serum 10%", "", "Internal", "Velite", "", "2027-03-31", "Medium", "Example row: delete it"], ["Face wash", "Sample Client", "Third-party", "SC Care", "", "31-03-2027", "High", ""]]);
  const pick = async (e) => {
    const f = e.target.files?.[0]; if (!f) return;
    const { items, missing } = tableFrom(parseCsv(await readFile(f)), IMPORT_COLS);
    if (missing.includes("product_name")) { setPlan({ error: "The file needs a column named Product." }); return; }
    const cats = Object.fromEntries(CATS.flatMap(([k, l]) => [[k.toLowerCase(), k], [l.toLowerCase(), k]]));
    const have = new Set(existing.filter((p) => !p.deleted_at).map((p) => `${String(p.product_name || "").toLowerCase().trim()}|${String(p.client_name || "").toLowerCase().trim()}`));
    const seen = new Set();
    const rows = items.map((r) => {
      const type = TYPE_IN[r.project_type.toLowerCase().replace(/[^a-z]/g, "")] || (r.project_type ? null : (r.client_name ? "third_party" : "internal"));
      const date = isoDate(r.target_launch_date); const pr = r.priority.toLowerCase();
      const key = `${r.product_name.toLowerCase()}|${r.client_name.toLowerCase()}`;
      const bad = !r.product_name ? "No product name" : !type ? `Type "${r.project_type}" not understood (Internal, Third-party, New product)` : type === "third_party" && !r.client_name ? "Third-party needs a client" : r.target_launch_date && !date ? `Date "${r.target_launch_date}" not understood` : r.priority && !["high", "medium", "low"].includes(pr) ? `Priority "${r.priority}" not understood` : null;
      const dup = !bad && (have.has(key) || seen.has(key)); seen.add(key);
      return { ...r, type, date, pr: pr || "medium", cat: cats[r.product_category.toLowerCase()] || null, bad, dup };
    });
    setPlan({ rows, name: f.name });
  };
  const go = async () => {
    const ok = plan.rows.filter((r) => !r.bad && !r.dup); if (!ok.length) return;
    setBusy(true);
    const year = new Date().getFullYear(); const n = existing.filter((p) => String(p.code || "").includes(`-${year}-`)).map((p) => Number(String(p.code).split("-").pop()) || 0); let next = n.length ? Math.max(...n) : 0;
    const recs = ok.map((r) => ({ code: `VH-NPD-${year}-${String(++next).padStart(3, "0")}`, product_name: r.product_name, client_name: txt(r.client_name), project_type: r.type, product_category: r.cat, brand_name: txt(r.brand_name), target_launch_date: r.date, priority: r.pr, remarks: txt(r.remarks), ...stagePatch("idea_intake"), status: "active", confidential: r.type === "third_party" }));
    const e = (await supabase.from("npd_projects").insert(recs)).error; setBusy(false);
    if (e) { toast(e.message, "err"); return; }
    toast(`${recs.length} project${recs.length > 1 ? "s" : ""} created`); onDone();
  };
  const good = plan?.rows?.filter((r) => !r.bad && !r.dup).length || 0;
  return (
    <Modal wide title="Import projects from Excel" onClose={onClose} actions={<><button className="btn-ghost" onClick={onClose}>Cancel</button>{plan?.rows && <button className="btn-primary" onClick={go} disabled={busy || !good}>{busy ? "Creating…" : `Create ${good} project${good === 1 ? "" : "s"}`}</button>}</>}>
      <p className="small-muted">Save your Excel sheet as <b>CSV</b> and choose it here. Columns: Product (needed), Client, Type, Brand, Category, Target launch date, Priority, Notes. New projects start at Idea Intake and get the next project code. <button className="btn-ghost sm" onClick={template}>⬇ Download a sample file</button></p>
      <input type="file" accept=".csv,text/csv" onChange={pick} />
      {plan?.error && <div className="rg-note amber" style={{ marginTop: 8 }}>{plan.error}</div>}
      {plan?.rows && <>
        <p className="small-muted" style={{ marginTop: 8 }}>{plan.rows.length} rows read: <b>{good}</b> will be created{plan.rows.filter((r) => r.dup).length ? `, ${plan.rows.filter((r) => r.dup).length} skipped (same product and client already exist)` : ""}{plan.rows.filter((r) => r.bad).length ? `, ${plan.rows.filter((r) => r.bad).length} need fixing` : ""}.</p>
        <div className="table-wrap" style={{ maxHeight: 300, overflow: "auto" }}><table className="tbl"><thead><tr><th>Row</th><th>Product</th><th>Client</th><th>Type</th><th>Due</th><th></th></tr></thead><tbody>{plan.rows.slice(0, 200).map((r) => <tr key={r._row}><td>{r._row}</td><td>{r.product_name}</td><td>{r.client_name}</td><td>{TYPE_LABEL[r.type] || r.project_type}</td><td>{r.date || ""}</td><td>{r.bad ? <span className="npd-red">{r.bad}</span> : r.dup ? <span className="small-muted">already exists</span> : "✓"}</td></tr>)}</tbody></table></div></>}
    </Modal>
  );
}
