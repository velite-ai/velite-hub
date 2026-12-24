import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "../supabase";
import { toast } from "../lib/data";
import { fmtDateTime } from "../lib/dates";
import { openSentFile } from "./SentDocuments";
import { docLabel } from "../lib/sentDocs";
import { Field, Modal, useConfirm } from "./ui";
import { withPart } from "../lib/dispatchBill";
import { dispatchMail, dispatchGaps, parseEmails, whatsappPreview, whatsappDocPreview, mobile10 } from "../lib/dispatchMail";

// "Send to party": preview the dispatch email, send it, and keep a log on the order. Uses the saved order (save first if you just changed the dispatch details).
export default function TpSendToParty({ row, partyEmail, partyPhone, compact, gaps: ownGaps, parts, onSent }) {
  const col = row.entry_id ? "entry_id" : "order_id"; // a consignment (bill) or one order
  const [log, setLog] = useState([]); const [wlog, setWlog] = useState([]); const [open, setOpen] = useState(false); const [wopen, setWopen] = useState(false); const [ask, dialog] = useConfirm();
  const load = useCallback(async () => {
    const { data } = await supabase.from("tpo_dispatch_mails").select("id, to_addrs, cc_addrs, subject, body, status, error, sent_by_name, sent_at, attachments").eq(col, row.id).order("sent_at", { ascending: false });
    setLog(data || []);
    const w = await supabase.from("tpo_wa_messages").select("id, phone, status, sent_by_name, created_at").eq(col, row.id).eq("direction", "out").order("created_at", { ascending: false });
    setWlog(w.data || []);
  }, [row.id, col]);
  useEffect(() => { load(); }, [load]);
  const gaps = ownGaps || dispatchGaps(row); const noInvoiceFile = !row.invoice_path; const sent = log.filter((m) => m.status === "sent");
  const to0 = row.email_address || partyEmail || "";
  return (
    <>
      {!compact && <h4 className="tp-h">Send to party</h4>}
      <div className="qc-filters" style={{ flexWrap: "wrap", gap: 8 }}>
        <button type="button" className="btn-primary sm" onClick={() => setOpen(true)} disabled={gaps.length > 0 || noInvoiceFile}>{compact ? "✉ Email…" : "✉ Send dispatch details by email…"}</button>
        <button type="button" className="btn-primary sm" style={{ background: "#16a34a", borderColor: "#16a34a" }} onClick={() => setWopen(true)} disabled={gaps.length > 0}>{compact ? "💬 WhatsApp…" : "💬 Send on WhatsApp…"}</button>
        {gaps.length > 0 && <span className="small-muted" style={compact ? { color: "#b45309" } : undefined}>{compact ? "To send" : "Save first"}: {gaps.join(", ")}.</span>}
        {gaps.length === 0 && noInvoiceFile && <span className="small-muted" style={{ color: "#b45309" }}>Upload the invoice PDF to enable the email (it is sent as an attachment).</span>}
        {gaps.length === 0 && !to0.trim() && <span className="small-muted" style={{ color: "#b45309" }}>⚠ No email address on this order or party. You can type one in the preview.</span>}
        {sent.length > 0 && <span className="small-muted" style={{ color: "#15803d", fontWeight: 700 }}>✔ Sent {fmtDateTime(sent[0].sent_at)}</span>}
      </div>
      {log.length > 0 && <div style={{ marginTop: 6 }}>{log.map((m) => <div key={m.id} className="small-muted" style={{ padding: "2px 0" }} title={m.error || m.subject}>
        {m.status === "sent" ? "✔" : "✖"} {fmtDateTime(m.sent_at)} · {m.sent_by_name || "—"} · to {m.to_addrs.join(", ")}{(m.attachments || []).length > 0 && <> · {m.attachments.map((a, i) => a.path ? <button key={i} type="button" className="link-btn" title={a.name} onClick={() => openSentFile(a.path)}>📎 {docLabel(a.kind)}</button> : <span key={i}>📎 {docLabel(a.kind)} </span>)}</>}{m.status === "failed" && <b style={{ color: "#b91c1c" }}> · not sent: {m.error}</b>}</div>)}</div>}
      {wlog.length > 0 && <div style={{ marginTop: 6 }}>{wlog.map((m) => <div key={m.id} className="small-muted" style={{ padding: "2px 0" }}>💬 ✔ {fmtDateTime(m.created_at)} · {m.sent_by_name || "—"} · WhatsApp to {m.phone}</div>)}</div>}
      {wopen && <WaPreview row={row} parts={parts} phone0={mobile10(row.contact_no) || mobile10(partyPhone)} alreadySent={wlog.length > 0} ask={ask} onClose={() => setWopen(false)} onDone={() => { setWopen(false); load(); onSent?.(); }} />}
      {open && <Preview row={row} parts={parts} to0={to0} partyHasEmail={!!partyEmail} alreadySent={sent.length > 0} ask={ask} onClose={() => setOpen(false)} onDone={() => { setOpen(false); load(); onSent?.(); }} onFail={load} />}
      {dialog}
    </>
  );
}

