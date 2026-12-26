import { orderProgress, progressText, addressOptions, itemsText, linesUnits } from "../lib/dispatchConsign.js";
import { partyProducts, partyOptions, linkedParty, matchByName, dispatchPrefill, applyPrefill, unlinkedCount } from "../lib/dispatchParty.js";
import { norm, view } from "../lib/partyMaster.js";
import { BillSend, ConsignSend, NotSentStrip, useSends } from "../components/ConsignSend";
import { sameDocket } from "../lib/partConsign";
import { orderIdsOf } from "../lib/consignSent";
import DispatchReady from "../components/DispatchReady";
import { readyRows, frReadyRows, readyStats, balanceRows, lorryGroups, howOf } from "../lib/dispatchReady.js";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "../supabase";
import { useData, run, toast } from "../lib/data";
import { fmtDate } from "../lib/dates";
import { Empty, Field, Modal } from "../components/ui";
import { proofUrl, uploadOrderDoc } from "../lib/proofs";
import { downloadCsv } from "../lib/csv";
import { npdPdf } from "../lib/npdPdf";
import { SRC, istDate, addDays, isGoing, isCarried, isBalance, dayStats, warnings, history, sortRows, frStatusNote, isConsoleLinked, needsLr, matchTransporter } from "../lib/dispatch";

// Dispatch board (Beta): the boxes and bills going out today, franchisee and third-party together.
// One row = one invoice. Ticking a row for a day = the sheet's "Today Dispatch" tick; it stays ticked until the row is dispatched.
const txt = (v) => { const s = String(v ?? "").trim(); return s || null; };
const num = (v) => { const s = String(v ?? "").replace(/,/g, "").trim(); if (!s) return null; const n = Number(s); return Number.isFinite(n) ? n : null; };
const inr = (v) => (v == null || v === "" ? "—" : `₹${Number(v).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`);
const dayName = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "long", timeZone: "UTC" });
const WARN_COL = { pi: "#b45309", pay: "#b91c1c", how: "#6b7280" };

// the four steps, always on top of the page; can be hidden and brought back
const HELP_KEY = "dispatch_help_hidden";
function HowTo() {
  const [hide, setHide] = useState(() => { try { return localStorage.getItem(HELP_KEY) === "1"; } catch { return false; } });
  const set = (v) => { setHide(v); try { localStorage.setItem(HELP_KEY, v ? "1" : "0"); } catch { /* the page still works without it */ } };
  if (hide) return <div style={{ margin: "0 0 8px" }}><button className="fx-mini" onClick={() => set(false)}>? How to use this page</button></div>;
  const step = (n, t, d) => <div style={{ flex: "1 1 210px", minWidth: 200 }}><div style={{ fontWeight: 700 }}><span style={{ display: "inline-block", width: 22, height: 22, lineHeight: "22px", textAlign: "center", borderRadius: 11, background: "#0d9488", color: "#fff", marginRight: 6, fontSize: 13 }}>{n}</span>{t}</div><div className="small-muted" style={{ marginTop: 2 }}>{d}</div></div>;
  return <div className="dp-beta" style={{ background: "#f0fdfa", borderColor: "#99f6e4", color: "#0f172a" }}>
    <div style={{ display: "flex", alignItems: "center", marginBottom: 6 }}><b>How to use this page</b><span className="fx-sp" /><button className="fx-mini" onClick={() => set(true)}>Hide</button></div>
    <div style={{ display: "flex", gap: 14, flexWrap: "wrap" }}>
      {step(1, "Store packs the boxes", "The store gives the packing slip to Head Office.")}
      {step(2, "Type the packing slip", "In “① Packed & plan” press “＋ Packing slip”. Choose Third-party or Franchisee, the party, the order, and type the boxes. Save.")}
      {step(3, "Plan the lorry", "Open the party. Type today's boxes against each order, choose how to send, press “Send today”. Part quantity is fine.")}
      {step(4, "When it leaves", "In “② Today's lorry” press “Dispatched” and add the LR number. Franchisee orders are marked by the console.")}
    </div>
    <div style={{ borderTop: "1px solid #99f6e4", marginTop: 10, paddingTop: 8 }}><b>💰 If the party has paid an advance</b>
      <div style={{ display: "flex", gap: 14, flexWrap: "wrap", marginTop: 6 }}>
        {step("A", "Enter the advance", "In “① Packed & plan” press “💰 Advance payment”. Choose the party, type the amount and date, and press “Save advance”. No order is needed.")}
        {step("B", "Adjust it before dispatch", "Type the invoice value, open the party and press “Adjust advance” on the order. The pending amount goes down; the rest stays for the next order.")}
        {step("C", "Made a mistake?", "Press “💰 Advance payment”, click the party, then “Edit” to correct the amount or date (it can also correct the amount adjusted in the order). “Undo” or “Cancel” takes a line off. Always type the reason.")}
      </div>
      <div className="small-muted" style={{ marginTop: 6 }}>⚠ If the money already shows under Payment received, do not enter it again as an advance.</div>
    </div>
    <div className="small-muted" style={{ marginTop: 6 }}>Packed boxes still waiting are shown party by party in step ①. Past days are in <b>History</b>. Payment and proforma only show yellow warnings; you decide what goes.</div>
  </div>;
}

