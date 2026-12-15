import { useMemo, useState } from "react";
import { supabase } from "../supabase";
import { useData, useTable, toast } from "../lib/data";
import { fmtDateTime } from "../lib/dates";
import { Empty } from "./ui";

// Party replies: WhatsApp messages that parties with a Third-Party Orders number send to the Velite number (the CRM passes them to the Hub), and what the Hub sent them.
export function useWaMessages() { return useTable("tpo_wa_messages", { order: "created_at", ascending: false }); }

export default function TpWaInbox({ msgs, openOrder }) {
  const { tpoParties } = useData();
  const [sel, setSel] = useState(null);
  const party = useMemo(() => Object.fromEntries(tpoParties.rows.map((p) => [p.id, p.name])), [tpoParties.rows]);
  const threads = useMemo(() => {
    const m = new Map();
    for (const x of msgs.rows) { const t = m.get(x.phone) || { phone: x.phone, party_id: x.party_id, last: x, unread: 0, rows: [] }; t.rows.push(x); if (x.direction === "in" && !x.read_at) t.unread++; if (!t.party_id && x.party_id) t.party_id = x.party_id; m.set(x.phone, t); }
    return [...m.values()].sort((a, b) => String(b.last.created_at).localeCompare(String(a.last.created_at)));
  }, [msgs.rows]);
  const cur = threads.find((t) => t.phone === sel);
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
          <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: "60vh", overflow: "auto" }}>
            {[...cur.rows].reverse().map((x) => <div key={x.id} style={{ alignSelf: x.direction === "out" ? "flex-end" : "flex-start", maxWidth: "75%", background: x.direction === "out" ? "#dcf8c6" : "#fff", border: "1px solid #e2e8f0", borderRadius: 10, padding: "8px 10px", whiteSpace: "pre-wrap", fontSize: 14 }}>
              {x.body || `[${x.msg_type || "message"}]`}<div className="small-muted" style={{ fontSize: 11, marginTop: 3 }}>{fmtDateTime(x.created_at)}{x.direction === "out" && x.sent_by_name ? ` · ${x.sent_by_name}` : ""}</div></div>)}
          </div>
          <div className="small-muted" style={{ marginTop: 10 }}>To answer, call or message the party directly for now. Replying from the Hub is not built yet.</div>
        </>}
      </div>
    </div>
  );
}
