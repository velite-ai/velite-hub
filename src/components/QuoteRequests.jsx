import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "../supabase";
import { toast } from "../lib/data";
import { Modal, Empty, Field, SearchBox, useConfirm } from "./ui";
import { STATUS, isPrinted, lineCost, quoteBuild, packKey, rateOutliers, buildSnapshot, earlierPrices, termsFor, inr, money, dmy, companyFor } from "../lib/quoteRules";
import { CompanyField, QuoteCompanyBar } from "./QuoteCompany";
import { RepeatCard, RepeatKept } from "./QuoteRepeat";
import { ProductPick, useProductMaster } from "./ProductPick";
import { oneApproval } from "../lib/productPick";
import { ProformaBox } from "./QuoteProforma";
import { downloadQuotePdf, buildQuotePdf } from "../lib/quotePdf";

const MIN_MARKUP = 40; // warning only: the price is below BOM cost + 40%
const rpc = async (name, args) => { const { data, error } = await supabase.rpc(name, args); if (error) { toast(error.message, "err"); return { error }; } return { data }; };

// ---------- cancelled requests (kept, but out of the main list) ----------
export function CancelledRequests({ d }) {
  const [q, setQ] = useState(""); const [open, setOpen] = useState(null); const [busy, setBusy] = useState(false);
  const by = useMemo(() => { const m = {}; for (const l of d.lines.rows) (m[l.request_id] ||= []).push(l); return m; }, [d.lines.rows]);
  const who = (id) => { const e = d.events.rows.filter((x) => x.request_id === id && x.kind === "cancelled").sort((a, b) => String(b.at).localeCompare(String(a.at)))[0]; return e?.by_name || ""; };
  const rows = d.requests.rows.filter((r) => r.status === "cancelled" && (!q || `${r.quote_no || ""} ${r.customer_name} ${(by[r.id] || []).map((l) => l.product_name).join(" ")}`.toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => String(b.closed_at || b.updated_at).localeCompare(String(a.closed_at || a.updated_at)));
  const reopen = async (r) => { const why = window.prompt(`Why is ${r.quote_no || "this request"} being reopened?`); if (!why || !why.trim()) return; setBusy(true); const { error } = await supabase.rpc("zq_reopen_cancelled", { p_request: r.id, p_reason: why.trim() }); setBusy(false); if (error) toast(error.message, "err"); else { toast("Reopened"); d.reloadAll(); } };
  if (d.requests.loading) return <div className="loading">Loading…</div>;
  const cur = d.requests.rows.find((r) => r.id === open);
  return <>
    <div className="small-muted" style={{ marginBottom: 8 }}>Nothing here is deleted. {d.isApprover ? "An approver can reopen a request to bring it back." : "An approver can reopen a request if it is needed again."}</div>
    <div style={{ marginBottom: 10, maxWidth: 360 }}><SearchBox value={q} onChange={setQ} placeholder="Quote number, customer or product…" /></div>
    {!rows.length ? <Empty>No cancelled requests.</Empty> : <div className="table-wrap"><table className="tbl qc-tbl"><thead><tr><th>Quote</th><th>Asked on</th><th>Customer</th><th>Products</th><th>Asked by</th><th>Cancelled</th><th>Reason</th>{d.isApprover && <th />}</tr></thead><tbody>
      {rows.map((r) => { const ls = by[r.id] || []; return <tr key={r.id} style={{ cursor: "pointer" }} onClick={() => setOpen(r.id)}>
        <td><b>{r.quote_no || "—"}</b>{r.kind === "repeat" && <span title="Repeat quote"> 🔁</span>}</td><td>{dmy(r.created_at)}</td><td>{r.customer_name}</td>
        <td>{ls.slice(0, 2).map((l) => l.product_name).join(", ")}{ls.length > 2 ? ` +${ls.length - 2}` : ""}</td><td>{r.created_by_name}</td>
        <td>{dmy(r.closed_at || r.updated_at)}{who(r.id) && <small className="small-muted"> · {who(r.id)}</small>}</td><td>{r.outcome_reason || <span className="small-muted">not recorded</span>}</td>
        {d.isApprover && <td onClick={(e) => e.stopPropagation()}><button className="btn-ghost sm" disabled={busy} onClick={() => reopen(r)}>Reopen</button></td>}</tr>; })}
    </tbody></table></div>}
    {cur && <Detail d={d} r={cur} lines={by[cur.id] || []} onClose={() => setOpen(null)} />}
  </>;
}

// ---------- list ----------
export function Requests({ d, focus, onFocused }) {
  const [f, setF] = useState(""); const [q, setQ] = useState(""); const [open, setOpen] = useState(null);
  useEffect(() => { if (focus) { setOpen(focus); onFocused && onFocused(); } }, [focus]); // eslint-disable-line
  const by = useMemo(() => { const m = {}; for (const l of d.lines.rows) (m[l.request_id] ||= []).push(l); return m; }, [d.lines.rows]);
  const lastContact = useMemo(() => { const m = {}; for (const r of d.requests.rows) if (r.status === "sent" && r.sent_at) m[r.id] = new Date(r.sent_at).getTime(); for (const e of d.events.rows) if ((e.kind === "followup" || e.kind === "emailed") && m[e.request_id] !== undefined) m[e.request_id] = Math.max(m[e.request_id], new Date(e.at).getTime()); return m; }, [d.requests.rows, d.events.rows]);
  const age = (t) => Math.floor((Date.now() - t) / 86400000);
  const due = (r) => r.status === "sent" && lastContact[r.id] !== undefined && age(lastContact[r.id]) >= 2;
  const live = d.requests.rows.filter((r) => r.status !== "cancelled"); // cancelled requests are kept on their own screen
  const rows = live.filter((r) => (!f || (f === "due" ? due(r) : r.status === f)) && (!q || `${r.quote_no || ""} ${r.customer_name} ${(by[r.id] || []).map((l) => l.product_name).join(" ")}`.toLowerCase().includes(q.toLowerCase())));
  const cnt = (k) => k === "due" ? live.filter(due).length : live.filter((r) => r.status === k).length;
  if (d.requests.loading) return <div className="loading">Loading…</div>;
  const cur = d.requests.rows.find((r) => r.id === open);
  return <>
    <div className="nx-chips">{[["", "All", "#64748b"], ["due", "Follow-up due", "#ea580c"], ...Object.entries(STATUS).filter(([k]) => k !== "cancelled").map(([k, [l, c]]) => [k, l, c])].map(([k, l, c]) => (k && !cnt(k)) ? null : <button key={k} className={f === k ? "on" : ""} style={{ "--c": c }} onClick={() => setF(f === k ? "" : k)}><i />{l}<b>{k ? cnt(k) : live.length}</b></button>)}</div>
    <div style={{ marginBottom: 10, maxWidth: 360 }}><SearchBox value={q} onChange={setQ} placeholder="Quote number, customer or product…" /></div>
    {!live.length ? <Empty>No quote requests yet. Use “New quote” to start one.</Empty> : <div className="table-wrap"><table className="tbl qc-tbl"><thead><tr><th>Quote</th><th>Asked on</th><th>Customer</th><th>Products</th><th>By</th><th>Status</th></tr></thead><tbody>
      {rows.map((r) => { const ls = by[r.id] || []; const first = r.kind !== "repeat"; return <tr key={r.id} style={{ cursor: "pointer", ...(first ? { background: "#fffbeb", boxShadow: "inset 4px 0 0 #f59e0b" } : {}) }} onClick={() => setOpen(r.id)}>
        <td><b>{r.quote_no || "—"}</b>{r.kind === "repeat" ? <span title="Repeat quote"> 🔁</span> : <span title="First-time quote: no earlier rate for this party, the price is set from the BOM cost" style={{ marginLeft: 6, fontSize: 11, fontWeight: 700, color: "#92400e", background: "#fde68a", borderRadius: 10, padding: "1px 7px" }}>First time</span>}</td><td>{dmy(r.created_at)}</td><td>{r.customer_name}</td>
        <td>{ls.slice(0, 2).map((l) => l.product_name).join(", ")}{ls.length > 2 ? ` +${ls.length - 2}` : ""}</td><td>{r.created_by_name}</td>
        <td><span style={{ color: STATUS[r.status]?.[1], fontWeight: 600 }}>{STATUS[r.status]?.[0]}</span>{r.status === "sent" && r.sent_at && <small className="small-muted"> · {age(new Date(r.sent_at).getTime())}d ago</small>}{due(r) && <b style={{ color: "#ea580c" }}> · follow up</b>}</td></tr>; })}
    </tbody></table></div>}
    {cur && <Detail d={d} r={cur} lines={by[cur.id] || []} onClose={() => setOpen(null)} />}
  </>;
}

// A quote saved without a company (the form sent none) cannot get a proforma invoice: an approver picks the company once.
function NoCompany({ d, r }) {
  const [c, setC] = useState(""); const [busy, setBusy] = useState(false);
  if (!d.isApprover) return <div style={{ border: "1px solid #fcd34d", background: "#fffbeb", borderRadius: 8, padding: "8px 12px", margin: "8px 0", fontSize: 13 }}>⚠ This quote has no company. An approver needs to choose it before a proforma invoice can be made.</div>;
  const save = async () => { if (!c) return toast("Choose the company.", "err"); setBusy(true); const res = await rpc("zq_set_company", { p_request: r.id, p_company: c }); setBusy(false); if (!res.error) { toast("Company saved"); d.reloadAll(); } };
  return <div style={{ border: "1px solid #fcd34d", background: "#fffbeb", borderRadius: 8, padding: "8px 12px", margin: "8px 0", display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", fontSize: 13 }}>
    <b>⚠ This quote has no company.</b> The proforma invoice needs one. Quote from:
    <select className="inp" style={{ width: "auto" }} value={c} onChange={(e) => setC(e.target.value)}><option value="">Choose…</option>{d.companies.rows.filter((x) => x.is_active).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
    <button className="btn-primary sm" disabled={busy} onClick={save}>Save</button></div>;
}

// ---------- one request: pricing (approvers), PDF and sharing ----------
function Detail({ d, r, lines, onClose }) {
  const [ask, dialog] = useConfirm();
  const prices = useMemo(() => Object.fromEntries(d.prices.rows.filter((p) => p.request_id === r.id).map((p) => [p.line_id, p])), [d.prices.rows, r.id]);
  const events = d.events.rows.filter((e) => e.request_id === r.id);
  const [draft, setDraft] = useState({}); const [busy, setBusy] = useState(false); const [valid, setValid] = useState(r.valid_days || 15);
  const company = d.companies.rows.find((c) => c.id === r.company_id);
  const [mails, setMails] = useState([]); const [mailOpen, setMailOpen] = useState(false); const [follow, setFollow] = useState(false);
  const noteFollowup = async () => { const note = window.prompt("What did you do? (e.g. called, messaged on WhatsApp) and what did the party say?"); if (note && note.trim()) done(rpc("zq_followup_done", { p_request: r.id, p_note: note.trim() }).then((x) => { if (!x.error) toast("Follow-up noted"); })); };
  const loadMails = useCallback(async () => { const { data } = await supabase.from("zq_mails").select("id, to_addrs, status, error, attachments, sent_by_name, sent_at").eq("request_id", r.id).order("sent_at", { ascending: false }); setMails(data || []); }, [r.id]);
  useEffect(() => { if (r.status !== "requested") loadMails(); }, [loadMails, r.status]);
  const pricing = d.isApprover && r.status === "requested" && r.kind !== "repeat";
  const repeatApprove = d.isApprover && r.status === "requested" && r.kind === "repeat";
  // The approver's work in progress (formula, packing, margin, misc, typed price) is kept in the database so a reload does not lose it.
  const [draftState, setDraftState] = useState(""); const loaded = useRef(false); const lastSaved = useRef({}); const lineNo = useRef({}); lineNo.current = Object.fromEntries(lines.map((l) => [l.id, l.line_no]));
  useEffect(() => {
    if (!pricing) return; let live = true;
    supabase.from("zq_drafts").select("line_no, data, by_name, updated_at").eq("request_id", r.id).then(({ data }) => {
      if (!live) return; const byNo = Object.fromEntries((data || []).map((x) => [x.line_no, x])); const init = {};
      for (const l of lines) { const x = byNo[l.line_no]; if (x) { init[l.id] = x.data; lastSaved.current[l.id] = JSON.stringify(x.data); } }
      if (Object.keys(init).length) { setDraft(init); const x = data[0]; setDraftState(`Saved draft restored (${x.by_name || "approver"}, ${new Date(x.updated_at).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })})`); }
      loaded.current = true;
    });
    return () => { live = false; };
  }, [pricing, r.id]); // eslint-disable-line
  useEffect(() => {
    if (!pricing || !loaded.current) return;
    const t = setTimeout(async () => {
      const rows = []; for (const [id, v] of Object.entries(draft)) { const js = JSON.stringify(v); if (js !== lastSaved.current[id] && lineNo.current[id]) rows.push({ id, js, row: { request_id: r.id, line_no: lineNo.current[id], data: v, by_name: d.me.full_name || null, updated_at: new Date().toISOString() } }); }
      if (!rows.length) return; setDraftState("Saving draft…");
      const { error } = await supabase.from("zq_drafts").upsert(rows.map((x) => x.row), { onConflict: "request_id,line_no" });
      if (error) setDraftState("Draft not saved: " + error.message); else { for (const x of rows) lastSaved.current[x.id] = x.js; setDraftState("Draft saved"); }
    }, 1200);
    return () => clearTimeout(t);
  }, [draft]); // eslint-disable-line
  const done = async (p) => { setBusy(true); await p; setBusy(false); d.reloadAll(); };
  const approve = async () => {
    const map = {}; for (const l of lines) map[l.id] = { price: draft[l.id]?.price, cost_pc: draft[l.id]?.cost, note: draft[l.id]?.note, build: draft[l.id]?.build || null };
    const low = lines.filter((l) => { const c = draft[l.id]?.cost, p = Number(draft[l.id]?.price); return c && p && p < c * (1 + MIN_MARKUP / 100); });
    if (low.length && !(await ask({ title: "Price below BOM cost + 40%", body: low.map((l) => l.product_name).join(", ") + " — priced below BOM cost plus 40%. Approve anyway?", okText: "Approve anyway" }))) return;
    const res = await rpc("zq_approve", { p_request: r.id, p_prices: map, p_valid_days: Number(valid) || 15 });
    if (res.data) { toast(`Approved as ${res.data}`); await supabase.from("zq_drafts").delete().eq("request_id", r.id); d.reloadAll(); }
  };
  const status = async (s, reason) => done(rpc("zq_set_status", { p_request: r.id, p_status: s, p_reason: reason || null }).then((x) => { if (!x.error) toast("Saved"); }));
  const cancelWithReason = () => { const why = window.prompt("Why is this request cancelled? (it is kept in Cancelled requests)"); if (why && why.trim()) status("cancelled", why.trim()); };
  const reopenForPrice = async () => {
    const why = window.prompt(`Why is the price of ${r.quote_no} being changed?${r.status === "sent" ? " (It has already been shared with the party.)" : ""}`); if (!why || !why.trim()) return;
    setBusy(true); const { data, error } = await supabase.rpc("zq_reopen_for_price", { p_request: r.id, p_reason: why.trim() }); setBusy(false);
    if (error) return toast(error.message, "err");
    toast(`${data?.quote_no || "Quote"} reopened: set the new price and approve again${data?.was_shared ? ". It was already shared, so send the revised quote to the party again." : ""}`); d.reloadAll();
  };
  const lost = async () => { const why = window.prompt("Why was this quote lost? (price, competitor, no reply, product not needed, other)"); if (why && why.trim()) status("lost", why.trim()); };
  const pdfLines = lines.map((l) => ({ ...l, price: prices[l.id]?.price }));
  const printed = r.include_printed;
  const [pdfBusy, setPdfBusy] = useState(false); const [editing, setEditing] = useState(false);
  const pdf = async () => {
    setPdfBusy(true);
    try { await downloadQuotePdf({ req: r, company, lines: pdfLines, note: r.note_text, terms: (r.terms || []).map((t) => t) }); toast(`PDF ${r.quote_no || "quote"} downloaded (check your Downloads)`); }
    catch (e) { console.error("quote pdf", e); toast("Could not make the PDF: " + (e?.message || e) + (/dynamically imported|Importing a module/i.test(String(e?.message)) ? " — the page is out of date, press Ctrl+F5 and try again." : "")); }
    setPdfBusy(false);
  };
  return <Modal wide xl title={`${r.quote_no || "Quote request"} · ${r.customer_name}`} onClose={onClose} actions={<button className="btn-ghost" onClick={onClose}>Close</button>}>
    {dialog}
    <div className="small-muted" style={{ marginBottom: 8 }}>{STATUS[r.status]?.[0]} · asked by {r.created_by_name} on {dmy(r.created_at)} · {company?.name || "No company chosen"}{r.approved_by ? ` · approved by ${r.approved_by}` : ""}{d.isApprover && r.status === "requested" && <> · <button type="button" className="btn-ghost sm" onClick={d.refreshBom}>↻ Refresh BOM data</button></>}</div>
    <div style={{ fontSize: 14, marginBottom: 8 }}>{[r.contact_person, r.company_line, r.city, r.state, r.country].filter(Boolean).join(" · ")}{r.email ? ` · ${r.email}` : ""}{r.phone ? ` · ${r.phone}` : ""}</div>
    {(r.company_id || r.status === "requested") && <QuoteCompanyBar d={d} r={r} lines={lines} />}
    {repeatApprove && <><RepeatCard d={d} r={r} lines={lines} busy={busy} setBusy={setBusy} valid={valid} /><label style={{ fontSize: 13 }}>Valid for <input className="inp" autoComplete="off" style={{ width: 60 }} type="number" min="1" value={valid} onChange={(e) => setValid(e.target.value)} /> days</label></>}
    {!repeatApprove && lines.map((l) => <LineCard key={l.id} d={d} r={r} l={l} pricing={pricing} price={prices[l.id]} draft={draft[l.id] || {}} setDraft={(v) => setDraft((x) => ({ ...x, [l.id]: { ...x[l.id], ...v } }))} printed={printed} />)}
    {d.isApprover && r.kind === "repeat" && r.status !== "requested" && <RepeatKept d={d} r={r} />}
    {r.note_text && <p style={{ whiteSpace: "pre-wrap", fontSize: 13 }}><b>Note on the quote:</b> {r.note_text}</p>}
    {r.remarks && <p style={{ fontSize: 13 }}><b>Internal remarks:</b> {r.remarks}</p>}
    <details style={{ marginBottom: 8 }}><summary>Terms on this quote ({(r.terms || []).length})</summary><ol style={{ fontSize: 12.5 }}>{(r.terms || []).map((t, i) => <li key={i}>{t}</li>)}</ol></details>
    {pricing && draftState && <div className="small-muted" style={{ marginTop: 6 }}>💾 {draftState}</div>}
    {pricing && <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", margin: "10px 0" }}>
      <label>Valid for <input className="inp" autoComplete="off" style={{ width: 60 }} type="number" min="1" value={valid} onChange={(e) => setValid(e.target.value)} /> days</label>
      <button className="btn-primary" disabled={busy} onClick={approve}>Approve prices and give the quote its number</button>
      <button className="btn-ghost" disabled={busy} onClick={() => cancelWithReason()}>Cancel request</button></div>}
    {!d.isApprover && r.status === "requested" && <div className="small-muted" style={{ margin: "8px 0" }}>Waiting for the price to be approved.</div>}
    {r.status !== "requested" && r.status !== "cancelled" && <div style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "10px 0" }}>
      <button className="btn-primary" disabled={pdfBusy} onClick={pdf}>{pdfBusy ? "Making PDF…" : "Download PDF"}</button>
      {["approved", "sent"].includes(r.status) && <button className="btn-primary" onClick={() => { setFollow(false); setMailOpen(true); }}>✉ Email to the party…</button>}
      {r.status === "sent" && <><button className="btn-ghost" onClick={() => { setFollow(true); setMailOpen(true); }}>✉ Send a reminder to the party…</button><button className="btn-ghost" disabled={busy} onClick={noteFollowup}>📝 I followed up (note it)</button></>}
      {r.status === "approved" && <button className="btn-ghost" disabled={busy} onClick={() => status("sent")}>Mark as shared (sent another way)</button>}
      {d.isApprover && r.kind !== "repeat" && ["approved", "sent"].includes(r.status) && <button className="btn-ghost" disabled={busy} onClick={reopenForPrice}>✏️ Change the price…</button>}
      {["approved", "sent"].includes(r.status) && <><button className="btn-ghost" disabled={busy} onClick={() => status("accepted")}>Party accepted</button><button className="btn-ghost" disabled={busy} onClick={lost}>Lost</button><button className="btn-ghost" disabled={busy} onClick={() => status("expired")}>Expired</button></>}
    </div>}
    {!r.company_id && r.status !== "requested" && <NoCompany d={d} r={r} />}
    <ProformaBox d={d} r={r} lines={lines} prices={prices} company={company} revised={events.some((e) => e.kind === "repeat_approved" && (Array.isArray(e.detail?.revised) ? e.detail.revised.length : e.detail?.revised && Object.keys(e.detail.revised).length))} />
    {mails.length > 0 && <div style={{ margin: "6px 0" }}>{mails.map((m) => <div key={m.id} className="small-muted" title={m.error || ""}>{m.status === "sent" ? "✔" : "✖"} {dmy(m.sent_at)} · {m.sent_by_name || "—"} · emailed to {m.to_addrs.join(", ")} · {(m.attachments || []).join(", ")}{m.status === "failed" && <b style={{ color: "#b91c1c" }}> · not sent: {m.error}</b>}</div>)}</div>}
    {mailOpen && <MailQuote followup={follow} r={r} company={company} makePdf={() => buildQuotePdf({ req: r, company, lines: pdfLines, note: r.note_text, terms: (r.terms || []).map((t) => t) })} already={mails.some((m) => m.status === "sent" && !(m.attachments || []).some((x) => /-PI-/.test(x)))} onClose={() => setMailOpen(false)} onDone={() => { setMailOpen(false); loadMails(); d.reloadAll(); }} onFail={loadMails} />}
    {r.status === "accepted" && <ClientPanel d={d} r={r} lines={lines} done={done} busy={busy} />}
    {r.outcome_reason && <div className="small-muted">Reason: {r.outcome_reason}</div>}
    {r.status === "requested" && r.kind !== "repeat" && (r.created_by === d.me.id || d.isApprover) && <button className="btn-ghost sm" disabled={busy} style={{ marginRight: 8 }} onClick={() => setEditing(true)}>✏️ Edit this request</button>}
    {editing && <Modal wide xl title={`Edit request · ${r.customer_name}`} onClose={() => setEditing(false)} actions={<button className="btn-ghost" onClick={() => setEditing(false)}>Close without saving</button>}><NewQuote d={d} edit={{ r, lines }} onDone={() => setEditing(false)} /></Modal>}
    {r.status === "requested" && r.created_by === d.me.id && <button className="btn-ghost sm" disabled={busy} onClick={() => cancelWithReason()}>Cancel my request</button>}
    {events.length > 0 && <div className="small-muted" style={{ marginTop: 8 }}>{events.map((e) => `${dmy(e.at)} ${e.kind} (${e.by_name || ""})`).join(" · ")}</div>}
  </Modal>;
}

function BuildView({ b }) {
  const rows = [["Material cost (raw material only)", b.material], ["Processing", b.processing], [`Wastage (${b.wastage_pct}% on material)`, b.wastage], [`Margin ${b.margin_pct}%`, b.margin]];
  return <div style={{ marginTop: 8, fontSize: 12.5, background: "#f8fafc", border: "1px solid #e2e8f0", borderRadius: 8, padding: "6px 10px" }}><b>How this price was built</b>
    <table className="tbl" style={{ fontSize: 12.5 }}><tbody>
      {rows.map(([k, v]) => <tr key={k}><td>{k}</td><td style={{ textAlign: "right" }}>{money(v)}</td></tr>)}
      <tr><td><b>A = Material cost + margin</b></td><td style={{ textAlign: "right" }}><b>{money(b.a)}</b></td></tr>
      {(b.packing || []).filter((x) => x.counted).map((x, i) => <tr key={i}><td>{x.name} <small className="small-muted">{x.qty} × {money(x.rate)} · {x.src}{x.date ? ` ${dmy(x.date)}` : ""}</small></td><td style={{ textAlign: "right" }}>{money(x.qty * x.rate)}</td></tr>)}
      {(b.misc || []).map((x, i) => <tr key={"m" + i}><td>{x.name || "Miscellaneous"}</td><td style={{ textAlign: "right" }}>{money(x.amt)}</td></tr>)}
      <tr><td><b>Total (A + packing + misc)</b></td><td style={{ textAlign: "right" }}><b>{money(b.total)}</b></td></tr>
      {b.bom_sell_price ? <tr><td className="small-muted">BOM sell price at that time</td><td style={{ textAlign: "right" }}>{money(b.bom_sell_price)}</td></tr> : null}
    </tbody></table></div>;
}

function LineCard({ d, r, l, pricing, price, draft, setDraft, printed }) {
  // A request made without a formula (or with the wrong one): the approver can choose it here, for this pricing.
  const [fq, setFq] = useState("");
  const cat = d.catalog || { approvals: [], formulas: [], packing: [] };
  const apx = cat.approvals.find((a) => a.no === l.approval_no);
  const tagged = apx?.tagged || [];
  // Several formulas under one approval: the comparison table below lists them all. The cost box needs one of them for the raw material cost,
  // so the one with the same pack size as the quote line is used (else the first), and the packing is picked from Purchase.
  const refCode = useMemo(() => { if (l.formula_code || tagged.length < 2 || !pricing) return ""; const want = packKey(l.pack_size); const ok = tagged.filter((t) => d.costs.some((c) => c.code === t.code)); return (ok.find((t) => want && packKey(t.fill) === want) || ok[0])?.code || ""; }, [l.formula_code, l.pack_size, tagged, d.costs, pricing]);
  const refSame = !!refCode && packKey(tagged.find((t) => t.code === refCode)?.fill) === packKey(l.pack_size);
  const fcode = draft.formula || l.formula_code || refCode;
  const packOf = (code) => { const fm = cat.formulas.find((x) => x.code === code); if (!fm) return []; const pcs = Number(fm.pcs) || 1; const pb = Object.fromEntries(cat.packing.map((x) => [x.id, x])); return (fm.pack || []).map((q) => ({ id: q.id, name: pb[q.id]?.name || q.id, category: pb[q.id]?.category || "", qty_pc: Math.round((q.qty / pcs) * 10000) / 10000 })); };
  const lpack = draft.packaging || (l.packaging?.length ? l.packaging : (refCode ? packOf(refCode) : l.packaging));
  const choices = useMemo(() => { const t = apx?.tagged || []; const q = fq.trim().toLowerCase(); if (q.length >= 2) return cat.formulas.filter((x) => `${x.code} ${x.name}`.toLowerCase().includes(q)).slice(0, 10).map((x) => ({ code: x.code, name: x.name })); return fq ? [] : t; }, [apx, fq, cat.formulas]);
  const chooseFormula = (code) => { if (!cat.formulas.some((x) => x.code === code)) return; setDraft({ formula: code, packaging: packOf(code), pick: {} }); setFq(""); };
  const costRow = d.costs.find((c) => c.code === fcode);
  const [pf, setPf] = useState(null); const [pq, setPq] = useState(""); const [aq, setAq] = useState("");
  const aHits = useMemo(() => aq.trim().length < 2 ? [] : (d.purchaseItems || []).filter((x) => aq.toLowerCase().split(/\s+/).filter(Boolean).every((w) => `${x.name} ${x.type || ""}`.toLowerCase().includes(w))).slice(0, 10), [aq, d.purchaseItems]);
  const addPacking = (m) => { setDraft({ packaging: [...(lpack || []), { id: "pu:" + m.key, key: m.key, name: m.name, category: m.type || "", printed: !!m.printed, qty_pc: 1 }] }); setAq(""); };
  const setQty = (id, v) => setDraft({ packaging: (lpack || []).map((p) => p.id === id ? { ...p, qty_pc: v } : p) });
  const dropPacking = (id) => setDraft({ packaging: (lpack || []).filter((p) => p.id !== id) });
  // Purchase rate per packing line: the item picked for THIS quote first, else the remembered BOM-to-Purchase link
  const purchaseMap = useMemo(() => { const m = { ...(d.purchase || {}) }; for (const p of lpack || []) if (p.key && d.purchaseRates?.[p.key]) m[p.id] = { rate: d.purchaseRates[p.key].rate, date: d.purchaseRates[p.key].date, key: p.key, manual: !!d.purchaseRates[p.key].manual }; for (const [id, key] of Object.entries(draft.pick || {})) { const r = d.purchaseRates?.[key]; if (r) m[id] = { rate: r.rate, date: r.date, key, manual: !!r.manual }; else delete m[id]; } return m; }, [d.purchase, d.purchaseRates, draft.pick, lpack]);
  const lc = pricing ? lineCost(costRow, lpack, d.rates, printed, purchaseMap, draft.pmMarkup) : null;
  const sell = pricing ? d.sell?.[fcode] : null;
  const pItems = useMemo(() => pq.length < 2 ? [] : (d.purchaseItems || []).filter((x) => `${x.name} ${x.type || ""}`.toLowerCase().includes(pq.toLowerCase())).slice(0, 8), [pq, d.purchaseItems]);
  const keyOf = (id) => draft.pick?.[id] || d.purchase?.[id]?.key;
  const keyFor = (id) => draft.pick?.[id] || (lpack || []).find((q) => q.id === id)?.key || purchaseMap[id]?.key;
  const setManual = async (id, name) => {
    const key = keyFor(id); if (!key) return;
    const cur = d.purchaseRates?.[key]; const ans = window.prompt(`Rate per piece for “${name}” (INR, before GST).${cur?.manual ? " Type 0 to remove the typed rate." : " Used only until a purchase order gives a rate."}`, cur?.manual ? String(cur.rate) : "");
    if (ans === null) return; const v = Number(String(ans).replace(/,/g, ""));
    if (!(v >= 0) || (ans.trim() === "")) return toast("Please type a number.", "err");
    const note = v > 0 ? window.prompt("Where does this rate come from? (optional, e.g. supplier quote 12 Dec)", cur?.note || "") : "";
    const { error } = await supabase.rpc("zq_set_manual_rate", { p_key: key, p_rate: v, p_note: note || null });
    if (error) toast("Could not save the rate: " + error.message, "err"); else { toast(v > 0 ? "Rate saved" : "Typed rate removed"); d.reloadAll(); }
  };
  const remember = async (id) => { const key = draft.pick?.[id]; if (!key) return; const { error } = await supabase.rpc("zq_link_packing", { p_bom_pm: id, p_key: key }); if (error) toast("Could not remember: " + error.message); else { toast("Remembered for later quotes"); d.reloadAll(); } };
  const zohoIds = useMemo(() => [r.contact_id, ...d.contacts.filter((c) => r.party_id && c.party_id === r.party_id).map((c) => c.zoho_id)].filter(Boolean), [r, d.contacts]);
  const ep = useMemo(() => pricing ? earlierPrices(d.history, l.product_name, zohoIds, l.pack_size) : { mine: [], all: [], other: [] }, [pricing, d.history, l.product_name, zohoIds, l.pack_size]);
  const misc = draft.misc || [];
  const qb = pricing ? quoteBuild(lc, draft.pct, misc, printed) : null;
  const cost = qb ? Math.round(qb.costBefore * 100) / 100 : null; // cost before margin: stored with the approval for the insights
  const setMisc = (i, v) => setDraft({ misc: misc.map((x, j) => j === i ? { ...x, ...v } : x) });
  const outliers = useMemo(() => pricing ? rateOutliers(d.purchaseItems, d.purchaseRates) : {}, [pricing, d.purchaseItems, d.purchaseRates]);
  // keep a snapshot of how the price is built with the draft, so it is saved when the price is approved
  const snap = useMemo(() => pricing ? buildSnapshot({ qb, lc, misc, sell, formula: fcode, printed, pmMarkup: draft.pmMarkup, refCode }) : null, [pricing, qb, lc, misc, sell, fcode, printed, draft.pmMarkup, refCode]);
  const snapKey = snap ? JSON.stringify(snap) : "";
  useEffect(() => { if (snapKey && JSON.stringify(draft.build || null) !== snapKey) setDraft({ build: JSON.parse(snapKey) }); }, [snapKey]); // eslint-disable-line
  const entered = Number(draft.price) || 0;
  const low = cost && entered && entered < cost * (1 + MIN_MARKUP / 100);
  return <div style={{ border: "1px solid #e2e8f0", borderRadius: 8, padding: 10, marginBottom: 10 }}>
    <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
      <div><b>{l.product_name}</b> <span className="small-muted">{l.pack_size} · {Number(l.qty || 0).toLocaleString("en-IN")} {l.unit}{l.approval_no ? ` · ${l.approval_no}` : ""}{l.formula_code ? ` · formula ${l.formula_code}` : ""}</span>
        {pricing && !l.formula_code && tagged.length > 1 && <div style={{ fontSize: 12.5, marginTop: 6 }}>
          <b>{l.approval_no} is already on {tagged.length} products in the BOM</b>
          <table className="tbl" style={{ fontSize: 12.5 }}><thead><tr><th>Product</th><th>Pack</th><th style={{ textAlign: "right" }}>BOM sell price</th><th style={{ textAlign: "right" }}>Material cost</th></tr></thead><tbody>
            {[...tagged].sort((a, b) => (packKey(b.fill) === packKey(l.pack_size)) - (packKey(a.fill) === packKey(l.pack_size)) || a.name.localeCompare(b.name)).map((t) => { const sp = d.sell?.[t.code]; const cr = d.costs.find((c) => c.code === t.code); const same = packKey(t.fill) === packKey(l.pack_size); return <tr key={t.code} style={same ? { background: "#f0fdf4" } : undefined}><td>{t.name}{t.code === fcode ? " ✔" : ""}</td><td>{t.fill || "—"}</td><td style={{ textAlign: "right" }}>{sp?.price > 0 ? money(sp.price) : <span className="small-muted">not set</span>}</td><td style={{ textAlign: "right" }}>{cr ? money(cr.cost?.rm_pc) : "—"}</td></tr>; })}</tbody></table>
          <div className="small-muted">Material cost is raw material only. Green rows have the same pack size as this quote ({l.pack_size || "not given"}). The cost box below uses {tagged.find((t) => t.code === fcode)?.name || "none"}{refCode && !draft.formula ? (refSame ? " (same pack size)" : " (no product with the same pack size, so the first was used)") : ""}; choose the packing from Purchase.</div></div>}
        {pricing && !l.formula_code && <div style={{ fontSize: 13, marginTop: 4 }}>
          <span style={{ color: draft.formula ? "#047857" : "#b45309" }}>{draft.formula ? `Using formula ${draft.formula} for this price.` : tagged.length > 1 ? "Or choose a different formula for the cost:" : "No formula was chosen for this request."}</span>{" "}
          {choices.length > 0 && !fq && <select className="inp" style={{ maxWidth: 320 }} value={draft.formula || ""} onChange={(e) => e.target.value && chooseFormula(e.target.value)}><option value="">{l.approval_no} is on {choices.length} formulas: choose one…</option>{choices.map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}</select>}
          <div style={{ position: "relative", maxWidth: 320, marginTop: 4 }}><input className="inp" autoComplete="off" placeholder="…or search any formula by name" value={fq} onChange={(e) => setFq(e.target.value)} />
            {fq.trim().length >= 2 && choices.length > 0 && <div style={{ position: "absolute", zIndex: 6, background: "#fff", border: "1px solid #cbd5e1", borderRadius: 6, width: "100%", maxHeight: 220, overflow: "auto" }}>{choices.map((t) => <div key={t.code} style={{ padding: "5px 8px", cursor: "pointer", fontSize: 13 }} onClick={() => chooseFormula(t.code)}>{t.name}</div>)}</div>}</div></div>}</div>
      {price && <b>{inr(price.price)} per piece</b>}
    </div>
    {!pricing && d.isApprover && d.lineCosts?.rows?.find((c) => c.line_id === l.id)?.build && <BuildView b={d.lineCosts.rows.find((c) => c.line_id === l.id).build} />}
    <div className="small-muted" style={{ fontSize: 12.5 }}>Packaging: {(lpack || []).map((p) => `${p.name}${isPrinted(p.category) ? (printed ? " (printed, included)" : " (printed, left out)") : ""}`).join("; ") || "none chosen"}</div>
    {pricing && fcode && (() => {
      const bp = packOf(fcode); if (!bp.length) return null;
      const ids = (a) => (a || []).map((x) => `${x.id}`).sort().join("|"); if (ids(bp) === ids(lpack)) return null;
      const rt = (x) => { const v = d.rates?.[x.id]; return v > 0 ? ` ₹${money(v)}` : ""; };
      return <div style={{ fontSize: 12.5, background: "#fffbeb", border: "1px solid #fcd34d", borderRadius: 6, padding: "6px 10px", margin: "6px 0" }}>
        <b>⚠ Packing differs from the BOM formula {fcode}.</b>
        <div>This quote: {(lpack || []).map((x) => `${x.name}${d.rates?.[x.id] > 0 ? ` ₹${money(d.rates[x.id])}` : ""}`).join("; ") || "none"}</div>
        <div>BOM formula: {bp.map((x) => `${x.name}${rt(x)}`).join("; ")}</div>
        <button type="button" className="btn-ghost sm" style={{ marginTop: 4 }} onClick={() => setDraft({ packaging: bp, pick: {} })}>Use the BOM's packing</button>
        <span className="small-muted"> Nothing changes unless you press it. If the request's packing was chosen on purpose, leave it.</span></div>;
    })()}
    {pricing && <div style={{ marginTop: 8, display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,320px),1fr))", gap: 14 }}>
      <div>
        <b style={{ fontSize: 13 }}>How the price is built (per piece)</b>
        {!lc ? <div className="small-muted">No BOM cost for this product yet. {l.formula_code ? "Refresh the BOM sync after the BOM app update." : ""} You can still type a price.</div> : <>
        <table className="tbl" style={{ fontSize: 13 }}><tbody>
          <tr><td colSpan="2" style={{ background: "#f1f5f9" }}><b>1. Material cost + margin</b></td></tr>
          <tr><td>Material cost <small className="small-muted">(raw material only)</small></td><td style={{ textAlign: "right" }}>{money(qb.rm)}</td></tr>
          <tr><td>Processing</td><td style={{ textAlign: "right" }}>{money(qb.processing)}</td></tr>
          <tr><td>Wastage ({qb.wastePct}% on material)</td><td style={{ textAlign: "right" }}>{money(qb.wasteMat)}</td></tr>
          <tr><td>Margin <input className="inp" autoComplete="off" style={{ width: 64 }} type="number" step="0.5" placeholder="%" value={draft.pct ?? ""} onChange={(e) => setDraft({ pct: e.target.value })} /> %</td><td style={{ textAlign: "right" }}>{money(qb.margin)}</td></tr>
          <tr><td><b>A = Material cost + margin</b></td><td style={{ textAlign: "right" }}><b>{money(qb.A)}</b></td></tr>
          <tr><td colSpan="2" style={{ background: "#f1f5f9" }}><b>2. Packing material</b> <small className="small-muted">(at cost, no margin)</small></td></tr>
          {lc.items.filter((x) => printed || !x.printed).map((x) => <tr key={x.id}><td style={{ fontSize: 12.5 }}>{x.name}{x.printed ? " (printed)" : ""} <small className="small-muted"><input className="inp" autoComplete="off" style={{ width: 56, padding: "1px 4px" }} type="number" step="0.01" value={(lpack.find((q) => q.id === x.id)?.qty_pc) ?? x.qty} onChange={(e) => setQty(x.id, e.target.value)} title="Quantity per piece" /> × {x.src === "none" ? "no rate" : money(x.rate)}{x.src === "purchase" ? (x.manual ? " · rate typed by approver" : ` · Purchase ${dmy(x.date)}`) : x.src === "bom" ? " · BOM rate" : ""}</small>{x.src === "purchase" && outliers[purchaseMap[x.id]?.key] && <small style={{ color: "#b45309" }}> ⚠ rate is over 5× the usual for this type ({money(outliers[purchaseMap[x.id].key])}): check the PO</small>}
            {" "}{!String(x.id).startsWith("pu:") && <a href="#pick" style={{ fontSize: 12 }} onClick={(e) => { e.preventDefault(); setPf(pf === x.id ? null : x.id); setPq(""); }}>{x.src === "purchase" ? "change" : "pick from Purchase"}</a>}
            {keyFor(x.id) && (x.src === "none" || x.manual) && <>{" "}<a href="#rate" style={{ fontSize: 12 }} onClick={(e) => { e.preventDefault(); setManual(x.id, x.name); }}>{x.manual ? "edit typed rate" : "type a rate"}</a></>}
            {" "}<a href="#drop" style={{ fontSize: 12, color: "#b91c1c" }} onClick={(e) => { e.preventDefault(); dropPacking(x.id); }}>remove</a>
            {draft.pick?.[x.id] && keyOf(x.id) !== d.purchase?.[x.id]?.key && x.src === "purchase" && !(d.purchaseItems || []).find((i) => i.key === keyOf(x.id))?.sci && <> · <a href="#remember" style={{ fontSize: 12 }} onClick={(e) => { e.preventDefault(); remember(x.id); }}>remember for next quotes</a></>}
            {pf === x.id && <div style={{ position: "relative", maxWidth: 300 }}><input className="inp" autoComplete="off" autoFocus placeholder="Type a bottle, tube, carton… from Purchase" value={pq} onChange={(e) => setPq(e.target.value)} />
              {pItems.length > 0 && <div style={{ position: "absolute", zIndex: 6, background: "#fff", border: "1px solid #cbd5e1", borderRadius: 6, width: "100%", maxHeight: 220, overflow: "auto" }}>{pItems.map((m) => { const r = d.purchaseRates?.[m.key]; return <div key={m.key} style={{ padding: "5px 8px", cursor: "pointer", fontSize: 12.5 }} onClick={() => { setDraft({ pick: { ...(draft.pick || {}), [x.id]: m.key } }); setPf(null); setPq(""); }}>{m.name} {m.sci && <small style={{ color: "#7c3aed" }}>[Sciences] </small>}<small className="small-muted">{r ? (r.manual ? `${money(r.rate)} (typed)` : `${money(r.rate)} (${dmy(r.date)})`) : "no PO rate yet"}</small>{outliers[m.key] && <small style={{ color: "#b45309" }}> ⚠ check rate</small>}</div>; })}</div>}</div>}</td>
            <td style={{ textAlign: "right", verticalAlign: "top" }}>{money(x.value)}</td></tr>)}
          {!lc.items.filter((x) => printed || !x.printed).length && <tr><td colSpan="2" className="small-muted">No packing yet. Add it below.</td></tr>}
          <tr><td><b>Packing total</b></td><td style={{ textAlign: "right" }}><b>{money(qb.packing)}</b></td></tr>
        </tbody></table>
        {lc && <div style={{ position: "relative", maxWidth: 420, marginTop: 6 }}><b style={{ fontSize: 12.5 }}>Add packing from Purchase</b>
          <input className="inp" autoComplete="off" placeholder="Type e.g. airless bottle, pump, cap, jar…" value={aq} onChange={(e) => setAq(e.target.value)} />
          {aHits.length > 0 && <div style={{ position: "absolute", zIndex: 7, background: "#fff", border: "1px solid #cbd5e1", borderRadius: 6, width: "100%", maxHeight: 240, overflow: "auto" }}>{aHits.map((m) => { const r = d.purchaseRates?.[m.key]; return <div key={m.key} style={{ padding: "5px 8px", cursor: "pointer", fontSize: 12.5 }} onClick={() => addPacking(m)}>{m.name} {m.sci && <small style={{ color: "#7c3aed" }}>[Sciences] </small>}<small className="small-muted">{m.type}{m.printed ? " · printed" : ""} · {r ? (r.manual ? `${money(r.rate)} (typed)` : `${money(r.rate)} (${dmy(r.date)})`) : "no PO rate yet"}</small>{outliers[m.key] && <small style={{ color: "#b45309" }}> ⚠ check rate</small>}</div>; })}</div>}</div>}
        {lc?.fromPurchase?.length > 0 && <div style={{ fontSize: 12.5, marginTop: 4 }}>
          <div className="small-muted">Latest Purchase-app rate (before GST) is used: {lc.fromPurchase.map((x) => `${x.name} ${money(x.base)} (${dmy(x.date)})`).join("; ")}.</div>
          <div>Markup on these Purchase rates <input className="inp" autoComplete="off" style={{ width: 64 }} type="number" step="0.5" placeholder="%" value={draft.pmMarkup ?? ""} onChange={(e) => setDraft({ pmMarkup: e.target.value })} /> %{draft.pmMarkup ? ` → ${lc.fromPurchase.map((x) => `${x.name} ${money(x.rate)}`).join("; ")}` : ""}</div></div>}
        {lc?.missing?.length > 0 && <div style={{ color: "#b45309", fontSize: 12.5 }}>No rate for: {lc.missing.join(", ")}. Cost is understated.</div>}
        
        <table className="tbl" style={{ fontSize: 13, marginTop: 6 }}><tbody>
          <tr><td colSpan="3" style={{ background: "#f1f5f9" }}><b>3. Miscellaneous items</b> <small className="small-muted">(amount per piece)</small></td></tr>
          {misc.map((x, i) => <tr key={i}><td><input className="inp" autoComplete="off" placeholder="e.g. Freight, mono carton…" value={x.name} onChange={(e) => setMisc(i, { name: e.target.value })} /></td><td style={{ width: 90 }}><input className="inp" autoComplete="off" type="number" step="0.01" placeholder="0.00" value={x.amt} onChange={(e) => setMisc(i, { amt: e.target.value })} /></td><td style={{ width: 24 }}><a href="#x" style={{ color: "#b91c1c" }} onClick={(e) => { e.preventDefault(); setDraft({ misc: misc.filter((_, j) => j !== i) }); }}>×</a></td></tr>)}
          <tr><td colSpan="3"><button className="btn-ghost sm" onClick={() => setDraft({ misc: [...misc, { name: "", amt: "" }] })}>+ Add another item</button>{lc.parts.box > 0 && !misc.some((x) => x.box) && <> <a href="#b" style={{ fontSize: 12 }} onClick={(e) => { e.preventDefault(); setDraft({ misc: [...misc, { name: "Box items (from BOM)", amt: String(Math.round(lc.parts.box * 100) / 100), box: true }] }); }}>add the BOM's box items ({money(lc.parts.box)})</a></>}</td></tr>
          <tr><td><b>Miscellaneous total</b></td><td colSpan="2" style={{ textAlign: "right" }}><b>{money(qb.miscTotal)}</b></td></tr>
          <tr style={{ background: "#eef2ff" }}><td><b>Total = A + Packing + Miscellaneous</b></td><td colSpan="2" style={{ textAlign: "right", fontSize: 15 }}><b>{money(qb.total)}</b></td></tr>
        </tbody></table></>}
      </div>
      <div>
        <b style={{ fontSize: 13 }}>Earlier prices for “{l.product_name}”</b>
        {!ep.all.length ? <div className="small-muted">No earlier quote found for this name{l.pack_size ? ` in ${l.pack_size}` : ""}.</div> : <div style={{ fontSize: 12.5 }}>
          <div><u>To this customer</u>: {ep.mine.length ? ep.mine.slice(0, 4).map((x) => `${money(x.price)} (${dmy(x.date)})`).join(", ") : "none"}</div>
          <div><u>To others</u>: {ep.all.slice(0, 6).map((x) => `${money(x.price)}${x.qty ? ` ×${x.qty.toLocaleString("en-IN")}` : ""} (${dmy(x.date)})`).join(", ")}</div>
          <div className="small-muted">{ep.all.length} earlier quotes · lowest {money(Math.min(...ep.all.map((x) => x.price)))} · highest {money(Math.max(...ep.all.map((x) => x.price)))}{l.pack_size ? ` (${l.pack_size} only)` : ""}</div></div>}
        {ep.other?.length > 0 && <div className="small-muted" style={{ fontSize: 12 }}>Other sizes, not comparable: {ep.other.slice(0, 4).map((x) => `${money(x.price)} for ${x.pack || "?"} (${dmy(x.date)})`).join(", ")}</div>}
        {sell?.price > 0 && <div style={{ marginTop: 8, fontSize: 13, background: "#f1f5f9", borderRadius: 6, padding: "6px 8px" }}>BOM sell price: <b>{money(sell.price)}</b>{sell.date ? <small className="small-muted"> (set {dmy(sell.date)})</small> : ""}{sell.mrp > 0 ? <small className="small-muted"> · MRP {money(sell.mrp)}</small> : ""}
          {qb ? <div className="small-muted" style={{ fontSize: 12.5 }}>Total above is {qb.total > 0 ? `${(((qb.total - sell.price) / sell.price) * 100).toFixed(1)}% ${qb.total >= sell.price ? "above" : "below"}` : "—"} the BOM sell price{entered > 0 ? ` · your final price is ${(((entered - sell.price) / sell.price) * 100).toFixed(1)}% ${entered >= sell.price ? "above" : "below"} it` : ""}</div> : null}</div>}
        <div style={{ marginTop: 10, border: "2px solid #2563eb", borderRadius: 8, padding: "8px 10px" }}><label><b>4. Final price to quote, per piece (INR)</b><br /><input className="inp" autoComplete="off" style={{ width: 140, fontSize: 16 }} type="number" step="0.01" min="0" placeholder="type the price" value={draft.price ?? ""} onChange={(e) => setDraft({ price: e.target.value, cost })} /></label>
          {qb && <div className="small-muted" style={{ fontSize: 12.5 }}>Total above: {money(qb.total)} · <a href="#u" onClick={(e) => { e.preventDefault(); setDraft({ price: (Math.round(qb.total * 100) / 100).toFixed(2), cost }); }}>use it as the price</a>{entered > 0 ? ` · your price is ${(entered - qb.total >= 0 ? "+" : "")}${money(entered - qb.total)} vs total` : ""}</div>}</div>
        {low && <div style={{ color: "#b45309", fontSize: 12.5 }}>Below cost (before margin) + {MIN_MARKUP}% ({money(cost * (1 + MIN_MARKUP / 100))}). You can still approve.</div>}
        {cost && entered > 0 && <div className="small-muted" style={{ fontSize: 12.5 }}>{(((entered - cost) / cost) * 100).toFixed(1)}% above cost before margin · margin on price {(((entered - cost) / entered) * 100).toFixed(1)}%</div>}
      </div>
    </div>}
  </div>;
}

// ---------- new quote request (preparers and approvers) ----------
export function NewQuote({ d, onDone, edit }) {
  const empty = () => ({ product_name: "", approval_no: "", formula_code: "", description: "", pack_size: "", qty: "", packaging: [] });
  const er = edit?.r;
  const [f, setF] = useState(er ? { company_id: er.company_id || "", company_manual: !!er.company_manual, customer_name: er.customer_name || "", contact_person: er.contact_person || "", company_line: er.company_line || "", city: er.city || "", state: er.state || "", country: er.country || "", email: er.email || "", phone: er.phone || "", party_id: er.party_id || "", contact_id: er.contact_id || "", include_printed: !!er.include_printed, remarks: er.remarks || "", note_id: er.note_id || "" } : { company_id: d.companies.rows.find((c) => c.is_active)?.id || "", company_manual: false, customer_name: "", contact_person: "", company_line: "", city: "", state: "", country: "India", email: "", phone: "", party_id: "", contact_id: "", include_printed: false, remarks: "", note_id: d.terms.rows.find((t) => t.kind === "note" && t.default_on)?.id || "" });
  const [lines, setLines] = useState(edit ? edit.lines.map((l) => ({ product_name: l.product_name || "", approval_no: l.approval_no || "", formula_code: l.formula_code || "", description: l.description || "", pack_size: l.pack_size || "", qty: l.qty ?? "", packaging: l.packaging || [] })) : [empty()]); const [picked, setPicked] = useState(null); const [busy, setBusy] = useState(false);
  const terms = d.terms.rows.filter((t) => t.kind === "term" && t.is_active).sort((a, b) => a.sort - b.sort);
  const [sel, setSel] = useState(() => edit ? terms.filter((t) => (er.terms || []).includes(t.body)).map((t) => t.id) : terms.filter((t) => t.default_on).map((t) => t.id));
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const setLine = (i, v) => setLines((ls) => ls.map((l, j) => j === i ? { ...l, ...v } : l));
  const pickContact = (c) => setF((x) => ({ ...x, contact_id: c.zoho_id, party_id: c.party_id || "", customer_name: c.company_name || c.display_name, contact_person: c.display_name, company_line: c.company_name || "", city: c.city || "", state: c.state || "", country: c.country || "India", email: c.email || "", phone: c.phone || "" }));
  const toggleTerm = (t) => setSel((s) => { const on = s.includes(t.id); let n = on ? s.filter((x) => x !== t.id) : [...s, t.id]; if (!on && t.grp) n = n.filter((id) => id === t.id || terms.find((y) => y.id === id)?.grp !== t.grp); return n; });
  const setPrinted = (v) => {
    set("include_printed", v);
    const grp = terms.filter((t) => t.grp === "printed"); const want = grp.find((t) => v ? /^Printed packaging included/i.test(t.label) : /^Printed packaging not included/i.test(t.label));
    if (want) setSel((s) => [...s.filter((id) => !grp.some((g) => g.id === id)), want.id]);
    const note = d.terms.rows.find((t) => t.kind === "note" && (v ? /^Printed packaging included/i.test(t.label) : /^Printed packaging not included/i.test(t.label))); if (note) set("note_id", note.id);
  };
  const save = async () => {
    if (!f.customer_name.trim()) return toast("Please enter the customer.", "err");
    const bad = lines.findIndex((l) => !l.product_name.trim() || !Number(l.qty)); if (bad >= 0) return toast(`Line ${bad + 1}: product and quantity are needed.`, "err");
    setBusy(true);
    const note = d.terms.rows.find((t) => t.id === f.note_id);
    const body = { company_id: (!f.company_manual && companyFor(lines.map((l) => l.approval_no), d.companies.rows).company?.id) || f.company_id || null, company_manual: !!f.company_manual, party_id: f.party_id || null, contact_id: f.contact_id || null, customer_name: f.customer_name.trim(), contact_person: f.contact_person || null, company_line: f.company_line || null, city: f.city || null, state: f.state || null, country: f.country || null, email: f.email || null, phone: f.phone || null,
      include_printed: f.include_printed, note_id: f.note_id || null, note_text: note?.body || null, terms: termsFor(terms, f.include_printed, sel), remarks: f.remarks || null };
    if (edit) {
      const res = await supabase.rpc("zq_edit_request", { p_request: er.id, p_head: body, p_lines: lines.map((l) => ({ approval_no: l.approval_no, formula_code: l.formula_code, product_name: l.product_name.trim(), description: l.description, pack_size: l.pack_size, qty: Number(l.qty), packaging: l.packaging })) });
      setBusy(false); if (res.error) return toast(res.error.message, "err");
      toast("Request updated. The approver has been told."); d.reloadAll(); return onDone();
    }
    const { data, error } = await supabase.from("zq_requests").insert(body).select("id").single();
    if (error) { setBusy(false); return toast(error.message, "err"); }
    const ins = await supabase.from("zq_request_lines").insert(lines.map((l, i) => ({ request_id: data.id, line_no: i + 1, approval_no: l.approval_no || null, formula_code: l.formula_code || null, product_name: l.product_name.trim(), description: l.description || null, pack_size: l.pack_size || null, qty: Number(l.qty), packaging: l.packaging })));
    setBusy(false); if (ins.error) return toast(ins.error.message, "err");
    toast("Sent to the approver for price"); d.reloadAll(); onDone();
  };
  return <div style={{ maxWidth: 920 }}>
    <p className="small-muted">Fill in who the quote is for and what is needed. The price is set by the approver; you will not see the BOM cost.</p>
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,220px),1fr))", gap: 10 }}>
      <CompanyField companies={d.companies.rows} approvals={lines.map((l) => l.approval_no)} value={f.company_id} manual={f.company_manual} onChange={(id, m) => setF((x) => ({ ...x, company_id: id, company_manual: m }))} />
      <Field label="Find the customer (from Zoho history)"><ContactPicker contacts={d.contacts} onPick={pickContact} /></Field>
      <Field label="Customer / company *"><input className="inp" autoComplete="off" value={f.customer_name} onChange={(e) => set("customer_name", e.target.value)} /></Field>
      <Field label="Contact person (“To,”)"><input className="inp" autoComplete="off" value={f.contact_person} onChange={(e) => set("contact_person", e.target.value)} /></Field>
      <Field label="Company line (e.g. M/s …)"><input className="inp" autoComplete="off" value={f.company_line} onChange={(e) => set("company_line", e.target.value)} /></Field>
      <Field label="City"><input className="inp" autoComplete="off" value={f.city} onChange={(e) => set("city", e.target.value)} /></Field>
      <Field label="State"><input className="inp" autoComplete="off" value={f.state} onChange={(e) => set("state", e.target.value)} /></Field>
      <Field label="Country"><input className="inp" autoComplete="off" value={f.country} onChange={(e) => set("country", e.target.value)} /></Field>
      <Field label="Email"><input className="inp" autoComplete="off" value={f.email} onChange={(e) => set("email", e.target.value)} /></Field>
      <Field label="Phone"><input className="inp" autoComplete="off" value={f.phone} onChange={(e) => set("phone", e.target.value)} /></Field>
    </div>
    <h4 style={{ margin: "16px 0 6px" }}>Products</h4>
    {lines.map((l, i) => <LineForm key={i} d={d} l={l} n={i + 1} set={(v) => setLine(i, v)} remove={lines.length > 1 ? () => setLines((ls) => ls.filter((_, j) => j !== i)) : null} printed={f.include_printed} />)}
    <button className="btn-ghost" onClick={() => setLines((ls) => [...ls, empty()])}>＋ Add another product</button>
    <h4 style={{ margin: "16px 0 6px" }}>Packaging and terms</h4>
    <label style={{ display: "block", marginBottom: 6 }}><input type="checkbox" checked={f.include_printed} onChange={(e) => setPrinted(e.target.checked)} /> Exception: include the <b>printed</b> packaging (cartons, labels) in this quote’s price</label>
    <Field label="Note under the table"><select className="inp" value={f.note_id} onChange={(e) => set("note_id", e.target.value)}><option value="">No note</option>{d.terms.rows.filter((t) => t.kind === "note").sort((a, b) => a.sort - b.sort).map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}</select></Field>
    <details><summary>Terms &amp; Conditions printed ({sel.length} chosen)</summary>{terms.map((t) => <label key={t.id} style={{ display: "block", fontSize: 13, margin: "3px 0" }}><input type="checkbox" checked={sel.includes(t.id)} onChange={() => toggleTerm(t)} /> {t.label}<small className="small-muted"> — {t.body.slice(0, 90)}…</small></label>)}</details>
    <Field label="Remarks for the approver (not on the quote)"><textarea className="inp" rows="2" value={f.remarks} onChange={(e) => set("remarks", e.target.value)} /></Field>
    <button className="btn-primary" disabled={busy} onClick={save}>{busy ? "Saving…" : edit ? "Save changes" : "Send to approver for price"}</button>
  </div>;
}

