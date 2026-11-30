import { useEffect, useMemo, useState } from "react";
import { supabase } from "../../supabase";
import { useData, run, toast } from "../../lib/data";
import { fmtDate, todayISO } from "../../lib/dates";
import { Empty, Field, Modal, SearchBox } from "../../components/ui";
import { Pill } from "../ipr/shared";
import { FirmBadge } from "./common";
import { DEPARTMENTS, DEPT_NAME, departmentsOf, sectionsByDepartment, departmentCounts } from "../../lib/regDepartments";

// Regulatory watch: notices read from official sites (CDSCO today), sorted by fixed keyword rules, then reviewed by a person.
// Nothing here is legal advice: a notice is only treated as relevant, mandatory or actionable after someone reviews it.

const KIND = { draft: "Draft", gazette: "Gazette", circular: "Circular", notice: "Notice", other: "Notice", notification: "Notification", trade: "Trade notice" };
const KIND_TONE = { draft: "amber", gazette: "blue", circular: "cyan", notice: "", other: "", notification: "blue", trade: "" };
const REL_TONE = { high: "red", medium: "amber", low: "", none: "" };
const LEGAL = ["Draft notification", "Final notification", "Proposed amendment", "Effective regulation", "Mandatory requirement", "Voluntary standard", "Published standard", "Circular / advisory", "Superseded requirement", "Not yet known"];
const LEGAL_FROM_KIND = { draft: "Draft notification", gazette: "Final notification", notification: "Final notification", circular: "Circular / advisory", trade: "Circular / advisory" };
const GROUPS = [["all", "All sources"], ["cdsco", "CDSCO (drugs and cosmetics)"], ["dgft", "DGFT (foreign trade)"], ["bis", "BIS (draft standards)"]];
const FIRMS = ["VP", "VH", "VI", "VS"];
const STATUS_CHIPS = [["new", "To review"], ["relevant", "Relevant"], ["actioned", "Task created"], ["not_relevant", "Not relevant"], ["hidden", "Low relevance"], ["all", "All"]];