export default function Dispatch() {
  const { dispatchEntries, frOrders, dispatchTransporters, me, tpoParties, frPartners, dispatchEntryOrders, dispatchPacked, dispatchOrderInfo, dispatchAdvances } = useData();
  const lines = dispatchEntryOrders.rows;
  const names = useMemo(() => dispatchTransporters.rows.filter((r) => r.active !== false).map((r) => r.name), [dispatchTransporters.rows]);
  const entries = dispatchEntries.rows;
  const today = istDate();
  const [histOpen, setHistOpen] = useState({}); const [day, setDay] = useState(today); const [tab, setTab] = useState("readyp");
  const [form, setForm] = useState(null); const [dispatching, setDispatching] = useState(null); const [cancelling, setCancelling] = useState(null); const [sel, setSel] = useState({});
  const [q, setQ] = useState(""); const [src, setSrc] = useState("all");
  const stats = useMemo(() => dayStats(entries, day), [entries, day]);
  const { tpoOrders } = useData();
  const rr = useMemo(() => readyRows({ orders: tpoOrders.rows, packed: dispatchPacked.rows, entries, lines, info: dispatchOrderInfo.rows, day, advances: dispatchAdvances.rows }), [dispatchAdvances.rows, tpoOrders.rows, dispatchPacked.rows, entries, lines, dispatchOrderInfo.rows, day]);
  const rf = useMemo(() => frReadyRows({ frOrders: frOrders.rows, packed: dispatchPacked.rows, entries, info: dispatchOrderInfo.rows, day, advances: dispatchAdvances.rows }), [dispatchAdvances.rows, frOrders.rows, dispatchPacked.rows, entries, dispatchOrderInfo.rows, day]);
  const [kind, setKind] = useState("tp");
  const balParties = useMemo(() => balanceRows([...rr, ...rf], day), [rr, rf, day]);
  const rs = useMemo(() => readyStats([...rr, ...rf]), [rr, rf]); const rsT = useMemo(() => readyStats(rr), [rr]); const rsF = useMemo(() => readyStats(rf), [rf]);
  const prog = useMemo(() => { const m = {}; for (const l of lines) if (!m[l.order_id]) m[l.order_id] = orderProgress(tpoOrders.rows.find((o) => o.id === l.order_id), entries, lines); return m; }, [entries, lines, tpoOrders.rows]);
  const itemsOf = (e) => itemsText(e, lines, tpoOrders.rows);
  const splitOrder = (e) => lines.filter((l) => l.entry_id === e.id).map((l) => prog[l.order_id]).find((p) => p && p.count > 1);
  const match = (e) => (src === "all" || e.source === src) && (!q.trim() || `${e.party_name} ${e.ref_no || ""} ${e.product || ""}`.toLowerCase().includes(q.trim().toLowerCase()));
  const live = entries.filter((e) => !e.cancelled_at);
  const going = sortRows(live.filter((e) => isGoing(e, day) && !e.dispatched_on && match(e)));
  const gone = sortRows(live.filter((e) => e.dispatched_on === day && match(e)));
  const ready = sortRows(live.filter((e) => isBalance(e, day) && match(e)));
  const hist = useMemo(() => history(entries, addDays(today, -90), today), [entries, today]);
  const isToday = day === today;
  const [syncing, setSyncing] = useState(false); const [lastSync, setLastSync] = useState(null); const sends = useSends();
  const syncConsole = async (silent) => { setSyncing(true); try { const r = await supabase.functions.invoke("dispatch-sync", { body: {} }); let msg = r.error?.message; try { const j = await r.error?.context?.json?.(); if (j?.error) msg = j.error; } catch { /* keep message */ }
    if (msg || r.data?.error) { if (!silent) toast(msg || r.data.error, "err"); }
    else { const d = r.data || {}; setLastSync(new Date()); if (!silent) toast(`${d.orders} franchisee orders read from the console${d.dispatched ? ` · ${d.dispatched} bill${d.dispatched === 1 ? "" : "s"} dispatched there` : ""}`); frOrders.reload(); dispatchTransporters.reload(); if ((d.dispatched || 0) + (d.updated || 0) > 0) dispatchEntries.reload(); }
  } catch (e) { if (!silent) toast(String(e?.message || e), "err"); } setSyncing(false); };
  // the board reads the console by itself: when it opens and every 5 minutes while the tab is in view
  const syncRef = useRef(syncConsole); syncRef.current = syncConsole;
  useEffect(() => { syncRef.current(true); const t = setInterval(() => { if (document.visibilityState === "visible") syncRef.current(true); }, 300000); return () => clearInterval(t); }, []);
  const chosen = (rows) => rows.filter((e) => sel[e.id]);
  const patch = async (ids, change, ok) => { const r = await run(supabase.from("dispatch_entries").update(change).in("id", ids), ok); if (r.ok) { dispatchEntries.reload(); setSel({}); } return r; };
  const plan = (rows, d) => rows.length && patch(rows.map((e) => e.id), { plan_date: d }, `${rows.length} bill${rows.length > 1 ? "s" : ""} ticked for ${fmtDate(d)}`);
  const how = (e) => [...new Set([e.instruction, e.transporter].map((x) => (x || "").trim()).filter(Boolean))].join(" · ");
  const byHow = (rows) => rows.slice().sort((a, b) => (howOf(a) || "~").localeCompare(howOf(b) || "~") || String(a.party_name || "").localeCompare(String(b.party_name || "")));
  const sheet = async (mode) => { const rows = byHow(live.filter((e) => isGoing(e, day))); try { await npdPdf({ mode, footer: "Velite Hub · Dispatch", title: `Dispatch sheet: ${fmtDate(day)} (${dayName(day)})`, subtitle: `Grouped by how to send: ${lorryGroups(rows).map((g) => `${g.label} ${g.boxes} boxes`).join(" · ")}. ${stats.all.going} boxes · ${stats.all.bills} bill${stats.all.bills === 1 ? "" : "s"} · ${stats.all.parties} part${stats.all.parties === 1 ? "y" : "ies"} · franchisee ${stats.fr.going} boxes, third-party ${stats.tp.going} boxes`, fileName: `dispatch-${day}.pdf`, fontSize: 10, minRowHeight: 30, grid: true,
    head: ["#", "Type", "Party", "Invoice / PI", "Product", "Boxes", "How to send", "LR no.", "Sent", "Remarks", "Signature"],
    rows: rows.map((e, i) => [i + 1, SRC[e.source], e.ship_to ? `${e.party_name} (ship to: ${e.ship_to})` : e.party_name, e.ref_no || "", itemsOf(e).join("; ") || e.product || "", e.cases, how(e), e.lr_no || "", e.dispatched_on ? "Yes" : "[   ]", "", ""]),
    totalRow: ["", "", "Total", `${rows.length} bill${rows.length === 1 ? "" : "s"}`, "", stats.all.going, "", "", "", "", ""],
    columnStyles: { 0: { cellWidth: 22 }, 1: { cellWidth: 68 }, 2: { cellWidth: 126 }, 3: { cellWidth: 78 }, 4: { cellWidth: 62 }, 5: { cellWidth: 44, halign: "center" }, 6: { cellWidth: 68 }, 7: { cellWidth: 92 }, 8: { cellWidth: 38, halign: "center" }, 9: { cellWidth: 94 }, 10: { cellWidth: 94 } } }); } catch (e) { toast(`Could not make the PDF: ${e?.message || e}`, "err"); } };
  const csv = () => downloadCsv(`dispatch-${day}.csv`, [["Date", "Type", "Party", "Invoice / PI", "Product", "Boxes", "Value", "Received", "How to send", "Transporter", "LR no.", "LR date", "Vehicle", "E-way bill", "Dispatched on", "Ship to", "Pieces", "Payment note"], ...sortRows(live.filter((e) => isGoing(e, day))).map((e) => [day, SRC[e.source], e.party_name, e.ref_no, (itemsOf(e).join("; ") || e.product), e.cases, e.amount, e.received, e.instruction, e.transporter, e.lr_no, e.lr_date, e.vehicle_no, e.eway_no, e.dispatched_on, e.ship_to, linesUnits(e, lines) || "", e.payment_note])]);
  const histCsv = () => downloadCsv("dispatch-history.csv", [["Day", "Boxes", "Bills", "Parties", "Franchisee boxes", "Franchisee bills", "Third-party boxes", "Third-party bills"], ...hist.map((h) => [h.day, h.boxes, h.bills, h.parties, h.fr, h.frBills, h.tp, h.tpBills])]);

  const Row = ({ e, check, actions }) => { const w = warnings(e); return (
    <tr className={e.dispatched_on ? "dp-done" : ""}>
      <td style={{ width: 26 }}>{check && <input type="checkbox" checked={!!sel[e.id]} onChange={(x) => setSel((s) => ({ ...s, [e.id]: x.target.checked }))} />}</td>
      <td><b>{e.party_name}</b>{!linkedParty(e, tpoParties.rows, frPartners.rows) && <span className="small-muted" title="Not linked to the Party master: open the bill and choose the party from the list" style={{ color: "#b45309", marginLeft: 6 }}>unlinked</span>}<div className="small-muted">{e.product || ""}</div>{e.ship_to && <div className="small-muted" title="Ship to">📍 {e.ship_to}</div>}{itemsOf(e).length > 1 && <div className="small-muted" title="One invoice and builty for several orders">{itemsOf(e).length} items: {itemsOf(e).join(" · ")}</div>}{splitOrder(e) && <div className="small-muted" style={{ color: "#7c3aed" }} title="This order goes out in several consignments">Part of an order: {progressText(splitOrder(e))}</div>}</td>
      <td><span className={`dp-src ${e.source}`}>{SRC[e.source]}</span></td>
      <td className="mono">{e.ref_no || "—"}</td>
      <td className="r"><b>{e.cases}</b>{linesUnits(e, lines) ? <div className="small-muted">{linesUnits(e, lines)} pcs</div> : null}</td>
      <td className="r">{inr(e.amount)}{Number(e.amount) > 0 && <div className="small-muted">{Number(e.received) > 0 ? `got ${inr(e.received)}` : "nothing received"}</div>}</td>
      <td>{e.instruction || e.transporter || <span className="small-muted">—</span>}{e.instruction && e.transporter && <div className="small-muted">{e.transporter}</div>}{e.lr_no && <div className="small-muted">LR {e.lr_no}{e.lr_date ? ` · ${fmtDate(e.lr_date)}` : ""}</div>}{(e.vehicle_no || e.eway_no) && <div className="small-muted">{[e.vehicle_no && `Vehicle ${e.vehicle_no}`, e.eway_no && `E-way ${e.eway_no}`].filter(Boolean).join(" · ")}</div>}</td>
      <td>{e.dispatched_on && needsLr(e) && <span className="dp-w" style={{ color: "#b45309", borderColor: "#b45309" }}>LR not entered</span>}{e.dispatched_on && isConsoleLinked(e) && <span className="dp-w" style={{ color: "#2563eb", borderColor: "#2563eb" }}>From console</span>}{!e.dispatched_on && w.map((x) => <span key={x.key} className="dp-w" style={{ color: WARN_COL[x.key], borderColor: WARN_COL[x.key] }}>{x.text}</span>)}{isCarried(e, day) && !e.dispatched_on && <span className="dp-w" style={{ color: "#7c3aed", borderColor: "#7c3aed" }}>Ticked {fmtDate(e.plan_date)}</span>}</td>
      <td className="dp-act">{actions}</td>
    </tr>); };
  const head = (c) => <thead><tr><th /><th>Party / product</th><th>Type</th><th>Invoice / PI</th><th className="r">Boxes</th><th className="r">Value</th><th>How to send</th><th>Check</th><th>{c}</th></tr></thead>;
  const edit = (e) => <button className="fx-mini" onClick={() => setForm(e)}>Edit</button>;
  const tot = (rows) => rows.reduce((s, e) => s + (Number(e.cases) || 0), 0);

  return (
    <div className="fx dp">
      <HowTo />
      <div className="fx-bar">
        <div><h3 style={{ margin: 0 }}>Dispatch</h3><div className="small-muted">Boxes and bills going out · franchisee and third-party together</div></div>
        <span className="fx-sp" />
        <div className="dp-date"><button className="fx-mini" onClick={() => setDay(addDays(day, -1))}>◀</button><input type="date" className="form-inp" value={day} onChange={(e) => e.target.value && setDay(e.target.value)} /><button className="fx-mini" onClick={() => setDay(addDays(day, 1))}>▶</button>{!isToday && <button className="fx-mini" onClick={() => setDay(today)}>Today</button>}</div>
        {lastSync && <span className="small-muted" title="The board reads the console by itself every 5 minutes">Console read {lastSync.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: false })}</span>}
        <button className="btn-ghost sm" onClick={() => syncConsole(false)} disabled={syncing} title="Reads the franchisee orders and their dispatch details from the console">{syncing ? "Reading…" : "↻ Franchisee orders"}</button>
      </div>
      <div className="dp-day">{dayName(day)}, {fmtDate(day)}{isToday ? " · Today" : ""}</div>
      <div className="dp-kpis" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(230px, 1fr))" }}>
        <div className="dp-k main"><small>Packed boxes</small><b>{rs.ready}</b><span>{rs.parties} part{rs.parties === 1 ? "y" : "ies"} · boxes packed and not yet sent</span><i>Third-party {rsT.ready} · Franchisee {rsF.ready}</i></div>
        <div className="dp-k"><small>Going out {isToday ? "today" : "this day"}</small><b>{rs.toGo + rs.dispatched}</b><span>{rs.dispatched} already gone · {rs.toGo} still to send</span><i>Third-party {rsT.toGo + rsT.dispatched} · Franchisee {rsF.toGo + rsF.dispatched}</i></div>
        <div className="dp-k"><small>Waiting (not planned yet)</small><b>{Math.max(0, rs.balance)}</b><span>packed boxes not on any lorry</span>{rs.balance < 0 ? <i style={{ color: "#b91c1c" }}>More boxes are on bills than were packed. Check the packing slips.</i> : <i>Third-party {rsT.balance} · Franchisee {rsF.balance}</i>}</div>
      </div>
      <div className="fx-tabs"><button className={tab === "readyp" ? "on" : ""} onClick={() => setTab("readyp")}>① Packed &amp; plan ({[...rr, ...rf].filter((r) => r.balance > 0).length})</button><button className={tab === "today" ? "on" : ""} onClick={() => setTab("today")}>② {isToday ? "Today's lorry" : "Lorry of this day"} ({going.length + gone.length})</button><button className={tab === "history" ? "on" : ""} onClick={() => setTab("history")}>History</button></div>
      <div className="small-muted" style={{ margin: "2px 0 8px" }}>{{ readyp: "Packed boxes, party by party. Type the boxes going on the lorry and press “Send today”. The last columns show what is still waiting and why.", today: "The bills planned for this lorry. When it leaves, press “Dispatched” and add the LR number.", history: "Every day's dispatch. Press a day to see which bills went." }[tab]}</div>
      {tab !== "history" && tab !== "readyp" && unlinkedCount(entries, tpoParties.rows, frPartners.rows) > 0 && <div className="small-muted" style={{ color: "#b45309", margin: "4px 0" }}>{unlinkedCount(entries, tpoParties.rows, frPartners.rows)} open bill(s) are not linked to the Party master (marked “unlinked”). Open the bill and choose the party from the list.</div>}
      {tab === "readyp" && <div className="dp-filter"><input className="form-inp" placeholder="Search party or product" value={q} onChange={(e) => setQ(e.target.value)} /></div>}
      {tab !== "history" && tab !== "readyp" && <div className="dp-filter"><input className="form-inp" placeholder="Search party, invoice or product" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="inp inp-filter" value={src} onChange={(e) => setSrc(e.target.value)}><option value="all">Franchisee + Third-party</option><option value="fr">Franchisee only</option><option value="tp">Third-party only</option></select>
        <span className="fx-sp" /><button className="btn-ghost sm" onClick={csv}>📗 Excel</button><button className="btn-ghost sm" onClick={() => sheet("print")}>🖨 Print</button><button className="btn-ghost sm" onClick={() => sheet("download")}>⬇ PDF</button></div>}

      {tab === "readyp" && balParties.some((g) => g.level !== "ok") && <div className="small-muted" style={{ color: "#b45309", margin: "4px 0" }}>⚠ {balParties.filter((g) => g.level !== "ok").length} part{balParties.filter((g) => g.level !== "ok").length === 1 ? "y has" : "ies have"} boxes waiting 3 days or more — see the “Waiting” column below.</div>}
      {tab === "readyp" && <div className="fx-tabs" style={{ marginTop: 0 }}><button className={kind === "tp" ? "on" : ""} onClick={() => setKind("tp")}>Third-party (A) · {rsT.ready} boxes</button><button className={kind === "fr" ? "on" : ""} onClick={() => setKind("fr")}>Franchisee (B) · {rsF.ready} boxes</button></div>}
      {tab === "readyp" && <DispatchReady key={kind} kind={kind} rows={kind === "fr" ? rf : rr} day={day} q={q} names={names} />}

      {tab === "today" && <>
        <NotSentStrip sends={sends} />
        {going.length > 0 && <div className="fx-card"><div className="fx-card-h"><h3>By lorry / how to send</h3></div>
          <div className="table-wrap"><table className="tbl dp-t"><thead><tr><th>How to send</th><th className="r">Boxes</th><th className="r">Bills</th><th>Parties</th></tr></thead><tbody>{lorryGroups(going).map((g) => <tr key={g.label}><td><b>{g.label}</b></td><td className="r"><b>{g.boxes}</b></td><td className="r">{g.bills}</td><td className="small-muted">{g.parties.join(" · ")}</td></tr>)}</tbody></table></div></div>}
        <div className="fx-card"><div className="fx-card-h"><h3>To dispatch ({tot(going)} boxes · {going.length} bill{going.length === 1 ? "" : "s"})</h3><span className="fx-sp" />
          {chosen(going).length > 0 && <><span className="small-muted">{chosen(going).length} selected</span>{chosen(going).some(isConsoleLinked) && <span className="small-muted">{chosen(going).filter(isConsoleLinked).length} wait for the console</span>}{chosen(going).some((e) => !isConsoleLinked(e)) && <button className="btn-primary sm" onClick={() => setDispatching(chosen(going).filter((e) => !isConsoleLinked(e)))}>Mark dispatched</button>}<button className="btn-ghost sm" onClick={() => patch(chosen(going).map((e) => e.id), { plan_date: null }, "Taken off the day")}>Untick</button></>}</div>
          {going.length === 0 ? <Empty>Nothing is ticked for this day. Go to “① Ready &amp; plan”, open a party, type today's boxes and press “Send today”.</Empty> :
            <div className="table-wrap"><table className="tbl dp-t">{head("")}<tbody>{going.map((e) => <Row key={e.id} e={e} check actions={<>{edit(e)}<BillSend entry={e} sends={sends} />{isConsoleLinked(e) ? <span className="small-muted" title="Franchisee dispatch is entered in the console; it appears here by itself">waits for console</span> : <button className="fx-mini" onClick={() => setDispatching([e])}>Dispatched</button>}</>} />)}</tbody>
              <tfoot><tr><td /><td><b>Total</b></td><td /><td>{going.length} bill{going.length === 1 ? "" : "s"}</td><td className="r"><b>{tot(going)}</b></td><td colSpan={4} /></tr></tfoot></table></div>}</div>
        <div className="fx-card"><div className="fx-card-h"><h3>Dispatched ({tot(gone)} boxes · {gone.length} bill{gone.length === 1 ? "" : "s"})</h3></div>
          {gone.length === 0 ? <Empty>Nothing dispatched yet.</Empty> :
            <div className="table-wrap"><table className="tbl dp-t">{head("")}<tbody>{gone.map((e) => <Row key={e.id} e={e} actions={isConsoleLinked(e) ? <span className="small-muted">from the console</span> : <><button className="fx-mini" onClick={() => setDispatching([e])}>Details</button><BillSend entry={e} sends={sends} /><button className="fx-mini" onClick={() => { if (window.confirm("Put this bill back to “still to dispatch”?")) patch([e.id], { dispatched_on: null, lr_no: null, lr_date: null, vehicle_no: null, eway_no: null }, "Put back"); }}>Undo</button><button className="fx-mini" style={RED} title="Take this bill off, for example when it was entered twice" onClick={() => setCancelling(e)}>Remove…</button></>} />)}</tbody></table></div>}</div>
      </>}

      {tab === "history" && <div className="fx-card"><div className="fx-card-h"><h3>Last 90 days: what went out, day by day</h3><span className="fx-sp" /><button className="btn-ghost sm" onClick={histCsv}>📗 Excel</button></div>
        {hist.length === 0 ? <Empty>Nothing has been dispatched on this board yet.</Empty> : <div className="table-wrap"><table className="tbl"><thead><tr><th>Day</th><th className="r">Boxes</th><th className="r">Bills</th><th className="r">Parties</th><th className="r">Franchisee boxes</th><th className="r">Third-party boxes</th><th /></tr></thead>
          <tbody>{hist.map((h) => <Fragment key={h.day}><tr onClick={() => setHistOpen((x) => ({ ...x, [h.day]: !x[h.day] }))} style={{ cursor: "pointer" }}><td><b>{histOpen[h.day] ? "▾" : "▸"} {fmtDate(h.day)}</b> <span className="small-muted">{dayName(h.day)}</span></td><td className="r"><b>{h.boxes}</b></td><td className="r">{h.bills}</td><td className="r">{h.parties}</td><td className="r">{h.fr} <span className="small-muted">({h.frBills})</span></td><td className="r">{h.tp} <span className="small-muted">({h.tpBills})</span></td><td><button className="fx-mini" onClick={(ev) => { ev.stopPropagation(); setDay(h.day); setTab("today"); }}>Open day</button></td></tr>
            {histOpen[h.day] && <tr><td colSpan={7} style={{ background: "#f8fafc", paddingLeft: 24 }}><table className="tbl dp-t"><thead><tr><th>Party</th><th>Type</th><th className="r">Boxes</th><th>How sent</th><th>LR no.</th><th>Invoice / PI</th></tr></thead><tbody>{sortRows(live.filter((e) => e.dispatched_on === h.day)).map((e) => <tr key={e.id}><td><b>{e.party_name}</b><div className="small-muted">{e.product || ""}</div></td><td><span className={`dp-src ${e.source}`}>{SRC[e.source]}</span></td><td className="r"><b>{e.cases}</b></td><td>{how(e) || "—"}</td><td className="mono">{e.lr_no || "—"}</td><td className="mono">{e.ref_no || "—"}</td></tr>)}</tbody></table></td></tr>}</Fragment>)}</tbody></table></div>}</div>}

      {form && <EntryForm entry={form.id ? form : null} seed={form.seed} day={day} frOrders={frOrders.rows} entries={entries} me={me} names={names} onNewCarrier={() => dispatchTransporters.reload()} onAnother={form.id && form.tpo_order_id ? () => setForm({ seed: form }) : null} onCancel={form.id ? () => { setCancelling(form); setForm(null); } : null} onClose={() => setForm(null)} onSaved={() => { setForm(null); dispatchEntries.reload(); }} />}
      {dispatching && <DispatchForm rows={dispatching} names={names} onNewCarrier={() => dispatchTransporters.reload()} onClose={() => setDispatching(null)} onSaved={() => { setDispatching(null); setSel({}); dispatchEntries.reload(); }} />}
      {cancelling && <CancelForm entry={cancelling} onClose={() => setCancelling(null)} onSaved={() => { setCancelling(null); dispatchEntries.reload(); }} />}
    </div>
  );
}

