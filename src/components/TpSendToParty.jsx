import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "../supabase";
import { toast } from "../lib/data";
import { fmtDateTime } from "../lib/dates";
import { Field, Modal, useConfirm } from "./ui";
import { dispatchMail, dispatchGaps, parseEmails } from "../lib/dispatchMail";

// "Send to party": preview the dispatch email, send it, and keep a log on the order. Uses the saved order (save first if you just changed the dispatch details).
export default function TpSendToParty({ row, partyEmail }) {
  const [log, setLog] = useState([]); const [open, setOpen] = useState(false); const [ask, dialog] = useConfirm();
  const load = useCallback(async () => {
    const { data } = await supabase.from("tpo_dispatch_mails").select("id, to_addrs, cc_addrs, subject, body, status, error, sent_by_name, sent_at").eq("order_id", row.id).order("sent_at", { ascending: false });
    setLog(data || []);
  }, [row.id]);
  useEffect(() => { load(); }, [load]);
  const gaps = dispatchGaps(row); const sent = log.filter((m) => m.status === "sent");
  const to0 = row.email_address || partyEmail || "";
  return (
    <>
      <h4 className="tp-h">Send to party</h4>
      <div className="qc-filters" style={{ flexWrap: "wrap", gap: 8 }}>
        <button type="button" className="btn-primary sm" onClick={() => setOpen(true)} disabled={gaps.length > 0}>✉ Send dispatch details by email…</button>
        {gaps.length > 0 && <span className="small-muted">Save first: {gaps.join(", ")}.</span>}
        {gaps.length === 0 && !to0.trim() && <span className="small-muted" style={{ color: "#b45309" }}>⚠ No email address on this order or party. You can type one in the preview.</span>}
        {sent.length > 0 && <span className="small-muted" style={{ color: "#15803d", fontWeight: 700 }}>✔ Sent {fmtDateTime(sent[0].sent_at)}</span>}
      </div>
      {log.length > 0 && <div style={{ marginTop: 6 }}>{log.map((m) => <div key={m.id} className="small-muted" style={{ padding: "2px 0" }} title={m.error || m.subject}>
        {m.status === "sent" ? "✔" : "✖"} {fmtDateTime(m.sent_at)} · {m.sent_by_name || "—"} · to {m.to_addrs.join(", ")}{m.status === "failed" && <b style={{ color: "#b91c1c" }}> · not sent: {m.error}</b>}</div>)}</div>}
      {open && <Preview row={row} to0={to0} alreadySent={sent.length > 0} ask={ask} onClose={() => setOpen(false)} onDone={() => { setOpen(false); load(); }} onFail={load} />}
      {dialog}
    </>
  );
}

function Preview({ row, to0, alreadySent, ask, onClose, onDone, onFail }) {
  const base = useMemo(() => dispatchMail(row), [row]);
  const [to, setTo] = useState(to0); const [cc, setCc] = useState(""); const [subject, setSubject] = useState(base.subject); const [body, setBody] = useState(base.body); const [busy, setBusy] = useState(false);
  const send = async () => {
    const t = parseEmails(to), c = parseEmails(cc);
    if (!t.list.length) { toast("Enter the party's email address", "err"); return; }
    if (t.bad.length || c.bad.length) { toast(`These do not look like email addresses: ${[...t.bad, ...c.bad].join(", ")}`, "err"); return; }
    if (!(await ask({ title: alreadySent ? "Send it AGAIN?" : "Send the email now?", body: `${alreadySent ? "A dispatch email for this order was already sent. " : ""}To: ${t.list.join(", ")}\nVelite is copied automatically.\nAn email cannot be taken back once sent.`, okText: "Send" }))) return;
    setBusy(true);
    const { error } = await supabase.functions.invoke("tpo-dispatch-mail", { body: { order_id: row.id, to: t.list, cc: c.list, subject, body, force: alreadySent } });
    setBusy(false);
    if (error) { let msg = error.message; try { const j = await error.context.json(); if (j?.error) msg = j.error; } catch { /* keep generic */ } toast(msg, "err"); onFail(); return; }
    toast("Email sent"); onDone();
  };
  return (
    <Modal wide title={`Send to party · ${row.company_name}`} onClose={onClose}
      actions={<><button className="btn-ghost" onClick={() => { setSubject(base.subject); setBody(base.body); }} style={{ marginRight: "auto" }}>↺ Write the text again</button><button className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" onClick={send} disabled={busy}>{busy ? "Sending…" : "✉ Send"}</button></>}>
      <div className="small-muted" style={{ marginBottom: 8 }}>This is exactly what the party will receive. Nothing is sent until you press Send. It leaves from thirdparty@velite.in; replies come back there.</div>
      <div className="form-grid">
        <Field label="To" hint="Party's email from the order or Parties; add more with commas."><input className="form-inp" value={to} onChange={(e) => setTo(e.target.value)} placeholder="party@example.com" /></Field>
        <Field label="Copy" hint="velite@velite.in is always copied."><input className="form-inp" value={cc} onChange={(e) => setCc(e.target.value)} /></Field>
      </div>
      <Field label="Subject"><input className="form-inp" value={subject} onChange={(e) => setSubject(e.target.value)} /></Field>
      <Field label="Message (written automatically, change it if you like)"><textarea className="form-inp" rows={13} value={body} onChange={(e) => setBody(e.target.value)} /></Field>
    </Modal>
  );
}
