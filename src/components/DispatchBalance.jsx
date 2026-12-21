import { useMemo } from "react";
import { Empty } from "./ui";
import { downloadCsv } from "../lib/csv";
import { npdPdf } from "../lib/npdPdf";
import { toast } from "../lib/data";
import { fmtDate } from "../lib/dates";
import { balanceRows } from "../lib/dispatchReady";

// Dispatch board, Balance tab: party-wise boxes packed but not yet sent, how long they have waited, and why.
const inr = (v) => (Number(v) > 0 ? `₹${Number(v).toLocaleString("en-IN", { maximumFractionDigits: 0 })}` : "—");
const COL = { ok: "#64748b", amber: "#b45309", red: "#b91c1c" };
const KIND = { tp: "Third-party", fr: "Franchisee" };

export default function DispatchBalance({ rows, day, q }) {
  const all = useMemo(() => balanceRows(rows, day), [rows, day]);
  const list = useMemo(() => { const t = q.trim().toLowerCase(); return t ? all.filter((g) => g.party.toLowerCase().includes(t)) : all; }, [all, q]);
  const boxes = list.reduce((s, g) => s + g.boxes, 0);
  const late = all.filter((g) => g.level !== "ok").length;
  const csv = () => downloadCsv(`dispatch-balance-${day}.csv`, [["Type", "Party", "Boxes waiting", "Orders", "Waiting since", "Days", "Invoice value", "Payment pending", "Why waiting"], ...list.map((g) => [KIND[g.kind], g.party, g.boxes, g.orders, g.since || "", g.days, g.value || "", g.pending || "", g.reasons.join("; ")])]);
  const pdf = async (mode) => { try { await npdPdf({ mode, footer: "Velite Hub · Dispatch", title: `Balance boxes not yet sent: ${fmtDate(day)}`, subtitle: `${boxes} boxes · ${list.length} part${list.length === 1 ? "y" : "ies"}`, fileName: `dispatch-balance-${day}.pdf`, fontSize: 10, grid: true,
    head: ["Type", "Party", "Boxes", "Waiting", "Why waiting"], rows: list.map((g) => [KIND[g.kind], g.party, g.boxes, `${g.days} day${g.days === 1 ? "" : "s"}`, g.reasons.join("; ") || "Ready to go"]), totalRow: ["", "Total", boxes, "", ""],
    columnStyles: { 0: { cellWidth: 70 }, 1: { cellWidth: 200 }, 2: { cellWidth: 50, halign: "center" }, 3: { cellWidth: 60 } } }); } catch (e) { toast(`Could not make the PDF: ${e?.message || e}`, "err"); } };
  return <div className="fx-card"><div className="fx-card-h"><h3>Balance: boxes packed, not yet sent ({boxes} boxes · {list.length} part{list.length === 1 ? "y" : "ies"})</h3><span className="fx-sp" />
      <button className="btn-ghost sm" onClick={csv}>📗 Excel</button><button className="btn-ghost sm" onClick={() => pdf("print")}>🖨 Print</button><button className="btn-ghost sm" onClick={() => pdf("download")}>⬇ PDF</button></div>
    {late > 0 && <div className="small-muted" style={{ color: "#b45309", marginBottom: 8 }}>{late} part{late === 1 ? "y has" : "ies have"} been waiting 3 days or more.</div>}
    {list.length === 0 ? <Empty>Nothing is waiting. Every packed box has been sent or is ticked for today.</Empty> :
      <div className="table-wrap"><table className="tbl dp-t"><thead><tr><th>Party</th><th>Type</th><th className="r">Boxes waiting</th><th>Waiting since</th><th className="r">Invoice value</th><th className="r">Payment pending</th><th>Why waiting</th></tr></thead>
        <tbody>{list.map((g) => <tr key={g.key}><td><b>{g.party}</b><div className="small-muted">{g.orders} order{g.orders === 1 ? "" : "s"}</div></td><td><span className={`dp-src ${g.kind}`}>{KIND[g.kind]}</span></td>
          <td className="r"><b>{g.boxes}</b></td><td style={{ color: COL[g.level], fontWeight: g.level === "ok" ? 400 : 700 }}>{g.since ? `${g.days} day${g.days === 1 ? "" : "s"}` : "—"}<div className="small-muted">{g.since ? fmtDate(g.since) : ""}</div></td>
          <td className="r">{inr(g.value)}</td><td className="r">{inr(g.pending)}</td>
          <td>{g.reasons.length ? g.reasons.map((x) => <span key={x} className="dp-w" style={{ color: "#b45309", borderColor: "#b45309" }}>{x}</span>) : <span className="small-muted">Ready to go</span>}</td></tr>)}</tbody>
        <tfoot><tr><td><b>Total</b></td><td /><td className="r"><b>{boxes}</b></td><td colSpan={4} /></tr></tfoot></table></div>}
  </div>;
}
