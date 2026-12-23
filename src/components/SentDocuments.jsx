import { useMemo, useState } from "react";
import { useData, useTable, toast } from "../lib/data";
import { fmtDate, fmtDateTime } from "../lib/dates";
import { proofUrl } from "../lib/proofs";
import { downloadCsv } from "../lib/csv";
import { docLabel, filterSent, sentDocRows } from "../lib/sentDocs";
import { Empty, SearchBox } from "./ui";

export async function openSentFile(path) { const u = await proofUrl(path); if (u) window.open(u, "_blank", "noopener"); else toast("Could not open the file.", "err"); }

// Third-Party Orders → Sent documents: the invoice and bilty shared with the party, for open and closed orders and for dispatch bills. Look only: sending stays on the order / bill.
export default function SentDocuments({ msgs, openOrder }) {
  const { tpoOrders, dispatchEntries, dispatchEntryOrders } = useData();
  const mails = useTable("tpo_dispatch_mails", { order: "sent_at", ascending: false });
  const [show, setShow] = useState("sent"); const [q, setQ] = useState(""); const [from, setFrom] = useState(""); const [to, setTo] = useState(""); const [limit, setLimit] = useState(100);
  const all = useMemo(() => sentDocRows({ orders: tpoOrders.rows, entries: dispatchEntries.rows, lines: dispatchEntryOrders.rows, mails: mails.rows, was: msgs.rows }), [tpoOrders.rows, dispatchEntries.rows, dispatchEntryOrders.rows, mails.rows, msgs.rows]);
  const f = { q, from, to }; const rows = filterSent(all, { ...f, show }); const n = (k) => filterSent(all, { ...f, show: k }).length;
  if (mails.loading || msgs.loading || dispatchEntries.loading) return <div className="loading">Loading…</div>;
  const csv = () => downloadCsv("sent-documents.csv", [["Date", "Party", "Product", "Invoice no.", "LR no.", "Transporter", "Supplied on", "Documents sent", "Sent"], ...rows.map((r) => [r.date, r.party, r.product, r.invoice, r.lr, r.transporter, r.supplied, r.files.filter((d) => d.sent).map((d) => d.name).join("; "), r.sends.map((s) => `${s.via === "email" ? "Email" : "WhatsApp"} ${fmtDateTime(s.at)} to ${s.to} by ${s.by || "—"}`).join("; ")])]);
  return <div>
    <div className="qc-filters" style={{ flexWrap: "wrap", marginBottom: 8 }}>
      <div className="seg">{[["sent", "Sent"], ["none", "Not shared yet"], ["all", "All"]].map(([k, l]) => <button key={k} className={show === k ? "on" : ""} onClick={() => setShow(k)}>{l} <span className="fcount">{n(k)}</span></button>)}</div>
      <div style={{ flex: 1, minWidth: 230 }}><SearchBox value={q} onChange={setQ} placeholder="🔎 Party, product, invoice no. or LR no." /></div>
      <label className="small-muted">From <input type="date" className="inp inp-filter" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
      <label className="small-muted">To <input type="date" className="inp inp-filter" value={to} onChange={(e) => setTo(e.target.value)} /></label>
      <button className="btn-ghost sm" onClick={csv} disabled={!rows.length}>📗 Excel</button>
    </div>
    <div className="small-muted" style={{ marginBottom: 8 }}>{show === "none" ? "Supplied orders whose invoice or bilty was not sent from the Hub. Anything sent from Gmail or a personal WhatsApp is not known here." : "Press a document to open it. It is the same file that went to the party."}</div>
    {rows.length === 0 ? <Empty>{q || from || to ? "Nothing found. Try fewer words or other dates." : show === "none" ? "Every supplied order has been shared." : "No documents sent yet."}</Empty> :
      <div className="table-wrap"><table className="tbl sd-t"><thead><tr><th>{show === "none" ? "Supplied on" : "Date"}</th><th>Party / product</th><th>Invoice / LR</th><th>Documents</th><th>Sent to party</th><th /></tr></thead>
        <tbody>{rows.slice(0, limit).map((r) => <tr key={r.key}>
          <td style={{ whiteSpace: "nowrap" }}>{r.date ? fmtDate(r.date) : "—"}</td>
          <td><b>{r.party || "—"}</b><div className="small-muted">{r.product}</div></td>
          <td><b className="mono">{r.invoice || "—"}</b>{r.lr && <div className="small-muted">LR {r.lr}</div>}{r.transporter && <div className="small-muted">{r.transporter}</div>}</td>
          <td>{r.files.length === 0 ? <span className="small-muted">No file saved</span> : r.files.map((d, i) => <div key={i} style={{ marginBottom: 4 }}>{d.path ? <button className="btn-ghost sm" title={d.name} onClick={() => openSentFile(d.path)}>📎 {docLabel(d.kind)}</button> : <span title="This file cannot be opened from here">📎 {d.name}</span>}{!d.sent && <span className="small-muted" style={{ color: "#b45309" }}> not sent</span>}</div>)}</td>
          <td>{r.sends.length === 0 ? <span className="small-muted">Not sent from the Hub</span> : r.sends.map((s, i) => <div key={i} className="small-muted" style={{ marginBottom: 3 }}>{s.via === "email" ? "✉" : "💬"} {fmtDateTime(s.at)} · {s.by || "—"}<br />{s.to}{s.docs.length === 0 && " · message only, no file"}</div>)}</td>
          <td className="dp-act">{r.bill ? <span className="small-muted" title="Sent from Dispatch → the bill">Dispatch bill</span> : <button className="btn-ghost sm" onClick={() => openOrder(r.orderId)}>Open order</button>}</td>
        </tr>)}</tbody></table></div>}
    {rows.length > limit && <button className="btn-ghost sm" style={{ marginTop: 8 }} onClick={() => setLimit(limit + 100)}>Show more ({rows.length - limit})</button>}
  </div>;
}