function ContactPicker({ contacts, onPick }) {
  const [q, setQ] = useState(""); const hits = q.length < 2 ? [] : contacts.filter((c) => `${c.display_name} ${c.company_name || ""} ${c.email || ""} ${c.phone || ""}`.toLowerCase().includes(q.toLowerCase())).slice(0, 8);
  return <div style={{ position: "relative" }}><input className="inp" autoComplete="off" placeholder="Type a name, company, email or phone…" value={q} onChange={(e) => setQ(e.target.value)} />
    {hits.length > 0 && <div style={{ position: "absolute", zIndex: 5, background: "#fff", border: "1px solid #cbd5e1", borderRadius: 6, width: "100%", maxHeight: 240, overflow: "auto" }}>
      {hits.map((c) => <div key={c.zoho_id} style={{ padding: "6px 8px", cursor: "pointer", fontSize: 13 }} onClick={() => { onPick(c); setQ(""); }}><b>{c.display_name}</b>{c.company_name ? ` · ${c.company_name}` : ""}<small className="small-muted"> {c.city || ""} {c.party_id ? "· existing party" : ""}</small></div>)}</div>}</div>;
}

function LineForm({ d, l, n, set, remove, printed }) {
  const [aq, setAq] = useState(""); const [pq, setPq] = useState(""); const ix = useProductMaster();
  const cat = d.catalog || { approvals: [], formulas: [], packing: [] };
  const fByCode = useMemo(() => Object.fromEntries(cat.formulas.map((x) => [x.code, x])), [cat.formulas]);
  const pById = useMemo(() => Object.fromEntries(cat.packing.map((x) => [x.id, x])), [cat.packing]);
  const apHits = aq.length < 2 ? [] : cat.approvals.filter((a) => `${a.no} ${a.cosmetic || ""} ${a.products || ""}`.toLowerCase().includes(aq.toLowerCase())).slice(0, 8);
  const pHits = pq.length < 2 ? [] : cat.packing.filter((x) => `${x.name} ${x.category || ""}`.toLowerCase().includes(pq.toLowerCase())).slice(0, 8);
  const packFrom = (code) => { const fm = fByCode[code]; const pcs = Number(fm?.pcs) || 1; return (fm?.pack || []).map((p) => ({ id: p.id, name: pById[p.id]?.name || p.id, category: pById[p.id]?.category || "", qty_pc: Math.round((p.qty / pcs) * 10000) / 10000 })); };
  const tagsOf = (a) => (a?.tagged || []);
  // One linked formula, or exactly one tagged formula: use it. Several tagged formulas (e.g. every NANO-50 sunscreen under RVH-15): the preparer picks which one below.
  const useApproval = (a) => { const only = a.formula || (tagsOf(a).length === 1 ? tagsOf(a)[0].code : ""); set({ approval_no: a.no, formula_code: only, product_name: l.product_name || a.cosmetic || a.products || "", description: a.ingredients || l.description, packaging: only ? packFrom(only) : l.packaging }); setAq(""); };
  // Common product master: choosing the product fills the name, formula, approval number, pack size, ingredients and packaging. The name can be changed afterwards for a new brand on the same formula.
  const pickBom = (x) => { const no = oneApproval(x), a = no && cat.approvals.find((y) => y.no.replace(/[^A-Za-z0-9]/g, "").toUpperCase() === no.replace(/[^A-Za-z0-9]/g, "").toUpperCase()); set({ product_name: x.base, formula_code: x.code, approval_no: a ? a.no : no, pack_size: x.pack || l.pack_size, description: a?.ingredients || "", packaging: packFrom(x.code) }); };
  const ap = cat.approvals.find((a) => a.no === l.approval_no);
  return <div style={{ border: "1px solid #e2e8f0", borderRadius: 8, padding: 10, marginBottom: 10 }}>
    <div style={{ display: "flex", justifyContent: "space-between" }}><b>Product {n}</b>{remove && <button className="btn-ghost sm" onClick={remove}>Remove</button>}</div>
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,230px),1fr))", gap: 10 }}>
      <Field label="Product name on the quote *"><ProductPick ix={ix} cls="inp" value={l.product_name} pack={l.pack_size} code={l.formula_code || null} onType={(v) => set({ product_name: v })} onPick={pickBom} onClear={() => set({ formula_code: "" })} /></Field>
      <Field label="Approval number (search)"><div style={{ position: "relative" }}><input className="inp" autoComplete="off" placeholder={l.approval_no || "Type approval no. or product…"} value={aq} onChange={(e) => setAq(e.target.value)} />
        {apHits.length > 0 && <div style={{ position: "absolute", zIndex: 5, background: "#fff", border: "1px solid #cbd5e1", borderRadius: 6, width: "100%", maxHeight: 220, overflow: "auto" }}>{apHits.map((a) => <div key={a.no} style={{ padding: "5px 8px", cursor: "pointer", fontSize: 13 }} onClick={() => useApproval(a)}><b>{a.no}</b> {a.cosmetic || a.products} {!a.formula && !tagsOf(a).length && <small style={{ color: "#b45309" }}> · no formula in BOM</small>}{!a.formula && tagsOf(a).length > 0 && <small style={{ color: "#047857" }}> · {tagsOf(a).length} formula{tagsOf(a).length > 1 ? "s" : ""} in BOM</small>}</div>)}</div>}</div>
        {l.approval_no && <small className="small-muted">{l.approval_no}{ap && !ap.formula && !tagsOf(ap).length ? " — no formula in the BOM. Create it in the BOM app (Approved), then the price can be worked out." : ""}</small>}
        {ap && !ap.formula && tagsOf(ap).length > 1 && <div style={{ marginTop: 6 }}><small className="small-muted">{ap.no} is on {tagsOf(ap).length} formulas in the BOM. Which one is this quote for?</small>
          <select className="inp" value={l.formula_code || ""} onChange={(e) => { const x = tagsOf(ap).find((t) => t.code === e.target.value); if (x) set({ formula_code: x.code, product_name: l.product_name || x.name, packaging: packFrom(x.code) }); }}><option value="">Choose the formula…</option>{tagsOf(ap).map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}</select></div>}</Field>
      <Field label="Pack size"><input className="inp" autoComplete="off" value={l.pack_size} onChange={(e) => set({ pack_size: e.target.value })} placeholder="e.g. 50g, 100ml" /></Field>
      <Field label="Quantity (pcs) *"><input className="inp" autoComplete="off" type="number" min="1" value={l.qty} onChange={(e) => set({ qty: e.target.value })} /></Field>
    </div>
    <Field label="Ingredients / description (printed in grey under the name)"><textarea className="inp" rows="2" value={l.description} onChange={(e) => set({ description: e.target.value })} /></Field>
    <div><b style={{ fontSize: 13 }}>Packaging used for this quote</b>
      {(l.packaging || []).map((p, i) => <div key={i} style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13, margin: "3px 0" }}><span style={{ flex: 1 }}>{p.name} <small className="small-muted">{p.category}{isPrinted(p.category) ? (printed ? " · printed, included" : " · printed, left out of the price") : ""}</small></span>
        <input className="inp" autoComplete="off" style={{ width: 70 }} type="number" step="0.01" value={p.qty_pc} onChange={(e) => set({ packaging: l.packaging.map((x, j) => j === i ? { ...x, qty_pc: e.target.value } : x) })} title="Quantity per piece" /><button className="btn-ghost sm" onClick={() => set({ packaging: l.packaging.filter((_, j) => j !== i) })}>×</button></div>)}
      <div style={{ position: "relative", maxWidth: 360 }}><input className="inp" autoComplete="off" placeholder="Change or add packaging: type a bottle, tube, jar, pump…" value={pq} onChange={(e) => setPq(e.target.value)} />
        {pHits.length > 0 && <div style={{ position: "absolute", zIndex: 5, background: "#fff", border: "1px solid #cbd5e1", borderRadius: 6, width: "100%", maxHeight: 220, overflow: "auto" }}>{pHits.map((x) => <div key={x.id} style={{ padding: "5px 8px", cursor: "pointer", fontSize: 13 }} onClick={() => { set({ packaging: [...(l.packaging || []), { id: x.id, name: x.name, category: x.category || "", qty_pc: 1 }] }); setPq(""); }}>{x.name} <small className="small-muted">{x.category}</small></div>)}</div>}</div>
    </div>
  </div>;
}

