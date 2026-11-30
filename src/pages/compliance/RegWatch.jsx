import { useEffect, useMemo, useState } from "react";
import { supabase } from "../../supabase";
import { useData, run, toast } from "../../lib/data";
import { fmtDate, todayISO } from "../../lib/dates";
import { Empty, Field, Modal, SearchBox } from "../../components/ui";
import { Pill } from "../ipr/shared";
import { FirmBadge } from "./common";

// Regulatory watch: notices read from official sites (CDSCO today), sorted by fixed keyword rules, then reviewed by a person.
// Nothing here is legal advice: a notice is only treated as relevant, mandatory or actionable after someone reviews it.

const KIND = { draft: "Draft", gazette: "Gazette", circular: "Circular", notice: "Notice", other: "Notice" };
const KIND_TONE = { draft: "amber", gazette: "blue", circular: "cyan", notice: "", other: "" };
const REL_TONE = { high: "red", medium: "amber", low: "", none: "" };
const LEGAL = ["Draft notification", "Final notification", "Proposed amendment", "Effective regulation", "Mandatory requirement", "Voluntary standard", "Published standard", "Circular / advisory", "Superseded requirement", "Not yet known"];
const LEGAL_FROM_KIND = { draft: "Draft notification", gazette: "Final notification", circular: "Circular / advisory" };
const FIRMS = ["VP", "VH", "VI", "VS"];
const STATUS_CHIPS = [["new", "To review"], ["relevant", "Relevant"], ["actioned", "Task created"], ["not_relevant", "Not relevant"], ["hidden", "Low relevance"], ["all", "All"]];

export default function RegWatch() {
  const d = useData();
  const [rows, setRows] = useState([]); const [sources, setSources] = useState([]); const [loading, setLoading] = useState(true);
  const [f, setF] = useState({ status: "new", firm: "all", rel: "all", q: "" }); const [edit, setEdit] = useState(null);
  const [scanning, setScanning] = useState(false); const [showSrc, setShowSrc] = useState(false);
  const load = async () => {
    const [u, s] = await Promise.all([
      supabase.from("hub_reg_updates").select("*").order("published_on", { ascending: false }).limit(1500),
      supabase.from("hub_reg_sources").select("*").order("sort"),
    ]);
    if (u.error) toast(u.error.message, "err"); else setRows(u.data || []);
    if (!s.error) setSources(s.data || []);
    setLoading(false);
  };
  useEffect(() => { load(); }, []);
  const set = (k, v) => setF({ ...f, [k]: v });
  const counts = useMemo(() => { const c = { all: rows.length }; rows.forEach((r) => { c[r.status] = (c[r.status] || 0) + 1; }); return c; }, [rows]);
  const list = rows.filter((r) => (f.status === "all" || r.status === f.status) && (f.firm === "all" || (r.firms || []).includes(f.firm) || (r.applies_firms || []).includes(f.firm))
    && (f.rel === "all" || r.relevance === f.rel) && (!f.q.trim() || `${r.title} ${r.doc_no || ""} ${(r.tags || []).join(" ")}`.toLowerCase().includes(f.q.trim().toLowerCase())));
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
        <select className="inp inp-filter" value={f.rel} onChange={(e) => set("rel", e.target.value)}><option value="all">Any relevance</option><option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option><option value="none">None</option></select>
        <SearchBox value={f.q} onChange={(v) => set("q", v)} placeholder="Search e.g. Schedule M, sunscreen, G.S.R. 985…" />
      </div>
      {loading ? <div className="loading">Loading…</div> : list.length === 0 ? <Empty>{rows.length ? "Nothing in this list." : "No notices yet. Press “Scan now” to read the official sites."}</Empty> : list.slice(0, 200).map((r) => (
        <div key={r.id} className="cmp-row" onClick={() => setEdit(r)} style={{ alignItems: "flex-start" }}>
          <span className="small-muted" style={{ minWidth: 86 }}>{fmtDate(r.published_on)}</span>
          <span className="cmp-title" style={{ flex: "1 1 320px" }}><b>{r.title}</b>
            <div style={{ marginTop: 3 }}>{(r.tags || []).map((t) => <Pill key={t} tone="cyan">{t}</Pill>)}</div></span>
          <span style={{ display: "inline-flex", gap: 4, flexWrap: "wrap" }}>{(r.firms || []).map((x) => <FirmBadge key={x} id={x} />)}</span>
          <Pill tone={KIND_TONE[r.doc_kind]}>{KIND[r.doc_kind] || "Notice"}</Pill>
          <Pill tone={REL_TONE[r.relevance]}>{r.relevance} relevance</Pill>
          {r.status !== "new" && <Pill tone={r.status === "actioned" ? "green" : ""}>{STATUS_CHIPS.find((c) => c[0] === r.status)?.[1] || r.status}</Pill>}
        </div>))}
      {list.length > 200 && <div className="small-muted" style={{ marginTop: 6 }}>Showing the newest 200 of {list.length}. Use the filters to narrow.</div>}
      {edit && <ReviewModal row={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load(); d.cmpItems.reload(); }} />}
    </div>
  );
}