const looksPart = (parts) => (parts || []).some((p) => p?.suggested);
const PartTick = ({ parts, on, set }) => (parts || []).some(Boolean) ? <label style={{ display: "block", margin: "6px 0", fontSize: 14 }}><input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} /> Tell the party that this is a <b>part consignment</b></label> : null;

function Preview({ row: plain, parts, to0, alreadySent, ask, onClose, onDone, onFail, partyHasEmail }) {
  const [part, setPart] = useState(looksPart(parts)); const row = useMemo(() => (part ? withPart(plain, parts) : plain), [plain, parts, part]);
  const base = useMemo(() => dispatchMail(row), [row]);
  const tickPart = (v) => { setPart(v); const m = dispatchMail(v ? withPart(plain, parts) : plain); setSubject(m.subject); setBody(m.body); };
  const [to, setTo] = useState(to0); const [cc, setCc] = useState(""); const [subject, setSubject] = useState(base.subject); const [body, setBody] = useState(base.body); const [busy, setBusy] = useState(false); const [withBilty, setWithBilty] = useState(!!plain.bilty_path);
  const send = async () => {
    const t = parseEmails(to), c = parseEmails(cc);
    if (!t.list.length) { toast("Enter the party's email address", "err"); return; }
    if (t.bad.length || c.bad.length) { toast(`These do not look like email addresses: ${[...t.bad, ...c.bad].join(", ")}`, "err"); return; }
    if (!(await ask({ title: alreadySent ? "Send it AGAIN?" : "Send the email now?", body: `${alreadySent ? "A dispatch email for this order was already sent. " : ""}To: ${t.list.join(", ")}\nvelite@velite.in and thirdparty@velite.in are copied automatically.\nAn email cannot be taken back once sent.`, okText: "Send" }))) return;
    setBusy(true);
    const { error } = await supabase.functions.invoke("tpo-dispatch-mail", { body: { ...(row.entry_id ? { entry_id: row.id } : { order_id: row.id }), to: t.list, cc: c.list, subject, body, force: alreadySent, attach: { invoice: true, bilty: withBilty && !!row.bilty_path } } });
    setBusy(false);
    if (error) { let msg = error.message; try { const j = await error.context.json(); if (j?.error) msg = j.error; } catch { /* keep generic */ } toast(msg, "err"); onFail(); return; }
    // the party has no email in the master yet: keep the one just used
    if (row.party_id && t.list[0]) supabase.rpc("tpo_party_update", { p_party: row.party_id, p_changes: { email: partyHasEmail ? "" : t.list[0] }, p_order: row.id });
    toast("Email sent"); onDone();
  };
  return (
    <Modal wide title={`Send to party · ${row.company_name}`} onClose={onClose}
      actions={<><button className="btn-ghost" onClick={() => { setSubject(base.subject); setBody(base.body); }} style={{ marginRight: "auto" }}>↺ Write the text again</button><button className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" onClick={send} disabled={busy}>{busy ? "Sending…" : "✉ Send"}</button></>}>
      <div className="small-muted" style={{ marginBottom: 8 }}>This is exactly what the party will receive. Nothing is sent until you press Send. It leaves from thirdparty@velite.in; replies come back there.</div>
      <div className="form-grid">
        <Field label="To" hint="Party's email from the order or Parties; add more with commas."><input className="form-inp" value={to} onChange={(e) => setTo(e.target.value)} placeholder="party@example.com" /></Field>
        <Field label="Copy" hint="velite@velite.in and thirdparty@velite.in are always copied."><input className="form-inp" value={cc} onChange={(e) => setCc(e.target.value)} /></Field>
      </div>
      <div style={{ border: "1px solid #e2e8f0", borderRadius: 8, padding: "8px 10px", margin: "8px 0", fontSize: 14 }}>
        <b>Attachments</b>
        <div>☑ Invoice PDF (always sent)</div>
        {row.bilty_path ? <label style={{ display: "block" }}><input type="checkbox" checked={withBilty} onChange={(e) => setWithBilty(e.target.checked)} /> Bilty / LR copy</label>
          : <div className="small-muted" style={{ color: row.lr_no ? "#b45309" : undefined }}>{row.lr_no ? "⚠ No bilty file uploaded for LR " + row.lr_no + ": it will not be attached." : "No bilty file uploaded."}</div>}
      </div>
      <PartTick parts={parts} on={part} set={tickPart} />
      <Field label="Subject"><input className="form-inp" value={subject} onChange={(e) => setSubject(e.target.value)} /></Field>
      <Field label="Message (written automatically, change it if you like)"><textarea className="form-inp" rows={13} value={body} onChange={(e) => setBody(e.target.value)} /></Field>
    </Modal>
  );
}

function WaPreview({ row: plain, parts, phone0, alreadySent, ask, onClose, onDone }) {
  const [phone, setPhone] = useState(phone0); const [busy, setBusy] = useState(false); const [withBilty, setWithBilty] = useState(!!plain.bilty_path);
  const [part, setPart] = useState(looksPart(parts)); const row = useMemo(() => (part ? withPart(plain, parts) : plain), [plain, parts, part]);
  const docs = !!row.invoice_path; const text = useMemo(() => docs ? whatsappDocPreview(row, "Invoice") : whatsappPreview(row), [row, docs]);
  const send = async () => {
    const d = mobile10(phone);
    if (d.length !== 10) { toast("Enter a 10 digit mobile number", "err"); return; }
    if (!(await ask({ title: alreadySent ? "Send it AGAIN on WhatsApp?" : "Send on WhatsApp now?", body: `${alreadySent ? "A WhatsApp message for this order was already sent. " : ""}To: +91 ${d}\nA message cannot be taken back once sent.`, okText: "Send" }))) return;
    setBusy(true);
    const { error } = await supabase.functions.invoke("tpo-wa-send", { body: { ...(row.entry_id ? { entry_id: row.id } : { order_id: row.id }), to: d, force: alreadySent, bilty: withBilty, part } });
    setBusy(false);
    if (error) { let msg = error.message; try { const j = await error.context.json(); if (j?.error) msg = j.error; } catch { /* keep generic */ } toast(msg, "err"); return; }
    toast(docs ? (withBilty && row.bilty_path ? "WhatsApp sent: invoice, then bilty" : "WhatsApp sent with the invoice") : "WhatsApp message sent"); onDone();
  };
  return (
    <Modal title={`WhatsApp to party · ${row.company_name}`} onClose={onClose}
      actions={<><button className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" onClick={send} disabled={busy}>{busy ? "Sending…" : "💬 Send"}</button></>}>
      <div className="small-muted" style={{ marginBottom: 8 }}>This is the approved Velite message the party will receive. Nothing is sent until you press Send. It goes from the Velite blue-tick number; the party's reply shows under "Party replies".</div>
      <Field label="Party's mobile number (10 digits)" hint="From the order's contact number, else the party. Change it if needed."><input className="form-inp" inputMode="numeric" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="98765 43210" /></Field>
      {docs && <div style={{ border: "1px solid #e2e8f0", borderRadius: 8, padding: "8px 10px", margin: "8px 0", fontSize: 14 }}>
        <b>Documents</b> <span className="small-muted">(two WhatsApp messages: the invoice first, then the bilty)</span>
        <div>☑ Invoice PDF</div>
        {row.bilty_path ? <label style={{ display: "block" }}><input type="checkbox" checked={withBilty} onChange={(e) => setWithBilty(e.target.checked)} /> Bilty / LR copy</label> : <div className="small-muted">No bilty file uploaded.</div>}
      </div>}
      <PartTick parts={parts} on={part} set={setPart} />
      <div className="form-label">Message{docs ? " (the bilty message says “Bilty / LR copy” instead of “Invoice”)" : ""}</div>
      <div style={{ whiteSpace: "pre-wrap", background: "#dcf8c6", borderRadius: 10, padding: "10px 12px", fontSize: 14, lineHeight: 1.45, color: "#111", border: "1px solid #bfe3a8" }}>{text}</div>
    </Modal>
  );
}