// ---------- settings: company details and terms ----------
export function QuoteSettings({ d }) {
  const [edit, setEdit] = useState(null);
  const saveCo = async () => { const b = { name: edit.name.trim(), address: edit.address || null, gstin: edit.gstin || null, phone: edit.phone || null, email: edit.email || null, dl_no: edit.dl_no || null, bank_text: edit.bank_text || null, upi: edit.upi || null, is_active: edit.is_active !== false }; if (!b.name) return toast("Company name is needed", "err");
    const q = edit.id ? supabase.from("zq_companies").update(b).eq("id", edit.id) : supabase.from("zq_companies").insert({ ...b, sort: d.companies.rows.length + 1 }); const { error } = await q; if (error) return toast(error.message, "err"); toast("Saved"); setEdit(null); d.companies.reload(); };
  const toggleTerm = async (t, field) => { const { error } = await supabase.from("zq_terms").update({ [field]: !t[field] }).eq("id", t.id); if (error) toast(error.message, "err"); else d.terms.reload(); };
  return <div style={{ maxWidth: 820 }}>
    <h4>Companies that issue quotes</h4>
    <table className="tbl"><thead><tr><th>Name</th><th>Address</th><th>GSTIN</th><th /></tr></thead><tbody>{d.companies.rows.map((c) => <tr key={c.id}><td>{c.name}{!c.is_active && <small className="small-muted"> (off)</small>}</td><td>{c.address}</td><td>{c.gstin}{!c.bank_text && <small style={{ display: "block", color: "#b45309" }}>⚠ No bank details yet</small>}</td><td>{d.isOwner && <button className="btn-ghost sm" onClick={() => setEdit(c)}>Edit</button>}</td></tr>)}</tbody></table>
    {d.isOwner && <p><button className="btn-primary sm" onClick={() => setEdit({ name: "", address: "", gstin: "" })}>＋ Add a company (e.g. Velite Pharmaceuticals)</button></p>}
    <h4 style={{ marginTop: 18 }}>Terms &amp; Conditions and notes</h4>
    <div className="small-muted">Tick which terms are on by default for new quotes. People preparing a quote can still change them for that quote.</div>
    <table className="tbl"><thead><tr><th>Kind</th><th>Name</th><th>On by default</th><th>In use</th></tr></thead><tbody>{[...d.terms.rows].sort((a, b) => a.kind.localeCompare(b.kind) || a.sort - b.sort).map((t) => <tr key={t.id}><td>{t.kind === "note" ? "Note" : "Term"}</td><td>{t.label}<small className="small-muted" style={{ display: "block" }}>{t.body.slice(0, 120)}</small></td>
      <td><input type="checkbox" disabled={!d.isApprover} checked={t.default_on} onChange={() => toggleTerm(t, "default_on")} /></td><td><input type="checkbox" disabled={!d.isApprover} checked={t.is_active} onChange={() => toggleTerm(t, "is_active")} /></td></tr>)}</tbody></table>
    {edit && <Modal title={edit.id ? "Edit company" : "Add a company"} onClose={() => setEdit(null)} actions={<><button className="btn-ghost" onClick={() => setEdit(null)}>Cancel</button><button className="btn-primary" onClick={saveCo}>Save</button></>}>
      <Field label="Company name"><input className="inp" autoComplete="off" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
      <Field label="Address (as printed on the quote)"><textarea className="inp" rows="3" value={edit.address || ""} onChange={(e) => setEdit({ ...edit, address: e.target.value })} /></Field>
      <Field label="GSTIN"><input className="inp" autoComplete="off" value={edit.gstin || ""} onChange={(e) => setEdit({ ...edit, gstin: e.target.value })} /></Field>
      <Field label="Phone"><input className="inp" autoComplete="off" value={edit.phone || ""} onChange={(e) => setEdit({ ...edit, phone: e.target.value })} /></Field>
      <Field label="Email"><input className="inp" autoComplete="off" value={edit.email || ""} onChange={(e) => setEdit({ ...edit, email: e.target.value })} /></Field>
      <Field label="D.L. No."><input className="inp" autoComplete="off" value={edit.dl_no || ""} onChange={(e) => setEdit({ ...edit, dl_no: e.target.value })} /></Field>
      <Field label="Bank details (printed on the proforma invoice)" hint="Bank, branch, account number and IFSC in one line."><textarea className="inp" rows="2" value={edit.bank_text || ""} onChange={(e) => setEdit({ ...edit, bank_text: e.target.value })} /></Field>
      <Field label="UPI"><input className="inp" autoComplete="off" value={edit.upi || ""} onChange={(e) => setEdit({ ...edit, upi: e.target.value })} /></Field>
      {edit.id && <label><input type="checkbox" checked={edit.is_active !== false} onChange={(e) => setEdit({ ...edit, is_active: e.target.checked })} /> In use</label>}
    </Modal>}
  </div>;
}