const RED = { color: "#b91c1c" };
export function EntryForm({ entry: e, seed, day, frOrders, entries, names, onNewCarrier, onClose, onSaved, onCancel, onAnother }) {
  const { tpoOrders, tpoParties, frPartners, partyProfiles, tpoProducts, tpoCommercials, partyAddresses, dispatchEntryOrders } = useData();
  const [fullRange, setFullRange] = useState(false);
  const [f, setF] = useState({ units: e?.units ?? "", ship_to: e?.ship_to || "", ship_label: e?.ship_to_label || "", payment_note: e?.payment_note || "", tpo_party_id: (e || seed)?.tpo_party_id || "", fr_partner_code: (e || seed)?.fr_partner_code || "", source: (e || seed)?.source || "tp", party_name: (e || seed)?.party_name || "", ref_no: e?.ref_no || "", product: (e || seed)?.product || "", cases: e?.cases ?? "", amount: e?.amount ?? "", received: e?.received ?? "", pi_shared: !!e?.pi_shared, instruction: e?.instruction || "", transporter: e?.transporter || "", note: e?.note || "", tick: e ? !!e.plan_date : true, fr_order_id: e?.fr_order_id || "", tpo_order_id: (e || seed)?.tpo_order_id || "" });
  const [newAddr, setNewAddr] = useState(null);
  const [docs, setDocs] = useState({ invoice: null, bilty: null });
  const openDoc = async (path) => { const u = await proofUrl(path); if (u) window.open(u, "_blank", "noopener"); else toast("Could not open the file.", "err"); };
  const DOCS = [["invoice", "Invoice (PDF)", "application/pdf", e?.invoice_path], ["bilty", "Builty / LR copy", "application/pdf,image/jpeg,image/png,image/webp", e?.bilty_path]];
  const myLines = (e ? dispatchEntryOrders.rows.filter((l) => l.entry_id === e.id) : []);
  const [lines, setLines] = useState(() => { const o = {}; if (myLines.length) myLines.forEach((l) => { o[l.order_id] = { cases: String(l.cases), units: l.units ?? "" }; }); else if (e?.tpo_order_id) o[e.tpo_order_id] = { cases: String(e.cases ?? ""), units: e.units ?? "" }; else if (seed?.tpo_order_id) o[seed.tpo_order_id] = { cases: "", units: "" }; return o; });
  const setLine = (id, k, v) => setLines((x) => ({ ...x, [id]: { ...(x[id] || { cases: "", units: "" }), [k]: v } }));
  const toggleLine = (id) => setLines((x) => { const n = { ...x }; if (n[id]) delete n[id]; else n[id] = { cases: "", units: "" }; return n; });
  const [busy, setBusy] = useState(false); const set = (k) => (ev) => setF((x) => ({ ...x, [k]: ev.target.type === "checkbox" ? ev.target.checked : ev.target.value }));
  const used = new Set(entries.filter((x) => x.fr_order_id && !x.cancelled_at && x.id !== e?.id).map((x) => x.fr_order_id));
  const open = frOrders.filter((o) => !o.dispatched_at && !used.has(o.id) && !["Rejected", "Cancelled", "Delivered"].includes(o.status));
  const known = useMemo(() => [...new Set([...entries.map((x) => x.party_name), ...tpoOrders.rows.map((o) => o.company_name)].filter(Boolean))].sort(), [entries, tpoOrders.rows]);
  const opts = useMemo(() => partyOptions(f.source, tpoParties.rows, frPartners.rows), [f.source, tpoParties.rows, frPartners.rows]);
  const master = linkedParty({ source: f.source, tpo_party_id: f.tpo_party_id, fr_partner_code: f.fr_partner_code }, tpoParties.rows, frPartners.rows);
  const linkTo = (p, fill) => setF((x) => { const kind = x.source; const pr = partyProfiles.rows.find((r) => (kind === "fr" ? r.fr_partner_code === p.code : r.tpo_party_id === p.id)); const next = { ...x, party_name: p.name, tpo_party_id: kind === "tp" ? p.id : "", fr_partner_code: kind === "fr" ? p.code : "" }; return fill ? applyPrefill(next, dispatchPrefill(kind, p, pr)) : next; });
  const typeParty = (v) => { const m = matchByName(v, f.source, tpoParties.rows, frPartners.rows); if (m && v.trim()) linkTo(m, !e); else setParty(v); };
  const setParty = (v) => setF((x) => { const lk = tpoOrders.rows.find((o) => o.id === x.tpo_order_id); const keep = !lk || String(lk.company_name || "").trim().toLowerCase() === v.trim().toLowerCase(); const same = norm(v) === norm(x.party_name); return { ...x, party_name: v, tpo_order_id: keep ? x.tpo_order_id : "", tpo_party_id: same ? x.tpo_party_id : "", fr_partner_code: same ? x.fr_partner_code : "" }; });
  const pickFr = (id) => { const o = open.find((x) => x.id === id); if (!o) { setF((x) => ({ ...x, fr_order_id: "" })); return; }
    setF((x) => applyPrefill({ ...x, fr_partner_code: frPartners.rows.some((p) => p.code === o.party_code) ? o.party_code : "", tpo_party_id: "", fr_order_id: o.id, party_name: o.party_name || x.party_name, ref_no: o.invoice_no || o.proforma_no || o.id, amount: o.net_payable ?? "", received: o.payment_amount ?? "", pi_shared: ["Proforma Sent", "Proforma Accepted", "Payment Received", "Processing"].includes(o.status), cases: o.cases || x.cases, transporter: o.transporter || x.transporter }, (() => { const p = frPartners.rows.find((q) => q.code === o.party_code); return p ? dispatchPrefill("fr", p, partyProfiles.rows.find((r) => r.fr_partner_code === p.code)) : {}; })())); };
  const prod = useMemo(() => partyProducts(f.source === "tp" ? f.tpo_party_id : "", tpoOrders.rows, tpoCommercials.rows, tpoProducts.rows), [f.source, f.tpo_party_id, tpoOrders.rows, tpoCommercials.rows, tpoProducts.rows]);
  const chooseProduct = (name) => setF((x) => ({ ...x, product: name }));
  const partyOrders = useMemo(() => { if (f.source !== "tp") return []; const nm = norm(f.party_name); return tpoOrders.rows.filter((o) => !o.deleted_at && (lines[o.id] || (!["Closed", "Cancelled"].includes(o.order_status) && o.batch_status !== "Order Closed")) && (f.tpo_party_id ? o.party_id === f.tpo_party_id : nm && norm(o.company_name) === nm)).sort((a, b) => String(a.brand_name).localeCompare(String(b.brand_name))); }, [f.source, f.tpo_party_id, f.party_name, tpoOrders.rows, lines]);
  const others = useMemo(() => entries.filter((x) => x.id !== e?.id), [entries, e?.id]);
  const otherLines = useMemo(() => dispatchEntryOrders.rows.filter((l) => l.entry_id !== e?.id), [dispatchEntryOrders.rows, e?.id]);
  const lineIds = Object.keys(lines).filter((id) => partyOrders.some((o) => o.id === id));
  const lineBoxes = lineIds.reduce((t, id) => t + Math.round(num(lines[id].cases) || 0), 0);
  useEffect(() => { setLines((x) => { const keep = Object.keys(x).filter((id) => partyOrders.some((o) => o.id === id)); return keep.length === Object.keys(x).length ? x : Object.fromEntries(keep.map((id) => [id, x[id]])); }); }, [partyOrders]); // eslint-disable-line
  const addrOpts = useMemo(() => { const kind = f.source === "fr" ? "franchisee" : "third_party"; const base = master; if (!base) return []; const pr = partyProfiles.rows.find((r) => (f.source === "fr" ? r.fr_partner_code === base.code : r.tpo_party_id === base.id)); const main = view(kind, base, pr).delivery_address; const saved = partyAddresses.rows.filter((a) => (f.source === "fr" ? a.fr_partner_code === base.code : a.tpo_party_id === base.id)); return addressOptions(main, saved); }, [master, f.source, partyProfiles.rows, partyAddresses.rows]);
  useEffect(() => { if (!e && !f.ship_to && addrOpts.length && addrOpts[0].key === "main") setF((x) => x.ship_to ? x : { ...x, ship_to: addrOpts[0].address, ship_label: addrOpts[0].label }); }, [addrOpts]); // eslint-disable-line
  const shipKey = newAddr ? "__new" : (addrOpts.find((a) => a.address === f.ship_to)?.key || (f.ship_to ? "__keep" : ""));
  const pickShip = (k) => { if (k === "__new") { setNewAddr({ label: "", address: "" }); return; } setNewAddr(null); if (k === "__keep") return; const a = addrOpts.find((x) => x.key === k); setF((x) => ({ ...x, ship_to: a ? a.address : "", ship_label: a ? a.label : "" })); };
  const picked = open.find((o) => o.id === f.fr_order_id);
  const save = async () => {
    const useLines = f.source === "tp" && lineIds.length > 0;
    const cases = useLines ? lineBoxes : Math.round(num(f.cases) || 0);
    if (!f.party_name.trim()) { toast("Enter the party name.", "err"); return; }
    if (cases < 1) { toast("Enter the number of boxes (1 or more).", "err"); return; }
    if (useLines) for (const id of lineIds) { const o = partyOrders.find((x) => x.id === id); const l = lines[id]; if (!(Math.round(num(l.cases)) >= 1)) { toast(`Enter the boxes of ${o?.brand_name || "each item"} (1 or more), or untick it.`, "err"); return; } if (l.units !== "" && !(num(l.units) > 0)) { toast(`Pieces of ${o?.brand_name || "an item"} must be more than 0, or leave them empty.`, "err"); return; } }
    let shipTo = f.ship_to.trim(), shipLabel = f.ship_label.trim();
    if (newAddr) { if (!newAddr.address.trim() || !newAddr.label.trim()) { toast("Give the new address a short name and the full address.", "err"); return; } shipTo = newAddr.address.trim(); shipLabel = newAddr.label.trim(); }
    setBusy(true);
    if (newAddr && master) { const ins = await supabase.from("party_addresses").insert({ tpo_party_id: f.source === "tp" ? master.id : null, fr_partner_code: f.source === "fr" ? master.code : null, label: shipLabel, address: shipTo }); if (ins.error) { setBusy(false); toast(ins.error.message, "err"); return; } partyAddresses.reload(); }
    if (useLines) for (const id of lineIds) { const o = partyOrders.find((x) => x.id === id); const t = lines[id].total; const tn = t === "" || t == null ? null : Math.round(num(t)); if (o && tn && tn > 0 && tn !== (o.total_boxes ?? null)) { const u = await supabase.from("tpo_orders").update({ total_boxes: tn }).eq("id", id); if (u.error) { setBusy(false); toast(u.error.message, "err"); return; } tpoOrders.reload(); } }
    const tr = await resolveCarrier(f.transporter, names, onNewCarrier); if (!tr.ok) { setBusy(false); return; }
    const row = { source: f.source, party_name: f.party_name.trim(), ref_no: txt(f.ref_no), product: txt(f.product) || (useLines ? txt(lineIds.map((id) => partyOrders.find((o) => o.id === id)?.brand_name).filter(Boolean).join(", ")) : null), cases, amount: num(f.amount), received: num(f.received), pi_shared: f.pi_shared, instruction: txt(f.instruction), transporter: tr.name, note: txt(f.note), fr_order_id: f.source === "fr" ? txt(f.fr_order_id) : null, tpo_order_id: f.source === "tp" ? (useLines ? lineIds[0] : null) : null, tpo_party_id: f.source === "tp" ? txt(f.tpo_party_id) : null, fr_partner_code: f.source === "fr" ? txt(f.fr_partner_code) : null, units: null, ship_to: txt(shipTo), ship_to_label: txt(shipLabel), payment_note: txt(f.payment_note) };
    if (!e) row.plan_date = f.tick ? day : null; else if (!e.dispatched_on) row.plan_date = f.tick ? (e.plan_date || day) : null;
    const r = e ? await supabase.from("dispatch_entries").update(row).eq("id", e.id) : await supabase.from("dispatch_entries").insert(row).select("id").single();
    if (r.error) { setBusy(false); toast(r.error.message, "err"); return; }
    const entryId = e ? e.id : r.data.id;
    if (myLines.length || useLines) {
      const d = await supabase.from("dispatch_entry_orders").delete().eq("entry_id", entryId); if (d.error) { setBusy(false); toast(d.error.message, "err"); return; }
      if (useLines) { const ins = await supabase.from("dispatch_entry_orders").insert(lineIds.map((id) => ({ entry_id: entryId, order_id: id, cases: Math.round(num(lines[id].cases)), units: lines[id].units === "" ? null : num(lines[id].units) }))); if (ins.error) { setBusy(false); toast(`The bill is saved, but its items were not: ${ins.error.message}`, "err"); onSaved(); return; } }
      dispatchEntryOrders.reload(); tpoOrders.reload();
    }
    for (const [kind] of DOCS) { const file = docs[kind]; if (!file) continue;
      const up = await uploadOrderDoc(entryId, file, kind); if (up.error) { setBusy(false); toast(`Saved, but the ${kind === "invoice" ? "invoice" : "builty"} was not uploaded: ${up.error}`, "err"); onSaved(); return; }
      const w = await supabase.from("dispatch_entries").update({ [kind === "invoice" ? "invoice_path" : "bilty_path"]: up.path }).eq("id", entryId); if (w.error) { setBusy(false); toast(w.error.message, "err"); onSaved(); return; } }
    setBusy(false); toast(e ? "Saved" : "Boxes added"); onSaved();
  };
  const multi = !e && !!seed?.multi; // opened with "One invoice for several orders": the orders come first
  const ordersCard = f.source === "tp" && (partyOrders.length > 0
        ? <div className="fx-card" style={{ margin: "8px 0", padding: 8 }}>
            <b>Orders on this bill</b> <span className="small-muted">One invoice and builty can cover several orders of this party: tick each item and enter its boxes and pieces.</span>
            <table className="tbl" style={{ marginTop: 6 }}><thead><tr><th /><th>Item</th><th className="r">Ordered</th><th className="r">Balance</th><th>Boxes</th><th>Pieces</th><th title="Needed only when pieces are not entered">Order's total boxes</th></tr></thead>
              <tbody>{partyOrders.map((o) => { const on = !!lines[o.id]; const pg = orderProgress(o, others, otherLines); const l = lines[o.id] || { cases: "", units: "" }; return (
                <tr key={o.id}><td><input type="checkbox" checked={on} onChange={() => toggleLine(o.id)} /></td>
                  <td><b>{o.brand_name}</b>{o.pack_size ? ` · ${o.pack_size}` : ""}<div className="small-muted">{o.order_date ? `Ordered ${fmtDate(o.order_date)} · ` : ""}{o.batch_status}{pg.count ? ` · ${progressText(pg)}` : ""}</div></td>
                  <td className="r">{o.order_qty || "—"}</td>
                  <td className="r">{pg.balanceUnits != null ? pg.balanceUnits : "—"}{pg.over && <div style={{ color: "#b91c1c" }}>over</div>}</td>
                  <td><input className="form-inp" style={{ width: 70 }} inputMode="numeric" disabled={!on} value={l.cases} onChange={(ev) => setLine(o.id, "cases", ev.target.value.replace(/[^0-9]/g, ""))} /></td>
                  <td><input className="form-inp" style={{ width: 90 }} inputMode="decimal" disabled={!on} value={l.units} onChange={(ev) => setLine(o.id, "units", ev.target.value)} placeholder={pg.unit || "pcs"} /></td>
                  <td><input className="form-inp" style={{ width: 80 }} inputMode="numeric" disabled={!on} value={l.total ?? (o.total_boxes ?? "")} onChange={(ev) => setLine(o.id, "total", ev.target.value.replace(/[^0-9]/g, ""))} /></td></tr>); })}</tbody></table>
            <div className="small-muted" style={{ marginTop: 4 }}>Each order closes by itself when all of it has been dispatched: counted in pieces if you enter pieces, otherwise in boxes against the order's total boxes. {lineIds.length > 0 ? `This bill: ${lineIds.length} item${lineIds.length === 1 ? "" : "s"}, ${lineBoxes} boxes.` : "Tick nothing to enter a bill that is not tied to an order."}</div>
          </div>
        : <div className="small-muted" style={{ margin: "6px 0" }}>{master || f.party_name.trim() ? "This party has no open order to tick. The bill will not be tied to an order." : "Choose the party to see its open orders."}</div>);
  return (
    <Modal wide title={e ? "Edit bill" : multi ? `One invoice for several orders · ${f.party_name}` : "Add boxes ready for dispatch"} onClose={onClose} actions={<>{onCancel && <button className="btn-ghost" style={{ marginRight: "auto", color: "#b91c1c" }} onClick={onCancel}>Remove this bill…</button>}{onAnother && <button className="btn-ghost" onClick={onAnother}>＋ Another consignment of this order</button>}<button className="btn-ghost" onClick={onClose}>Close</button><button className="btn-primary" onClick={save} disabled={busy}>{busy ? "Saving…" : "Save"}</button></>}>
      {multi && <><div className="rg-note" style={{ marginBottom: 8 }}>1. Tick the orders on this invoice and type the boxes and pieces of each. 2. Type the invoice number and upload the invoice once. 3. Press Save, then “Mark dispatched…”.{partyOrders.length < 2 ? " This party has no other open order now." : ""}</div>{ordersCard}</>}
      {!multi && <div className="fx-tabs" style={{ marginTop: 0 }}>{[["tp", "Third-party"], ["fr", "Franchisee"]].map(([k, l]) => <button key={k} className={f.source === k ? "on" : ""} onClick={() => setF((x) => x.source === k ? x : ({ ...x, source: k, tpo_party_id: "", fr_partner_code: "" }))}>{l}</button>)}</div>}
      {f.source === "fr" && !e && (open.length > 0
        ? <Field label="From the console (franchisee app)" hint="Fills party, invoice and value from the order; you still type the number of boxes."><select className="form-inp" value={f.fr_order_id} onChange={(ev) => pickFr(ev.target.value)}><option value="">— choose an order, or type below —</option>{open.map((o) => <option key={o.id} value={o.id}>{o.party_name} · {o.id} · {o.status}</option>)}</select></Field>
        : <div className="rg-note">No franchisee orders have been loaded yet. Press ↻ Franchisee orders on the board, or type the bill here.</div>)}
      {picked && frStatusNote(picked.status) && <div className="rg-note amber">{frStatusNote(picked.status)}: the party may not have accepted the proforma yet.</div>}
      <div className="form-grid">
        <Field label="Party name"><span className="dp-clearwrap"><input className="form-inp" list="dp-parties" value={f.party_name} onChange={(ev) => typeParty(ev.target.value)} onFocus={(ev) => { ev.target.select(); ev.target.dataset.fresh = "1"; }} onMouseUp={(ev) => { if (ev.target.dataset.fresh) { ev.preventDefault(); delete ev.target.dataset.fresh; } }} placeholder="Type or choose a party" />{f.party_name && <button type="button" className="dp-clear" title="Clear the party" aria-label="Clear the party" onClick={() => setParty("")}>✕</button>}</span><datalist id="dp-parties">{opts.map((o) => <option key={o.key} value={o.name}>{o.sub}</option>)}{known.filter((n) => !opts.some((o) => o.name === n)).map((n) => <option key={n} value={n} />)}</datalist>{f.party_name.trim() && (master ? <div className="small-muted" style={{ color: "#15803d" }}>✓ Linked to the Party master{[master.city, master.location].filter(Boolean)[0] ? ` · ${[master.city, master.location].filter(Boolean)[0]}` : ""}. <button type="button" className="btn-ghost" style={{ padding: "0 6px" }} onClick={() => linkTo(master, true)}>Fill dispatch details from master</button></div> : <div className="small-muted" style={{ color: "#b45309" }}>Not in the Party master: type the full name as in the master to link it.</div>)}</Field>
        <Field label="Invoice / proforma no."><input className="form-inp" value={f.ref_no} onChange={set("ref_no")} /></Field>
        <Field label={f.source === "tp" && lineIds.length ? "Boxes on this bill (total of the items)" : "Boxes (cases)"}><input className="form-inp" inputMode="numeric" value={f.source === "tp" && lineIds.length ? String(lineBoxes) : f.cases} onChange={set("cases")} disabled={f.source === "tp" && lineIds.length > 0} /></Field>
        <Field label="Product (optional)"><input className="form-inp" value={f.product} onChange={set("product")} />
          {(prod.ordered.length > 0 || prod.range.length > 0) && <div className="small-muted" style={{ marginTop: 4 }}>
            {prod.ordered.length === 0 && "No open order for this party. "}
            {prod.range.length > 0 && <div><button type="button" className="btn-ghost" style={{ padding: "0 6px" }} onClick={() => setFullRange((v) => !v)}>{fullRange ? "Hide full product range" : `Show full product range (${prod.range.length})`}</button>
              {fullRange && <div>{prod.range.map((o) => <button key={o.key} type="button" className="btn-ghost" style={{ padding: "1px 8px", margin: "2px 4px 2px 0", border: "1px solid #e2e8f0", borderRadius: 12 }} onClick={() => chooseProduct(o.name)}>{o.label}{o.ordered ? " ●" : ""}</button>)}</div>}</div>}
          </div>}</Field>
        <Field label="Bill value ₹"><input className="form-inp" inputMode="decimal" value={f.amount} onChange={set("amount")} /></Field>
        <Field label="Payment received ₹"><input className="form-inp" inputMode="decimal" value={f.received} onChange={set("received")} /></Field>
        <Field label="How to send" hint="e.g. BY HAND, TCI EXPRESS, client will pick up"><input className="form-inp" value={f.instruction} onChange={set("instruction")} /></Field>
        <Field label="Transporter / courier (if known)"><input className="form-inp" list="dp-carriers" value={f.transporter} onChange={set("transporter")} placeholder="Choose or type" /><CarrierList names={names} /></Field>
        <Field label="Payment released against (optional)" hint="e.g. advance of ₹50,000"><input className="form-inp" value={f.payment_note} onChange={set("payment_note")} /></Field>
      </div>
      {!multi && ordersCard}
      <Field label="Ship to (delivery address of this consignment)" hint={master ? "Choose from the Party master, or add a new address; it is saved for next time." : "Choose the party from the list to pick its saved addresses."}>
        <select className="form-inp" value={shipKey} onChange={(ev) => pickShip(ev.target.value)}>
          <option value="">— not set —</option>
          {f.ship_to && shipKey === "__keep" && <option value="__keep">{f.ship_label ? `${f.ship_label}: ` : ""}{f.ship_to.slice(0, 80)}</option>}
          {addrOpts.map((a) => <option key={a.key} value={a.key}>{a.label}: {a.address.slice(0, 80)}</option>)}
          <option value="__new">＋ Add a new address…</option>
        </select>
        {newAddr && <div className="form-grid" style={{ marginTop: 6 }}><input className="form-inp" placeholder="Short name, e.g. Indore warehouse" value={newAddr.label} onChange={(ev) => setNewAddr((x) => ({ ...x, label: ev.target.value }))} /><input className="form-inp" placeholder="Full address with PIN" value={newAddr.address} onChange={(ev) => setNewAddr((x) => ({ ...x, address: ev.target.value }))} /></div>}
        {newAddr && !master && <div className="small-muted" style={{ color: "#b45309" }}>The party is not in the Party master, so this address is used for this consignment only.</div>}
      </Field>
      <div className="dp-checks"><label><input type="checkbox" checked={f.pi_shared} onChange={set("pi_shared")} /> Proforma shared with the party</label><label><input type="checkbox" checked={f.tick} onChange={set("tick")} disabled={!!e?.dispatched_on} /> Party approved: tick for dispatch {e?.plan_date ? "(already ticked)" : "on the day shown"}</label></div>
      <Field label="Invoice and builty / LR copy (optional)" hint="Invoice: PDF. Builty / LR copy: PDF or photo. Up to 8 MB each. Saved with this consignment when you press the save button.">
        <div style={{ display: "flex", gap: 14, alignItems: "center", flexWrap: "wrap" }}>
          {DOCS.map(([k, t, acc, path]) => <div key={k} style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
            <b style={{ fontSize: 13 }}>{docs[k] || path ? "✔" : "○"} {t}</b>
            {docs[k] && <span className="small-muted">{docs[k].name}</span>}
            {path && !docs[k] && <button type="button" className="btn-ghost sm" onClick={() => openDoc(path)}>📎 Open</button>}
            <label className="btn-ghost sm" style={{ cursor: "pointer" }}>{docs[k] || path ? "Replace" : "⬆ Upload"}<input type="file" accept={acc} style={{ display: "none" }} onChange={(ev) => { const fl = ev.target.files[0]; ev.target.value = ""; if (fl) setDocs((x) => ({ ...x, [k]: fl })); }} /></label>
            {docs[k] && <button type="button" className="icon-btn" title="Remove the chosen file" onClick={() => setDocs((x) => ({ ...x, [k]: null }))}>✕</button>}
          </div>)}
        </div></Field>
      <Field label="Note (optional)"><input className="form-inp" value={f.note} onChange={set("note")} /></Field>
    </Modal>
  );
}