export default function RegWatch() {
  const d = useData();
  const [rows, setRows] = useState([]); const [sources, setSources] = useState([]); const [loading, setLoading] = useState(true);
  const [f, setF] = useState({ status: "new", firm: "all", rel: "all", src: "all", dept: "all", q: "" }); const [sel, setSel] = useState(new Set()); const [folds, setFolds] = useState({}); const [showOld, setShowOld] = useState({}); const [aiOn, setAiOn] = useState(false); const [edit, setEdit] = useState(null);
  const [scanning, setScanning] = useState(false); const [showSrc, setShowSrc] = useState(false); const [digest, setDigest] = useState(false);
  const load = async () => {
    const [u, s] = await Promise.all([
      supabase.from("hub_reg_updates").select("*").order("published_on", { ascending: false }).limit(1500),
      supabase.from("hub_reg_sources").select("*").order("sort"),
    ]);
    if (u.error) toast(u.error.message, "err"); else setRows(u.data || []);
    if (!s.error) setSources(s.data || []);
    const st = await supabase.from("hub_reg_settings").select("ai_enabled").eq("id", 1).maybeSingle(); setAiOn(!!st.data?.ai_enabled);
    setLoading(false);
  };
  useEffect(() => { load(); }, []);
  const set = (k, v) => setF({ ...f, [k]: v });
  const counts = useMemo(() => { const c = { all: rows.length }; rows.forEach((r) => { c[r.status] = (c[r.status] || 0) + 1; }); return c; }, [rows]);
  const base = rows.filter((r) => (f.status === "all" || r.status === f.status) && (f.firm === "all" || (r.firms || []).includes(f.firm) || (r.applies_firms || []).includes(f.firm))
    && (f.rel === "all" || r.relevance === f.rel) && (f.src === "all" || r.source_id.startsWith(f.src)) && (!f.q.trim() || `${r.title} ${r.doc_no || ""} ${(r.tags || []).join(" ")}`.toLowerCase().includes(f.q.trim().toLowerCase())));
  const today = todayISO();
  const deptCount = useMemo(() => departmentCounts(base), [base]);
  const list = f.dept === "all" ? base : base.filter((r) => departmentsOf(r)[0] === f.dept);
  const sections = useMemo(() => sectionsByDepartment(list, today), [list, today]);
  const searching = !!f.q.trim();
  const isOpen = (sec, i) => folds[sec.id] ?? (searching || f.dept !== "all" || i === 0 || sec.high > 0 && sec.id !== "other");
  const tick = (id) => { const n = new Set(sel); n.has(id) ? n.delete(id) : n.add(id); setSel(n); };
  const mark = async (ids, status) => {
    if (!ids.length) return;
    const stamp = new Date().toISOString();
    const r = await run(supabase.from("hub_reg_updates").update(status === "new" ? { status, updated_at: stamp } : { status, reviewed_by: d.me.id, reviewed_by_name: d.me.full_name, reviewed_at: stamp, updated_at: stamp }).in("id", ids).in("status", ["new", "hidden", "relevant", "not_relevant"]),
      status === "not_relevant" ? `${ids.length} marked not relevant. They are hidden from "To review" (see the "Not relevant" tab).` : `${ids.length} put back in "To review"`);
    if (r.ok) { setSel(new Set()); load(); }
  };
  const scan = async () => {
    setScanning(true);
    const { data, error } = await supabase.functions.invoke("reg-watch", { method: "POST", body: {} });
    setScanning(false);
    if (error) { let m = error.message; try { m = (await error.context.json()).error || m; } catch { /* keep */ } toast(m, "err"); return; }
    const res = data?.results || []; toast(`Read ${res.filter((x) => x.ok).length} of ${res.length} sources · ${res.reduce((n, x) => n + (x.new || 0), 0)} new notices${res.some((x) => !x.ok) ? " · some failed, see sources" : ""}`);
    load();
  };
  const failed = sources.filter((s) => s.active && s.last_status === "failed");
  return (
    <div className="ipanel">
      <div className="ipanel-head"><div><h3>📰 Regulatory watch</h3>
        <p>Notices read from official sites and sorted by what Velite makes (drugs, cosmetics, drug sales and export). Sorting is by keywords only. A person must review each notice before it counts as relevant or mandatory. This is a monitoring aid, not legal advice.</p></div>
        <div style={{ display: "flex", gap: 6 }}><button className="btn-ghost" onClick={() => setShowSrc(!showSrc)}>{showSrc ? "Hide sources" : `Sources (${sources.filter((s) => s.active).length} active)`}</button>
          {d.isOwner && <button className="btn-ghost" onClick={() => setDigest(true)}>✉ Email digest</button>}
          {d.isOwner && <button className="cmp-btn-add" disabled={scanning} onClick={scan}>{scanning ? "Reading…" : "↻ Scan now"}</button>}</div></div>
      {failed.length > 0 && <div className="rg-note amber" style={{ marginBottom: 8 }}>⚠ {failed.map((s) => `${s.name}: ${s.last_error || "failed"}`).join(" · ")}</div>}
      {showSrc && (
        <div className="table-wrap" style={{ marginBottom: 10 }}><table className="tbl qc-tbl"><thead><tr><th>Source</th><th>Status</th><th>Last read OK</th><th>Notices on page</th><th>Note</th></tr></thead>
          <tbody>{sources.map((s) => (
            <tr key={s.id}><td><a href={s.url} target="_blank" rel="noreferrer"><b>{s.name}</b></a></td>
              <td>{!s.readable ? <b style={{ color: "#b45309" }}>Check manually</b> : !s.active ? "Off" : s.last_status === "ok" ? <b style={{ color: "#15803d" }}>Working</b> : s.last_status === "failed" ? <b style={{ color: "#b91c1c" }}>Failed</b> : "Not run yet"}</td>
              <td>{s.last_ok_at ? new Date(s.last_ok_at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "—"}</td><td>{s.last_count ?? "—"}</td><td><small>{s.note}</small></td></tr>))}</tbody></table>
          <div className="small-muted" style={{ marginTop: 6 }}>Read automatically every day at 6:30 AM (India time). Sources marked "Check manually" cannot be read by the Hub yet, so nothing from them appears here. Look at them yourself.</div></div>)}
      <div className="tk-views qc-tabs" style={{ marginBottom: 8 }}>{STATUS_CHIPS.map(([k, l]) => <button key={k} className={f.status === k ? "on" : ""} onClick={() => set("status", k)}>{l} ({counts[k] || 0})</button>)}</div>
      <div className="filter-bar" style={{ margin: "0 0 10px" }}>
        <select className="inp inp-filter" value={f.firm} onChange={(e) => set("firm", e.target.value)}><option value="all">All firms</option>{d.cmpFirms.rows.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
        <select className="inp inp-filter" value={f.src} onChange={(e) => set("src", e.target.value)}>{GROUPS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        <select className="inp inp-filter" value={f.rel} onChange={(e) => set("rel", e.target.value)}><option value="all">Any relevance</option><option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option><option value="none">None</option></select>
        <SearchBox value={f.q} onChange={(v) => set("q", v)} placeholder="Search e.g. Schedule M, sunscreen, G.S.R. 985…" />
      </div>
      <div className="tk-views qc-tabs" style={{ marginBottom: 8 }}>
        <button className={f.dept === "all" ? "on" : ""} onClick={() => set("dept", "all")}>All departments ({base.length})</button>
        {DEPARTMENTS.filter((x) => deptCount[x.id]).map((x) => <button key={x.id} className={f.dept === x.id ? "on" : ""} onClick={() => set("dept", x.id)}>{x.name} ({deptCount[x.id]})</button>)}
      </div>
      {sel.size > 0 && <div className="cmp-catch small" style={{ position: "sticky", top: 0, zIndex: 5 }}>
        <span><b>{sel.size}</b> ticked</span>
        <span style={{ display: "flex", gap: 6 }}><button className="btn-ghost" onClick={() => setSel(new Set())}>Clear</button>
          <button className="cmp-btn-add" onClick={() => mark([...sel], "not_relevant")}>✕ Mark {sel.size} as not relevant</button></span></div>}
      {loading ? <div className="loading">Loading…</div> : list.length === 0 ? <Empty>{rows.length ? "Nothing in this list." : "No notices yet. Press “Scan now” to read the official sites."}</Empty> : sections.map((sec, i) => (
        <div key={sec.id} className="cmp-month">
          <div className="cmp-month-h cmp-fold" onClick={() => setFolds({ ...folds, [sec.id]: !isOpen(sec, i) })}>
            <span className="cmp-fold-t">{isOpen(sec, i) ? "▾" : "▸"} {sec.name}</span>
            <span>{f.status === "new" && isOpen(sec, i) && <button className="btn-ghost sm" onClick={(e) => { e.stopPropagation(); const ids = [...sec.recent, ...sec.older].map((r) => r.id); const all = ids.every((x) => sel.has(x)); const n = new Set(sel); ids.forEach((x) => (all ? n.delete(x) : n.add(x))); setSel(n); }}>Tick all</button>}{sec.high > 0 && <em className="cmp-late">{sec.high} high</em>}{sec.nextDeadline && <em className="cmp-late" style={{ background: "#fef3c7", color: "#92400e" }}>comments by {fmtDate(sec.nextDeadline)}</em>}{sec.count}</span></div>
          {isOpen(sec, i) && <>
            {sec.recent.map((r) => <RegRow key={r.id} r={r} onOpen={setEdit} ticked={sel.has(r.id)} onTick={tick} onMark={mark} />)}
            {sec.older.length > 0 && (showOld[sec.id] || sec.recent.length === 0
              ? sec.older.slice(0, 100).map((r) => <RegRow key={r.id} r={r} onOpen={setEdit} ticked={sel.has(r.id)} onTick={tick} onMark={mark} />)
              : <div className="small-muted" style={{ padding: "6px 10px" }}><button className="btn-ghost sm" onClick={() => setShowOld({ ...showOld, [sec.id]: true })}>Show {sec.older.length} older notice{sec.older.length === 1 ? "" : "s"}</button></div>)}
            {sec.older.length > 100 && (showOld[sec.id] || sec.recent.length === 0) && <div className="small-muted" style={{ padding: "6px 10px" }}>Showing the newest 100 older notices. Use the filters to narrow.</div>}
          </>}
        </div>))}
      {digest && <DigestModal onClose={() => setDigest(false)} />}
      {edit && <ReviewModal row={edit} aiOn={aiOn} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load(); d.cmpItems.reload(); }} />}
    </div>
  );
}

const sameDepts = (chosen, row) => { const auto = departmentsOf({ ...row, departments: [] }); return chosen.length === auto.length && chosen.every((x, i) => x === auto[i]); };

function RegRow({ r, onOpen, ticked, onTick, onMark }) {
  const deps = departmentsOf(r).slice(1).filter((x) => x !== "other");
  return (
    <div className="cmp-row" onClick={() => onOpen(r)} style={{ alignItems: "flex-start" }}>
      {r.status === "new" && <input type="checkbox" checked={!!ticked} onClick={(e) => e.stopPropagation()} onChange={() => onTick(r.id)} title="Tick to mark several as not relevant" style={{ marginTop: 4 }} />}
      <span className="small-muted" style={{ minWidth: 86 }}>{fmtDate(r.published_on)}</span>
      <span className="cmp-title" style={{ flex: "1 1 320px" }}><b>{r.title}</b>
        <div style={{ marginTop: 3 }}>{(r.tags || []).map((t) => <Pill key={t} tone="cyan">{t}</Pill>)}{deps.map((x) => <Pill key={x} tone="blue" title="Also relevant to this department">also: {DEPT_NAME[x]}</Pill>)}</div></span>
      <span style={{ display: "inline-flex", gap: 4, flexWrap: "wrap" }}>{(r.firms || []).map((x) => <FirmBadge key={x} id={x} />)}</span>
      {r.comment_by && <Pill tone="amber" title="Last date to send comments to BIS">Comments by {fmtDate(r.comment_by)}</Pill>}
      <Pill tone={KIND_TONE[r.doc_kind]}>{KIND[r.doc_kind] || "Notice"}</Pill>
      <Pill tone={REL_TONE[r.relevance]}>{r.relevance} relevance</Pill>
      {r.status === "new" && <button className="btn-ghost sm" title="Hide this notice: not relevant to Velite" onClick={(e) => { e.stopPropagation(); onMark([r.id], "not_relevant"); }}>✕ Not relevant</button>}
      {r.status === "not_relevant" && <button className="btn-ghost sm" onClick={(e) => { e.stopPropagation(); onMark([r.id], "new"); }}>↩ Put back</button>}
      {r.status !== "new" && <Pill tone={r.status === "actioned" ? "green" : ""}>{STATUS_CHIPS.find((c) => c[0] === r.status)?.[1] || r.status}</Pill>}
    </div>
  );
}

function ReviewModal({ row, aiOn, onClose, onSaved }) {
  const d = useData();
  const people = d.profiles.rows.filter((p) => p.status === "approved");
  const [v, setV] = useState({
    legal_status: row.legal_status || LEGAL_FROM_KIND[row.doc_kind] || "Not yet known", applies_firms: row.applies_firms?.length ? row.applies_firms : row.firms || [],
    effective_on: row.effective_on || "", summary: row.summary || "", change_text: row.change_text || "", action_text: row.action_text || "",
    owner_id: row.owner_id || "", deadline: row.deadline || "", priority: row.priority || "Normal", departments: departmentsOf(row),
  });
  const [busy, setBusy] = useState(false);
  const [ai, setAi] = useState(row.ai_summary || null); const [aiBusy, setAiBusy] = useState(false); const [aiMsg, setAiMsg] = useState("");
  const draft = async (force) => {
    setAiBusy(true); setAiMsg("");
    const { data, error } = await supabase.functions.invoke("reg-summary", { method: "POST", body: { id: row.id, force: !!force } });
    setAiBusy(false);
    if (error) { let m = error.message; try { m = (await error.context.json()).error || m; } catch { /* keep */ } setAiMsg(m === "not_connected" ? "AI drafts are not connected yet. An owner must add the secret ANTHROPIC_API_KEY in Supabase (Edge Functions → Secrets)." : m); return; }
    setAi(data.summary);
  };
  const useAi = () => {
    if (!ai) return;
    const change = [ai.previous_requirement && `Before: ${ai.previous_requirement}`, ai.revised_requirement && `After: ${ai.revised_requirement}`].filter(Boolean).join("\n");
    setV({ ...v, summary: v.summary || ai.summary || "", change_text: v.change_text || change, action_text: v.action_text || ai.suggested_action || "",
      applies_firms: ai.applies_to?.length && !v.applies_firms.length ? ai.applies_to : v.applies_firms, effective_on: v.effective_on || ai.effective_date || "" });
    toast("Copied into the review fields. Read the original and correct anything wrong.");
  };
  const set = (k) => (e) => setV({ ...v, [k]: e.target.value });
  const toggleDept = (id) => setV({ ...v, departments: v.departments.includes(id) ? v.departments.filter((x) => x !== id) : [...v.departments.filter((x) => x !== "other"), id] });
  const toggle = (id) => setV({ ...v, applies_firms: v.applies_firms.includes(id) ? v.applies_firms.filter((x) => x !== id) : [...v.applies_firms, id] });
  const base = () => ({ legal_status: v.legal_status, applies_firms: v.applies_firms, effective_on: v.effective_on || null, summary: v.summary.trim() || null, change_text: v.change_text.trim() || null, action_text: v.action_text.trim() || null,
    owner_id: v.owner_id || null, deadline: v.deadline || null, priority: v.priority, departments: sameDepts(v.departments, row) ? [] : v.departments, reviewed_by: d.me.id, reviewed_by_name: d.me.full_name, reviewed_at: new Date().toISOString(), updated_at: new Date().toISOString() });
  const save = async (status) => {
    setBusy(true); const r = await run(supabase.from("hub_reg_updates").update({ ...base(), status }).eq("id", row.id), status === "not_relevant" ? "Marked not relevant" : "Saved"); setBusy(false); if (r.ok) onSaved();
  };
  const makeTask = async () => {
    if (!v.applies_firms.length) return toast("Tick the firms this applies to.", "err");
    if (!v.deadline) return toast("Enter the compliance deadline.", "err");
    if (!v.action_text.trim()) return toast("Write the action needed.", "err");
    setBusy(true);
    const label = `${row.doc_no ? `${row.doc_no} · ` : ""}${row.title.replace(/^\d{4}\.\d{2}\.\d{2}\s+|^\d{2}\.\d{2}\.\d{4}\s+/, "").slice(0, 110)}`;
    const items = v.applies_firms.map((firm) => ({ firm_id: firm, code: firm === "VH" ? "RW02" : "RW01", period_key: `R:${row.id}:${firm}`, period_label: label, due_date: v.deadline, manual: true,
      owner_id: v.owner_id || null, notes: `${v.action_text.trim()}\nOfficial notice: ${row.url || "(no link)"}` }));
    const ins = await run(supabase.from("hub_cmp_items").insert(items).select("id"), `${items.length} Compliance item${items.length === 1 ? "" : "s"} created`);
    if (!ins.ok) { setBusy(false); return; }
    const r = await run(supabase.from("hub_reg_updates").update({ ...base(), status: "actioned", cmp_item_ids: (ins.data || []).map((x) => x.id) }).eq("id", row.id));
    setBusy(false); if (r.ok) onSaved();
  };
  const done = row.status === "actioned";
  return (
    <Modal wide title="Review notice" onClose={onClose}
      actions={<><button className="btn-ghost" onClick={onClose}>Close</button>
        {!done && <button className="btn-ghost" disabled={busy} onClick={() => save("not_relevant")}>Not relevant to Velite</button>}
        <button className="btn-ghost" disabled={busy} onClick={() => save(done ? "actioned" : "relevant")}>Save</button>
        {!done && <button className="btn-primary" disabled={busy} onClick={makeTask}>Create Compliance items</button>}</>}>
      <div className="cmp-info"><p><b>{row.title}</b></p>
        <div className="cmp-facts">
          <div><b>Published</b>{fmtDate(row.published_on)}</div><div><b>Source</b>{row.source_id.replace("cdsco_", "CDSCO ").replace("dgft_", "DGFT ").replace("bis", "BIS draft standards").replace("_", " ")}</div>
          {row.doc_no && <div><b>Number</b>{row.doc_no}</div>}
          {row.comment_by && <div><b>Comments due</b>{fmtDate(row.comment_by)} (draft standard open for comments)</div>}
          <div><b>Official document</b>{row.url ? <a href={row.url} target="_blank" rel="noreferrer">open the original ↗</a> : "no link"}</div>
          <div><b>Sorted as</b>{row.relevance} relevance by keywords: {(row.tags || []).join(", ") || "none matched"}</div>
        </div>
        <div className="small-muted">Read the original before deciding. The type below is only a guess from the title.</div></div>
      {(aiOn || row.ai_summary) && <div className="cmp-ai">
        {!ai ? <button className="btn-ghost" disabled={aiBusy || !row.url} onClick={() => draft(false)} title="Reads the official PDF and writes a draft. A person must check it.">{aiBusy ? "Reading the document…" : "✨ Draft a summary with AI"}</button>
          : (<div className="rg-note grey" style={{ marginBottom: 8 }}>
            <b>AI draft, not verified</b> · confidence {ai.confidence}{ai.document_type ? ` · looks like: ${ai.document_type}` : ""}
            <div style={{ marginTop: 4 }}>{ai.summary}</div>
            {ai.revised_requirement && <div style={{ marginTop: 4 }}><b>What changes:</b> {ai.previous_requirement ? `${ai.previous_requirement} → ` : ""}{ai.revised_requirement}</div>}
            {ai.why_relevant && <div style={{ marginTop: 4 }}><b>Why it matters:</b> {ai.why_relevant}</div>}
            {ai.suggested_action && <div style={{ marginTop: 4 }}><b>Suggested action:</b> {ai.suggested_action}</div>}
            <div className="small-muted" style={{ marginTop: 4 }}>{[ai.applies_to?.length && `Applies to ${ai.applies_to.join(", ")}`, ai.effective_date && `Effective ${fmtDate(ai.effective_date)}`, ai.comment_deadline && `Comments by ${fmtDate(ai.comment_deadline)}`, ai.unclear && `Unclear: ${ai.unclear}`].filter(Boolean).join(" · ")}</div>
            <div style={{ marginTop: 6, display: "flex", gap: 6 }}><button className="btn-primary sm" onClick={useAi}>Use in the fields below</button><button className="btn-ghost sm" disabled={aiBusy} onClick={() => draft(true)}>{aiBusy ? "Reading…" : "Draft again"}</button></div>
          </div>)}
        {aiMsg && <div className="rg-note amber" style={{ marginBottom: 8 }}>{aiMsg}</div>}
      </div>}
      {done && <div className="rg-note green" style={{ marginBottom: 8 }}>Compliance items were already created from this notice. You can still edit the review notes.</div>}
      <div className="cmp-form">
        <Field label="What kind of document is it?"><select className="inp" value={v.legal_status} onChange={set("legal_status")}>{LEGAL.map((x) => <option key={x}>{x}</option>)}</select>
          <div className="form-hint">A new standard or a draft is not mandatory until it is notified. Choose “Mandatory requirement” only once you have confirmed it.</div></Field>
        <Field label="Effective from (if known)"><input className="inp" type="date" value={v.effective_on} onChange={set("effective_on")} /></Field>
      </div>
      <Field label="Applies to">
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>{FIRMS.map((id) => (
          <label key={id} style={{ display: "flex", gap: 6, alignItems: "center" }}><input type="checkbox" checked={v.applies_firms.includes(id)} onChange={() => toggle(id)} /> <FirmBadge id={id} /> {d.cmpFirms.rows.find((x) => x.id === id)?.name || id}</label>))}</div></Field>
      <Field label="Department">
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>{DEPARTMENTS.filter((x) => x.id !== "other").map((x) => (
          <label key={x.id} style={{ display: "flex", gap: 6, alignItems: "center" }}><input type="checkbox" checked={v.departments.includes(x.id)} onChange={() => toggleDept(x.id)} /> {x.name}</label>))}</div>
        <div className="form-hint">Worked out from the keywords. The first one ticked is where the notice is listed; change it if it belongs elsewhere.</div></Field>
      <Field label="Summary in simple words"><textarea className="inp" rows={2} value={v.summary} onChange={set("summary")} placeholder="What this notice says, in plain English" /></Field>
      <Field label="What changes (before → after)"><textarea className="inp" rows={2} value={v.change_text} onChange={set("change_text")} /></Field>
      <Field label="Action needed for Velite"><textarea className="inp" rows={2} value={v.action_text} onChange={set("action_text")} placeholder="e.g. Update labels of sunscreen range; QA to review the new limits" /></Field>
      <div className="cmp-form">
        <Field label="Responsible person"><select className="inp" value={v.owner_id} onChange={set("owner_id")}><option value="">— not set —</option>{people.map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}</select></Field>
        <Field label="Compliance deadline"><input className="inp" type="date" value={v.deadline} onChange={set("deadline")} min={todayISO()} /></Field>
        <Field label="Priority"><select className="inp" value={v.priority} onChange={set("priority")}>{["Urgent", "Important", "Normal"].map((x) => <option key={x}>{x}</option>)}</select></Field>
      </div>
    </Modal>
  );
}

function DigestModal({ onClose }) {
  const d = useData();
  const [st, setSt] = useState(null); const [mode, setMode] = useState("off"); const [emails, setEmails] = useState(""); const [min, setMin] = useState("medium"); const [busy, setBusy] = useState(false);
  useEffect(() => { supabase.from("hub_reg_settings").select("*").eq("id", 1).maybeSingle().then(({ data }) => { if (data) { setSt(data); setMode(data.digest_mode); setEmails((data.digest_emails || []).join("\n")); setMin(data.min_relevance); } }); }, []);
  const parse = () => [...new Set(emails.split(/[\s,;]+/).map((x) => x.trim().toLowerCase()).filter(Boolean))];
  const valid = (list) => list.length <= 10 && list.every((x) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x));
  const save = async () => {
    const list = parse();
    if (!valid(list)) { toast("Check the email addresses (up to 10, one per line).", "err"); return false; }
    if (mode !== "off" && !list.length) { toast("Add at least one email address, or choose Off.", "err"); return false; }
    setBusy(true);
    const r = await run(supabase.from("hub_reg_settings").update({ digest_mode: mode, digest_emails: list, min_relevance: min, updated_by_name: d.me.full_name, updated_at: new Date().toISOString() }).eq("id", 1), "Digest settings saved");
    setBusy(false); return r.ok;
  };
  const test = async () => {
    if (!(await save())) return;
    setBusy(true);
    const { data, error } = await supabase.functions.invoke("reg-watch", { method: "POST", body: { action: "digest", test: true } });
    setBusy(false);
    if (error) { let m = error.message; try { m = (await error.context.json()).error || m; } catch { /* keep */ } toast(m, "err"); return; }
    toast(data?.skipped ? `Nothing to send yet (${data.skipped}).` : `Test sent to ${data?.sent} address${data?.sent === 1 ? "" : "es"}.`);
  };
  return (
    <Modal title="✉ Email digest" onClose={onClose} actions={<><button className="btn-ghost" onClick={onClose}>Close</button><button className="btn-ghost" disabled={busy || mode === "off"} onClick={test}>Send a test now</button><button className="btn-primary" disabled={busy} onClick={async () => { if (await save()) onClose(); }}>Save</button></>}>
      <p className="small-muted" style={{ marginBottom: 8 }}>A short email at 9:00 AM (India time) listing new notices to review, Compliance items made from notices, and any source that could not be read. Nothing is sent when there is nothing to report.</p>
      <Field label="How often"><select className="inp" value={mode} onChange={(e) => setMode(e.target.value)}><option value="off">Off</option><option value="daily">Every day</option><option value="weekly">Every Monday</option></select></Field>
      <Field label="Send to (one address per line, up to 10)"><textarea className="inp" rows={3} value={emails} onChange={(e) => setEmails(e.target.value)} placeholder="name@velite.in" /></Field>
      <Field label="Include notices rated"><select className="inp" value={min} onChange={(e) => setMin(e.target.value)}><option value="medium">High and medium relevance</option><option value="high">High relevance only</option></select></Field>
      {st?.last_digest_at && <div className="small-muted">Last digest sent {new Date(st.last_digest_at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}.</div>}
    </Modal>
  );
}
