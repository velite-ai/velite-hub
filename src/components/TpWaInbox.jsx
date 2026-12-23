import { useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "../supabase";
import { useData, useTable, toast } from "../lib/data";
import { fmtDateTime } from "../lib/dates";
import { Empty } from "./ui";
import { MAX_REPLY, canReply, ownWhatsApp, replyUntil } from "../lib/waReply";

// Party replies: WhatsApp messages that parties with a Third-Party Orders number send to the Velite number (the CRM passes them to the Hub), and what the Hub sent them.
export function useWaMessages() { return useTable("tpo_wa_messages", { order: "created_at", ascending: false }); }

export default function TpWaInbox({ msgs, openOrder }) {
  const { tpoParties } = useData();
  const [sel, setSel] = useState(null); const [drafts, setDrafts] = useState({}); const box = useRef(null);
  const party = useMemo(() => Object.fromEntries(tpoParties.rows.map((p) => [p.id, p.name])), [tpoParties.rows]);
  const threads = useMemo(() => {
    const m = new Map();
    for (const x of msgs.rows) { const t = m.get(x.phone) || { phone: x.phone, party_id: x.party_id, last: x, unread: 0, rows: [] }; t.rows.push(x); if (x.direction === "in" && !x.read_at) t.unread++; if (!t.party_id && x.party_id) t.party_id = x.party_id; m.set(x.phone, t); }
    return [...m.values()].sort((a, b) => String(b.last.created_at).localeCompare(String(a.last.created_at)));
  }, [msgs.rows]);
  const cur = threads.find((t) => t.phone === sel);
  useEffect(() => { if (box.current) box.current.scrollTop = box.current.scrollHeight; }, [sel, cur?.rows.length]); // newest message in view
  const open = async (t) => {
    setSel(t.phone);
    if (t.unread) { const { error } = await supabase.rpc("tpo_wa_mark_read", { p_phone: t.phone }); if (error) toast(error.message, "err"); else msgs.reload(); }
  };
  if (msgs.loading) return <div className="loading">Loading…</div>;
  if (!threads.length) return <Empty>No WhatsApp messages yet. Replies from parties appear here once their mobile number is saved on the party or an order.</Empty>;
  return (
    <div className="wa-split" style={{ display: "grid", gridTemplateColumns: "minmax(240px, 340px) 1fr", gap: 12, alignItems: "start" }}>
      <div className="table-wrap" style={{ maxHeight: "70vh", overflow: "auto" }}>
        {threads.map((t) => <div key={t.phone} className="qc-row" style={{ cursor: "pointer", background: sel === t.phone ? "#eef2ff" : undefined }} onClick={() => open(t)}>
          <span className="qc-row-main"><b>{party[t.party_id] || `+91 ${t.phone}`}</b><small>{(t.last.direction === "out" ? "You: " : "") + (t.last.body || "").replace(/\s+/g, " ").slice(0, 60)}</small></span>
          <span style={{ textAlign: "right" }}><small className="small-muted">{fmtDateTime(t.last.created_at)}</small>{t.unread > 0 && <b style={{ display: "block", color: "#16a34a" }}>● {t.unread} new</b>}</span>
        </div>)}
      </div>
      <div>
        {!cur ? <Empty>Choose a conversation.</Empty> : <>
          <h3 style={{ margin: "0 0 2px" }}>{party[cur.party_id] || "Unknown party"}</h3>
          <div className="small-muted" style={{ marginBottom: 8 }}>+91 {cur.phone}</div>
          <div ref={box} style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: "50vh", overflow: "auto" }}>
            {[...cur.rows].reverse().map((x) => <div key={x.id} style={{ alignSelf: x.direction === "out" ? "flex-end" : "flex-start", maxWidth: "75%", background: x.direction === "out" ? "#dcf8c6" : "#fff", border: "1px solid #e2e8f0", borderRadius: 10, padding: "8px 10px", whiteSpace: "pre-wrap", fontSize: 14 }}>
              {x.body || `[${x.msg_type || "message"}]`}<div className="small-muted" style={{ fontSize: 11, marginTop: 3 }}>{fmtDateTime(x.created_at)}{x.direction === "out" && x.sent_by_name ? ` · ${x.sent_by_name}` : ""}</div></div>)}
          </div>
          <Reply key={cur.phone} thread={cur} name={party[cur.party_id]} text={drafts[cur.phone] || ""} setText={(v) => setDrafts((d) => ({ ...d, [cur.phone]: v }))} onSent={msgs.reload} />
        </>}
      </div>
    </div>
  );
}

function Reply({ thread, name, text, setText, onSent }) {
  const [busy, setBusy] = useState(false), [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 60000); return () => clearInterval(t); }, []); // the 24 hours may end while the screen is open
  const ok = canReply(thread.rows), until = replyUntil(thread.rows);
  const send = async () => {
    if (!text.trim()) { toast("Please type your reply.", "err"); return; }
    setBusy(true);
    const { data, error } = await supabase.functions.invoke("tpo-wa-send", { body: { action: "reply", to: thread.phone, text: text.trim() } });
    setBusy(false);
    if (error) { let msg = error.message; try { const j = await error.context.json(); if (j?.error) msg = j.error; } catch { /* keep generic */ } toast(msg, "err"); return; }
    setText(""); toast(data?.warning || "Reply sent"); onSent();
  };
  return (
    <div style={{ marginTop: 10 }}>
      {!ok && <div style={{ background: "#fffbeb", border: "1px solid #fcd34d", borderRadius: 8, padding: "8px 10px", marginBottom: 8, fontSize: 14 }}>{until ? "More than 24 hours have passed since this party's last message." : "This party has not written to us yet."} WhatsApp does not allow a typed message from the Velite number now. Type it here and send it from your own WhatsApp, or call the party. Once the party writes to the Velite number, you can reply from here.</div>}
      <textarea className="form-inp" rows={3} maxLength={MAX_REPLY} aria-label="Your reply" placeholder={`Type your message to ${name || "the party"}`} value={text} onChange={(e) => setText(e.target.value)} disabled={busy} style={{ width: "100%" }} />
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", marginTop: 6 }}>
        {ok ? <><button className="btn-primary" onClick={send} disabled={busy || !text.trim()}>{busy ? "Sending…" : "💬 Send reply"}</button><span className="small-muted">Goes from the Velite blue-tick number. You can reply until {fmtDateTime(until)}.</span></>
          : <><a className="btn-primary" style={{ textDecoration: "none" }} href={ownWhatsApp(thread.phone, text)} target="_blank" rel="noreferrer">Open in my WhatsApp</a><span className="small-muted">Goes from your own number, so it will not show here.</span></>}
      </div>
    </div>
  );
}