// one list of carriers: match what was typed to the list, add it when it is new (capitals, like the rest), refuse an unclear short name
async function resolveCarrier(input, names, onNew) {
  const m = matchTransporter(input, names);
  if (m.kind === "none") return { ok: true, name: null };
  if (m.kind === "ambiguous") { toast(`Which carrier? ${m.options.join(" / ")}. Choose one from the list.`, "err"); return { ok: false }; }
  if (m.kind === "new") { await supabase.from("dispatch_transporters").insert({ name: m.name, source: "hub" }); toast(`“${m.name}” added to the transporter list`); onNew?.(); }
  return { ok: true, name: m.name };
}
const CarrierList = ({ names }) => <datalist id="dp-carriers">{names.map((n) => <option key={n} value={n} />)}</datalist>;

function DispatchForm({ rows, names, onNewCarrier, onClose, onSaved }) {
  const one = rows.length === 1 ? rows[0] : null; const again = !!one?.dispatched_on;
  const [on, setOn] = useState(one?.dispatched_on || istDate()); const [tr, setTr] = useState(one?.transporter || (rows.every((e) => e.transporter === rows[0].transporter) ? rows[0].transporter || "" : ""));
  const [lr, setLr] = useState(one?.lr_no || ""); const [lrDate, setLrDate] = useState(one?.lr_date || ""); const [veh, setVeh] = useState(one?.vehicle_no || ""); const [ew, setEw] = useState(one?.eway_no || ""); const [busy, setBusy] = useState(false);
  const boxes = rows.reduce((s, e) => s + (Number(e.cases) || 0), 0);
  const save = async () => { setBusy(true);
    const c = await resolveCarrier(tr, names, onNewCarrier); if (!c.ok) { setBusy(false); return; }
    const change = { dispatched_on: on, ...(c.name ? { transporter: c.name } : {}), ...(one ? { lr_no: txt(lr), lr_date: txt(lrDate), vehicle_no: txt(veh), eway_no: txt(ew) } : {}) };
    const r = await run(supabase.from("dispatch_entries").update(change).in("id", rows.map((e) => e.id)), again ? "Dispatch details saved" : `${rows.length} bill${rows.length > 1 ? "s" : ""} marked dispatched`); setBusy(false); if (r.ok) onSaved(); };
  return (
    <Modal title={again ? `Dispatch details: ${one.party_name} · ${boxes} boxes` : `Mark dispatched: ${rows.length} bill${rows.length > 1 ? "s" : ""} · ${boxes} boxes`} onClose={onClose} actions={<><button className="btn-ghost" onClick={onClose}>Close</button><button className="btn-primary" onClick={save} disabled={busy}>{busy ? "Saving…" : again ? "Save details" : "Mark dispatched"}</button></>}>
      <div className="small-muted" style={{ marginBottom: 8 }}>{rows.map((e) => e.party_name).slice(0, 6).join(" · ")}{rows.length > 6 ? ` … +${rows.length - 6}` : ""}</div>
      <div className="form-grid"><Field label="Dispatched on"><input type="date" className="form-inp" value={on} onChange={(e) => setOn(e.target.value)} /></Field>
        <Field label="Transporter / courier" hint="Choose from the list, or type a new one"><input className="form-inp" list="dp-carriers" value={tr} onChange={(e) => setTr(e.target.value)} placeholder="Choose or type" /><CarrierList names={names} /></Field>
        {one && <><Field label="LR / builty no."><input className="form-inp" value={lr} onChange={(e) => setLr(e.target.value)} /></Field>
          <Field label="LR / builty date"><input type="date" className="form-inp" value={lrDate} onChange={(e) => setLrDate(e.target.value)} /></Field>
          <Field label="Vehicle no."><input className="form-inp" value={veh} onChange={(e) => setVeh(e.target.value)} /></Field>
          <Field label="E-way bill no."><input className="form-inp" value={ew} onChange={(e) => setEw(e.target.value)} /></Field></>}</div>
      <div className="small-muted">{one ? "The LR can be added later: open Details on the dispatched bill when the builty arrives." : "LR, vehicle and e-way bill are typed one bill at a time."} The invoice and builty are sent to the party with “Send to party…” beside the bill.</div>
    </Modal>
  );
}