const b64 = (file) => new Promise((ok, no) => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result).split(",")[1]); fr.onerror = () => no(new Error("Could not read the file")); fr.readAsDataURL(file); });
const EMAIL_RE = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;
const parseMails = (s) => { const p = String(s || "").split(/[,;\s]+/).map((x) => x.trim().toLowerCase()).filter(Boolean); return { list: [...new Set(p.filter((x) => EMAIL_RE.test(x)))], bad: p.filter((x) => !EMAIL_RE.test(x)) }; };

// Email the approved quote: the PDF is made here, and packaging pictures can be added. Nothing is sent until Send is pressed.
function MailQuote({ r, company, makePdf, already, followup, onClose, onDone, onFail }) {
  const [ask, dialog] = useConfirm();
  const cname = company?.name || "Velite";
  const [to, setTo] = useState(r.email || ""); const [cc, setCc] = useState("");
  const [subject, setSubject] = useState(followup ? `Following up: Quotation ${r.quote_no} from ${cname}` : `Quotation ${r.quote_no} from ${cname}`);
  const [body, setBody] = useState(followup ? `Dear ${r.contact_person || "Sir / Madam"},\n\nWe shared our quotation ${r.quote_no} with you${r.sent_at ? ` on ${dmy(r.sent_at)}` : ""}. We would like to know if you have had a chance to look at it and whether you need any clarification or change.\n\nThe quote is attached again for your convenience.\n\nRegards,\n${cname}` : `Dear ${r.contact_person || "Sir / Madam"},\n\nThank you for your enquiry. Please find attached our quotation ${r.quote_no}${r.valid_days ? `, valid for ${r.valid_days} days` : ""}.\n\nKindly go through the rates and terms. Please write to us if you need any change.\n\nRegards,\n${cname}`);
  const [files, setFiles] = useState([]); const [busy, setBusy] = useState(false);
  const wantsImage = /image/i.test(r.note_text || "");
  const pick = (e) => { const f = [...e.target.files]; e.target.value = ""; setFiles((x) => [...x, ...f].slice(0, 5)); };
  const send = async () => {
    const t = parseMails(to), c = parseMails(cc);
    if (!t.list.length) { toast("Enter the party's email address", "err"); return; }
    if (t.bad.length || c.bad.length) { toast(`These do not look like email addresses: ${[...t.bad, ...c.bad].join(", ")}`, "err"); return; }
    if (wantsImage && !files.length && !(await ask({ title: "No picture attached", body: "The note on this quote mentions an image, but no picture is attached. Send without it?", okText: "Send anyway" }))) return;
    if (!(await ask({ title: already ? "Email it AGAIN?" : "Email the quote now?", body: `${already ? "This quote was already emailed. " : ""}To: ${t.list.join(", ")}\nVelite is copied automatically.\nAn email cannot be taken back once sent.`, okText: "Send" }))) return;
    setBusy(true);
    try {
      const doc = await makePdf(); const pdf = doc.output("datauristring").split(",")[1];
      const attachments = [{ name: `${r.quote_no}.pdf`, content: pdf }];
      for (const f of files) attachments.push({ name: f.name, content: await b64(f) });
      const { error } = await supabase.functions.invoke("zq-send-mail", { body: { request_id: r.id, to: t.list, cc: c.list, subject, body, attachments, force: already } });
      if (error) { let msg = error.message; try { const j = await error.context.json(); if (j?.error) msg = j.error; } catch { /* keep generic */ } toast(msg, "err"); onFail(); setBusy(false); return; }
      toast("Quote emailed"); onDone();
    } catch (e) { toast(e.message || "Could not send", "err"); setBusy(false); }
  };
  return <Modal wide title={`${followup ? "Reminder for" : "Email"} ${r.quote_no} · ${r.customer_name}`} onClose={onClose}
    actions={<><button className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" onClick={send} disabled={busy}>{busy ? "Sending…" : "✉ Send"}</button></>}>
    {dialog}
    <div className="small-muted" style={{ marginBottom: 8 }}>This is what the party will receive, with the quote PDF attached. Nothing is sent until you press Send. It leaves from thirdparty@velite.in; replies come back there.</div>
    <Field label="To" hint="Add more with commas."><input className="inp" autoComplete="off" value={to} onChange={(e) => setTo(e.target.value)} placeholder="party@example.com" /></Field>
    <Field label="Copy" hint="velite@velite.in is always copied."><input className="inp" autoComplete="off" value={cc} onChange={(e) => setCc(e.target.value)} /></Field>
    <Field label="Subject"><input className="inp" autoComplete="off" value={subject} onChange={(e) => setSubject(e.target.value)} /></Field>
    <Field label="Message"><textarea className="inp" rows={9} value={body} onChange={(e) => setBody(e.target.value)} /></Field>
    <div className="form-label">Attachments</div>
    <div style={{ fontSize: 13 }}>📄 {r.quote_no}.pdf <small className="small-muted">(made automatically)</small></div>
    {files.map((f, i) => <div key={i} style={{ fontSize: 13 }}>📎 {f.name} <small className="small-muted">{Math.round(f.size / 1024)} KB</small> <button className="btn-ghost sm" onClick={() => setFiles((x) => x.filter((_, j) => j !== i))}>remove</button></div>)}
    <label className="btn-ghost sm" style={{ display: "inline-block", marginTop: 6, cursor: "pointer" }}>＋ Add a packaging picture or PDF<input type="file" accept="image/png,image/jpeg,image/webp,application/pdf" multiple style={{ display: "none" }} onChange={pick} /></label>
    {wantsImage && !files.length && <div className="small-muted" style={{ color: "#b45309", marginTop: 4 }}>⚠ The note on this quote refers to an image. Add the packaging picture.</div>}
  </Modal>;
}


// After the party accepts: make them a client in Third-Party Orders and start draft orders from the accepted lines.
function ClientPanel({ d, r, lines, done, busy }) {
  const open = lines.filter((l) => !l.order_id); const [sel, setSel] = useState(() => open.map((l) => l.id));
  const party = r.party_id ? d.tpoParties?.rows?.find((p) => p.id === r.party_id) : null;
  if (!d.canTpo) return <div className="small-muted" style={{ margin: "8px 0" }}>The party accepted. Someone with Third-Party Orders access can add them as a client and start the order.</div>;
  const go = () => done(supabase.rpc("zq_create_party_and_orders", { p_request: r.id, p_lines: sel }).then(({ data, error }) => {
    if (error) { toast(error.message, "err"); return; }
    toast(`${data.linked_existing ? "Linked to the existing party " : data.orders || !r.party_id ? "Client ready: " : ""}${data.party_name}${data.orders ? ` · ${data.orders} draft order${data.orders > 1 ? "s" : ""} created` : ""}`);
    d.tpoParties?.reload?.(); d.tpoOrders?.reload?.();
  }));
  return <div style={{ border: "1px solid #bbf7d0", background: "#f0fdf4", borderRadius: 8, padding: "10px 12px", margin: "10px 0" }}>
    <b>🤝 Make them a client</b>
    <div className="small-muted" style={{ margin: "4px 0 6px" }}>{party ? `✔ Client in Third-Party Orders: ${party.name}.` : r.party_id ? "✔ Already linked to a client." : `${r.customer_name} is not a client in Third-Party Orders yet. Pressing the button adds them (or links the same name if it exists).`}</div>
    {lines.map((l) => <label key={l.id} style={{ display: "block", fontSize: 13 }}><input type="checkbox" disabled={!!l.order_id} checked={!l.order_id && sel.includes(l.id)} onChange={(e) => setSel((x) => e.target.checked ? [...x, l.id] : x.filter((i) => i !== l.id))} /> {l.product_name}{l.pack_size ? ` · ${l.pack_size}` : ""} · {Number(l.qty || 0).toLocaleString("en-IN")} pcs {l.order_id && <b style={{ color: "#15803d" }}>· draft order created</b>}</label>)}
    <div className="small-muted" style={{ margin: "4px 0" }}>Each ticked line becomes a draft order (brand, pack, quantity, approval number and value from this quote). Open it in Third-Party Orders to complete the details.</div>
    <button className="btn-primary" disabled={busy || (!sel.length && !!r.party_id)} onClick={go}>{sel.length ? `Add as client and create ${sel.length} draft order${sel.length > 1 ? "s" : ""}` : r.party_id ? "Nothing to create" : "Add as client only"}</button>
  </div>;
}