function ReviewModal({ row, onClose, onSaved }) {
  const d = useData();
  const people = d.profiles.rows.filter((p) => p.status === "approved");
  const [v, setV] = useState({
    legal_status: row.legal_status || LEGAL_FROM_KIND[row.doc_kind] || "Not yet known", applies_firms: row.applies_firms?.length ? row.applies_firms : row.firms || [],
    effective_on: row.effective_on || "", summary: row.summary || "", change_text: row.change_text || "", action_text: row.action_text || "",
    owner_id: row.owner_id || "", deadline: row.deadline || "", priority: row.priority || "Normal",
  });
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setV({ ...v, [k]: e.target.value });
  const toggle = (id) => setV({ ...v, applies_firms: v.applies_firms.includes(id) ? v.applies_firms.filter((x) => x !== id) : [...v.applies_firms, id] });
  const base = () => ({ legal_status: v.legal_status, applies_firms: v.applies_firms, effective_on: v.effective_on || null, summary: v.summary.trim() || null, change_text: v.change_text.trim() || null, action_text: v.action_text.trim() || null,
    owner_id: v.owner_id || null, deadline: v.deadline || null, priority: v.priority, reviewed_by: d.me.id, reviewed_by_name: d.me.full_name, reviewed_at: new Date().toISOString(), updated_at: new Date().toISOString() });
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
          <div><b>Published</b>{fmtDate(row.published_on)}</div><div><b>Source</b>{row.source_id.replace("cdsco_", "CDSCO ").replace("_", " ")}</div>
          {row.doc_no && <div><b>Number</b>{row.doc_no}</div>}
          <div><b>Official document</b>{row.url ? <a href={row.url} target="_blank" rel="noreferrer">open the original ↗</a> : "no link"}</div>
          <div><b>Sorted as</b>{row.relevance} relevance by keywords: {(row.tags || []).join(", ") || "none matched"}</div>
        </div>
        <div className="small-muted">Read the original before deciding. The type below is only a guess from the title.</div></div>
      {done && <div className="rg-note green" style={{ marginBottom: 8 }}>Compliance items were already created from this notice. You can still edit the review notes.</div>}
      <div className="cmp-form">
        <Field label="What kind of document is it?"><select className="inp" value={v.legal_status} onChange={set("legal_status")}>{LEGAL.map((x) => <option key={x}>{x}</option>)}</select>
          <div className="form-hint">A new standard or a draft is not mandatory until it is notified. Choose “Mandatory requirement” only once you have confirmed it.</div></Field>
        <Field label="Effective from (if known)"><input className="inp" type="date" value={v.effective_on} onChange={set("effective_on")} /></Field>
      </div>
      <Field label="Applies to">
        <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>{FIRMS.map((id) => (
          <label key={id} style={{ display: "flex", gap: 6, alignItems: "center" }}><input type="checkbox" checked={v.applies_firms.includes(id)} onChange={() => toggle(id)} /> <FirmBadge id={id} /> {d.cmpFirms.rows.find((x) => x.id === id)?.name || id}</label>))}</div></Field>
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