// a bill / consignment taken off with a reason: before or after it was dispatched. Nothing is erased (dispatch_log keeps who, when and why).
function CancelForm({ entry: e, onClose, onSaved }) {
  const { dispatchEntries, dispatchEntryOrders, tpoOrders } = useData();
  const [why, setWhy] = useState(""); const [busy, setBusy] = useState(false);
  const ids = orderIdsOf(e, dispatchEntryOrders.rows), orders = ids.map((id) => tpoOrders.rows.find((o) => o.id === id)).filter(Boolean);
  const twin = ids.flatMap((id) => sameDocket(id, e, dispatchEntries.rows, dispatchEntryOrders.rows))[0];
  const closed = orders.some((o) => o.order_status === "Closed" || o.batch_status === "Order Closed");
  const save = async () => { if (!why.trim()) { toast("Please type the reason.", "err"); return; } setBusy(true); const r = await run(supabase.from("dispatch_entries").update({ cancelled_at: new Date().toISOString(), cancel_reason: why.trim(), plan_date: null }).eq("id", e.id), "Removed"); setBusy(false); if (r.ok) onSaved(); };
  return (
    <Modal title={`Remove: ${e.party_name} · ${e.cases} box${Number(e.cases) === 1 ? "" : "es"}`} onClose={onClose} actions={<><button type="button" className="btn-ghost" onClick={onClose}>Keep it</button><button type="button" className="btn-danger" onClick={save} disabled={busy}>{busy ? "Removing…" : "Remove"}</button></>}>
      <div style={{ marginBottom: 8 }}><b>{e.product || "—"}</b> · {e.dispatched_on ? `sent ${fmtDate(e.dispatched_on)}` : "not dispatched yet"}{e.ref_no ? ` · invoice ${e.ref_no}` : " · no invoice number"}{e.lr_no ? ` · LR ${e.lr_no}` : ""}</div>
      {twin && <div className="rg-note amber" style={{ marginBottom: 8 }}>The same docket is also on: {twin.cases} box{Number(twin.cases) === 1 ? "" : "es"}, {twin.dispatched_on ? `sent ${fmtDate(twin.dispatched_on)}` : "not dispatched"}, {twin.ref_no ? `invoice ${twin.ref_no}` : "no invoice number"}. That one stays. Remove the entry that has fewer details.</div>}
      {orders.length > 1 && <div className="rg-note amber" style={{ marginBottom: 8 }}>⚠ This bill has {orders.length} orders on it: {orders.map((o) => o.brand_name).join(", ")}. It is removed from all of them.</div>}
      {closed && <div className="rg-note amber" style={{ marginBottom: 8 }}>The order is closed and stays closed. If goods are still to go, open the order again after this.</div>}
      <div className="small-muted" style={{ marginBottom: 8 }}>It will not be counted any more. The reason and your name are kept.</div>
      <Field label="Why?"><input className="form-inp" value={why} onChange={(x) => setWhy(x.target.value)} placeholder="For example: entered twice" autoFocus /></Field>
      {twin && !why && <button type="button" className="btn-ghost sm" onClick={() => setWhy("Entered twice")}>Entered twice</button>}
    </Modal>
  );
}


// the consignments of one third-party order, shown in the order's form; new ones start from here too
export function Consignments({ order }) {
  const { dispatchEntries, frOrders, dispatchTransporters, tpoOrders, dispatchEntryOrders } = useData();
  const names = useMemo(() => dispatchTransporters.rows.filter((r) => r.active !== false).map((r) => r.name), [dispatchTransporters.rows]);
  const live = tpoOrders.rows.find((o) => o.id === order.id) || order;
  const p = useMemo(() => orderProgress(live, dispatchEntries.rows, dispatchEntryOrders.rows), [live, dispatchEntries.rows, dispatchEntryOrders.rows]);
  const [form, setForm] = useState(null); const [details, setDetails] = useState(null); const [editing, setEditing] = useState(null); const [removing, setRemoving] = useState(null);
  const sends = useSends();
  const seed = { source: "tp", party_name: live.company_name || "", tpo_party_id: live.party_id || "", tpo_order_id: live.id, product: live.brand_name || "" };
  const more = tpoOrders.rows.filter((o) => o.id !== live.id && !o.deleted_at && !["Closed", "Cancelled"].includes(o.order_status) && o.batch_status !== "Order Closed" && (live.party_id ? o.party_id === live.party_id : norm(o.company_name) === norm(live.company_name))).length;
  const rows = [...p.parts].sort((a, b) => String(a.entry.created_at).localeCompare(String(b.entry.created_at)));
  return (<>
    <h4 className="tp-h">Consignments (dispatch board)</h4>
    <div className="small-muted" style={{ marginBottom: 6 }}>{p.count ? `${progressText(p) || `${p.count} consignment${p.count === 1 ? "" : "s"}`}.` : "Nothing is booked for dispatch yet."} The order closes by itself when everything has been dispatched.</div>
    {rows.map((x, i) => { const e = x.entry; return <div key={e.id} className="cns-row">{e.dispatched_on ? "🚚" : "📦"} <b>#{i + 1}</b> · {e.dispatched_on ? `sent ${fmtDate(e.dispatched_on)}` : e.plan_date ? `ticked for ${fmtDate(e.plan_date)}` : "ready, not ticked"} · {x.cases} box{x.cases === 1 ? "" : "es"}{x.units ? ` · ${x.units} ${p.unit || "pcs"}` : ""}{e.ref_no ? ` · invoice ${e.ref_no}` : ""}{e.instruction || e.transporter ? ` · ${[e.instruction, e.transporter].filter(Boolean).join(" / ")}` : ""}{e.lr_no ? ` · LR ${e.lr_no}` : ""}{e.ship_to ? ` · to ${e.ship_to}` : ""}{e.payment_note ? ` · ${e.payment_note}` : ""} <button type="button" className="fx-mini" style={{ marginLeft: 6 }} onClick={() => setEditing(e)}>Edit</button> <button type="button" className="fx-mini" onClick={() => setDetails([e])}>{e.dispatched_on ? "Dispatch details" : "Mark dispatched…"}</button>{!isConsoleLinked(e) && <button type="button" className="fx-mini" style={RED} title="Take this consignment off, for example when it was entered twice" onClick={() => setRemoving(e)}>Remove…</button>}<ConsignSend entry={e} orderId={live.id} sends={sends} /></div>; })}
    <div className="small-muted" style={{ marginTop: 4 }}>After adding a consignment, press <b>Mark dispatched…</b> to enter the transporter and LR number. Then add its invoice and builty here and send them to the party.</div>
    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "6px 0 12px" }}><button type="button" className="btn-ghost sm" onClick={() => setForm({})}>＋ Add a consignment</button>
      <button type="button" className="btn-primary sm" title="One invoice and builty for two or more orders of this party" onClick={() => setForm({ multi: true })}>🧾 One invoice for several orders{more ? ` (${more} more open)` : ""}</button></div>
    {form && <EntryForm entry={null} seed={{ ...seed, ...(form.multi ? { multi: true, product: "" } : {}) }} day={istDate()} frOrders={frOrders.rows} entries={dispatchEntries.rows} names={names} onNewCarrier={() => dispatchTransporters.reload()} onCancel={null} onClose={() => setForm(null)} onSaved={() => { setForm(null); dispatchEntries.reload(); tpoOrders.reload(); }} />}
    {editing && <EntryForm entry={editing} day={istDate()} frOrders={frOrders.rows} entries={dispatchEntries.rows} names={names} onNewCarrier={() => dispatchTransporters.reload()} onCancel={null} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); dispatchEntries.reload(); tpoOrders.reload(); }} />}
    {removing && <CancelForm entry={removing} onClose={() => setRemoving(null)} onSaved={() => { setRemoving(null); dispatchEntries.reload(); tpoOrders.reload(); }} />}
    {details && <DispatchForm rows={details} names={names} onNewCarrier={() => dispatchTransporters.reload()} onClose={() => setDetails(null)} onSaved={() => { setDetails(null); dispatchEntries.reload(); tpoOrders.reload(); }} />}
  </>);
}
