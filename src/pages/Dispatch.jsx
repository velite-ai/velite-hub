import { useMemo, useState } from "react";
import { supabase } from "../supabase";
import { useData, run, toast } from "../lib/data";
import { fmtDate } from "../lib/dates";
import { Empty, Field, Modal } from "../components/ui";
import { downloadCsv } from "../lib/csv";
import { npdPdf } from "../lib/npdPdf";
import { SRC, istDate, addDays, isGoing, isCarried, isBalance, dayStats, warnings, history, sortRows, frStatusNote } from "../lib/dispatch";

// Dispatch board (Beta): the boxes and bills going out today, franchisee and third-party together.
// One row = one invoice. Ticking a row for a day = the sheet's "Today Dispatch" tick; it stays ticked until the row is dispatched.
const txt = (v) => { const s = String(v ?? "").trim(); return s || null; };
const num = (v) => { const s = String(v ?? "").replace(/,/g, "").trim(); if (!s) return null; const n = Number(s); return Number.isFinite(n) ? n : null; };
const inr = (v) => (v == null || v === "" ? "—" : `₹${Number(v).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`);
const dayName = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "long", timeZone: "UTC" });
const WARN_COL = { pi: "#b45309", pay: "#b91c1c", how: "#6b7280" };

export default function Dispatch() {
  const { dispatchEntries, frOrders, me } = useData();
  const entries = dispatchEntries.rows;
  const today = istDate();
  const [day, setDay] = useState(today); const [tab, setTab] = useState("today");
  const [form, setForm] = useState(null); const [dispatching, setDispatching] = useState(null); const [cancelling, setCancelling] = useState(null); const [sel, setSel] = useState({});
  const [q, setQ] = useState(""); const [src, setSrc] = useState("all");
  const stats = useMemo(() => dayStats(entries, day), [entries, day]);
  const match = (e) => (src === "all" || e.source === src) && (!q.trim() || `${e.party_name} ${e.ref_no || ""} ${e.product || ""}`.toLowerCase().includes(q.trim().toLowerCase()));
  const live = entries.filter((e) => !e.cancelled_at);
  const going = sortRows(live.filter((e) => isGoing(e, day) && !e.dispatched_on && match(e)));
  const gone = sortRows(live.filter((e) => e.dispatched_on === day && match(e)));
  const ready = sortRows(live.filter((e) => isBalance(e, day) && match(e)));
  const hist = useMemo(() => history(entries, addDays(today, -60), today), [entries, today]);
  const isToday = day === today;
  const [syncing, setSyncing] = useState(false);
  const syncConsole = async () => { setSyncing(true); try { const r = await supabase.functions.invoke("dispatch-sync", { body: {} }); let msg = r.error?.message; try { const j = await r.error?.context?.json?.(); if (j?.error) msg = j.error; } catch { /* keep message */ } if (msg || r.data?.error) toast(msg || r.data.error, "err"); else { toast(`${r.data.orders} franchisee orders read from the console`); frOrders.reload(); } } catch (e) { toast(String(e?.message || e), "err"); } setSyncing(false); };
  const chosen = (rows) => rows.filter((e) => sel[e.id]);
  const patch = async (ids, change, ok) => { const r = await run(supabase.from("dispatch_entries").update(change).in("id", ids), ok); if (r.ok) { dispatchEntries.reload(); setSel({}); } return r; };
  const plan = (rows, d) => rows.length && patch(rows.map((e) => e.id), { plan_date: d }, `${rows.length} bill${rows.length > 1 ? "s" : ""} ticked for ${fmtDate(d)}`);
  const how = (e) => [...new Set([e.instruction, e.transporter].map((x) => (x || "").trim()).filter(Boolean))].join(" · ");
  const sheet = async (mode) => { const rows = sortRows(live.filter((e) => isGoing(e, day))); try { await npdPdf({ mode, footer: "Velite Hub · Dispatch", title: `Dispatch sheet: ${fmtDate(day)} (${dayName(day)})`, subtitle: `${stats.all.going} boxes · ${stats.all.bills} bill${stats.all.bills === 1 ? "" : "s"} · ${stats.all.parties} part${stats.all.parties === 1 ? "y" : "ies"} · franchisee ${stats.fr.going} boxes, third-party ${stats.tp.going} boxes`, fileName: `dispatch-${day}.pdf`, fontSize: 10, minRowHeight: 30, grid: true,
    head: ["#", "Type", "Party", "Invoice / PI", "Product", "Boxes", "How to send", "LR no.", "Sent", "Remarks", "Signature"],
    rows: rows.map((e, i) => [i + 1, SRC[e.source], e.party_name, e.ref_no || "", e.product || "", e.cases, how(e), e.lr_no || "", e.dispatched_on ? "Yes" : "[   ]", "", ""]),
    totalRow: ["", "", "Total", `${rows.length} bill${rows.length === 1 ? "" : "s"}`, "", stats.all.going, "", "", "", "", ""],
    columnStyles: { 0: { cellWidth: 22 }, 1: { cellWidth: 68 }, 2: { cellWidth: 126 }, 3: { cellWidth: 78 }, 4: { cellWidth: 62 }, 5: { cellWidth: 44, halign: "center" }, 6: { cellWidth: 68 }, 7: { cellWidth: 92 }, 8: { cellWidth: 38, halign: "center" }, 9: { cellWidth: 94 }, 10: { cellWidth: 94 } } }); } catch (e) { toast(`Could not make the PDF: ${e?.message || e}`, "err"); } };
  const csv = () => downloadCsv(`dispatch-${day}.csv`, [["Date", "Type", "Party", "Invoice / PI", "Product", "Boxes", "Value", "Received", "How to send", "Transporter", "LR no.", "Dispatched on"], ...sortRows(live.filter((e) => isGoing(e, day))).map((e) => [day, SRC[e.source], e.party_name, e.ref_no, e.product, e.cases, e.amount, e.received, e.instruction, e.transporter, e.lr_no, e.dispatched_on])]);
  const histCsv = () => downloadCsv("dispatch-history.csv", [["Day", "Boxes", "Bills", "Parties", "Franchisee boxes", "Franchisee bills", "Third-party boxes", "Third-party bills"], ...hist.map((h) => [h.day, h.boxes, h.bills, h.parties, h.fr, h.frBills, h.tp, h.tpBills])]);

  const Row = ({ e, check, actions }) => { const w = warnings(e); return (
    <tr className={e.dispatched_on ? "dp-done" : ""}>
      <td style={{ width: 26 }}>{check && <input type="checkbox" checked={!!sel[e.id]} onChange={(x) => setSel((s) => ({ ...s, [e.id]: x.target.checked }))} />}</td>
      <td><b>{e.party_name}</b><div className="small-muted">{e.product || ""}</div></td>
      <td><span className={`dp-src ${e.source}`}>{SRC[e.source]}</span></td>
      <td className="mono">{e.ref_no || "—"}</td>
      <td className="r"><b>{e.cases}</b></td>
      <td className="r">{inr(e.amount)}{Number(e.amount) > 0 && <div className="small-muted">{Number(e.received) > 0 ? `got ${inr(e.received)}` : "nothing received"}</div>}</td>
      <td>{e.instruction || e.transporter || <span className="small-muted">—</span>}{e.lr_no && <div className="small-muted">LR {e.lr_no}</div>}</td>
      <td>{!e.dispatched_on && w.map((x) => <span key={x.key} className="dp-w" style={{ color: WARN_COL[x.key], borderColor: WARN_COL[x.key] }}>{x.text}</span>)}{isCarried(e, day) && !e.dispatched_on && <span className="dp-w" style={{ color: "#7c3aed", borderColor: "#7c3aed" }}>Ticked {fmtDate(e.plan_date)}</span>}</td>
      <td className="dp-act">{actions}</td>
    </tr>); };
  const head = (c) => <thead><tr><th /><th>Party / product</th><th>Type</th><th>Invoice / PI</th><th className="r">Boxes</th><th className="r">Value</th><th>How to send</th><th>Check</th><th>{c}</th></tr></thead>;
  const edit = (e) => <button className="fx-mini" onClick={() => setForm(e)}>Edit</button>;
  const tot = (rows) => rows.reduce((s, e) => s + (Number(e.cases) || 0), 0);

  return (
    <div className="fx dp">
      <div className="dp-beta"><b>BETA</b> This board is being tried by Head Office before it goes to the team. Tell Sanjiv what is missing or wrong. Franchisee orders come from the console: press <i>↻ Franchisee orders</i>, then pick the order in <i>Add boxes</i>.</div>
      <div className="fx-bar">
        <div><h3 style={{ margin: 0 }}>Dispatch</h3><div className="small-muted">Boxes and bills going out · franchisee and third-party together</div></div>
        <span className="fx-sp" />
        <div className="dp-date"><button className="fx-mini" onClick={() => setDay(addDays(day, -1))}>◀</button><input type="date" className="form-inp" value={day} onChange={(e) => e.target.value && setDay(e.target.value)} /><button className="fx-mini" onClick={() => setDay(addDays(day, 1))}>▶</button>{!isToday && <button className="fx-mini" onClick={() => setDay(today)}>Today</button>}</div>
        <button className="btn-ghost sm" onClick={syncConsole} disabled={syncing} title="Reads the franchisee orders from the console">{syncing ? "Reading…" : "↻ Franchisee orders"}</button>
        <button className="btn-primary sm" onClick={() => setForm({})}>＋ Add boxes</button>
      </div>
      <div className="dp-day">{dayName(day)}, {fmtDate(day)}{isToday ? " · Today" : ""}</div>
      <div className="dp-kpis">
        <div className="dp-k main"><small>Going out {isToday ? "today" : "this day"}</small><b>{stats.all.going}</b><span>boxes · {stats.all.bills} bill{stats.all.bills === 1 ? "" : "s"} · {stats.all.parties} part{stats.all.parties === 1 ? "y" : "ies"}</span><i>Franchisee {stats.fr.going} · Third-party {stats.tp.going}</i></div>
        <div className="dp-k"><small>Dispatched so far</small><b>{stats.all.gone}</b><span>boxes · {stats.all.goneBills} bill{stats.all.goneBills === 1 ? "" : "s"}</span><i>Still to go: {stats.all.toGo} boxes · {stats.all.toGoBills} bill{stats.all.toGoBills === 1 ? "" : "s"}</i></div>
        <div className="dp-k"><small>Balance ready after dispatch</small><b>{stats.all.balance}</b><span>boxes · {stats.all.balanceBills} bill{stats.all.balanceBills === 1 ? "" : "s"}</span><i>Franchisee {stats.fr.balance} · Third-party {stats.tp.balance}</i></div>
        <div className="dp-k"><small>Total boxes ready</small><b>{stats.all.ready}</b><span>not yet dispatched</span><i>Franchisee {stats.fr.ready} · Third-party {stats.tp.ready}</i></div>
      </div>
      <div className="fx-tabs"><button className={tab === "today" ? "on" : ""} onClick={() => setTab("today")}>{isToday ? "Today" : "This day"} ({going.length + gone.length})</button><button className={tab === "ready" ? "on" : ""} onClick={() => setTab("ready")}>Ready, not ticked ({ready.length})</button><button className={tab === "history" ? "on" : ""} onClick={() => setTab("history")}>History</button></div>
      {tab !== "history" && <div className="dp-filter"><input className="form-inp" placeholder="Search party, invoice or product" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="inp inp-filter" value={src} onChange={(e) => setSrc(e.target.value)}><option value="all">Franchisee + Third-party</option><option value="fr">Franchisee only</option><option value="tp">Third-party only</option></select>
        <span className="fx-sp" /><button className="btn-ghost sm" onClick={csv}>📗 Excel</button><button className="btn-ghost sm" onClick={() => sheet("print")}>🖨 Print</button><button className="btn-ghost sm" onClick={() => sheet("download")}>⬇ PDF</button></div>}

      {tab === "today" && <>
        <div className="fx-card"><div className="fx-card-h"><h3>To dispatch ({tot(going)} boxes · {going.length} bill{going.length === 1 ? "" : "s"})</h3><span className="fx-sp" />
          {chosen(going).length > 0 && <><span className="small-muted">{chosen(going).length} selected</span><button className="btn-primary sm" onClick={() => setDispatching(chosen(going))}>Mark dispatched</button><button className="btn-ghost sm" onClick={() => patch(chosen(going).map((e) => e.id), { plan_date: null }, "Taken off the day")}>Untick</button></>}</div>
          {going.length === 0 ? <Empty>Nothing ticked for dispatch. Tick bills in the “Ready, not ticked” tab once the party has approved the proforma.</Empty> :
            <div className="table-wrap"><table className="tbl dp-t">{head("")}<tbody>{going.map((e) => <Row key={e.id} e={e} check actions={<>{edit(e)}<button className="fx-mini" onClick={() => setDispatching([e])}>Dispatched</button></>} />)}</tbody>
              <tfoot><tr><td /><td><b>Total</b></td><td /><td>{going.length} bill{going.length === 1 ? "" : "s"}</td><td className="r"><b>{tot(going)}</b></td><td colSpan={4} /></tr></tfoot></table></div>}</div>
        <div className="fx-card"><div className="fx-card-h"><h3>Dispatched ({tot(gone)} boxes · {gone.length} bill{gone.length === 1 ? "" : "s"})</h3></div>
          {gone.length === 0 ? <Empty>Nothing dispatched yet.</Empty> :
            <div className="table-wrap"><table className="tbl dp-t">{head("")}<tbody>{gone.map((e) => <Row key={e.id} e={e} actions={<button className="fx-mini" onClick={() => { if (window.confirm("Put this bill back to “still to dispatch”?")) patch([e.id], { dispatched_on: null, transporter: e.transporter, lr_no: null }, "Put back"); }}>Undo</button>} />)}</tbody></table></div>}</div>
      </>}

      {tab === "ready" && <div className="fx-card"><div className="fx-card-h"><h3>Ready, not ticked ({tot(ready)} boxes · {ready.length} bill{ready.length === 1 ? "" : "s"})</h3><span className="fx-sp" />
        {chosen(ready).length > 0 && <><span className="small-muted">{chosen(ready).length} selected</span><button className="btn-primary sm" onClick={() => plan(chosen(ready), day)}>Tick for {isToday ? "today" : fmtDate(day)}</button>{day === today && <button className="btn-ghost sm" onClick={() => plan(chosen(ready), addDays(today, 1))}>Tick for tomorrow</button>}</>}</div>
        {ready.length === 0 ? <Empty>No other boxes are waiting.</Empty> :
          <div className="table-wrap"><table className="tbl dp-t">{head("")}<tbody>{ready.map((e) => <Row key={e.id} e={e} check actions={<>{edit(e)}<button className="fx-mini" onClick={() => plan([e], day)}>Tick</button></>} />)}</tbody>
            <tfoot><tr><td /><td><b>Total</b></td><td /><td>{ready.length} bill{ready.length === 1 ? "" : "s"}</td><td className="r"><b>{tot(ready)}</b></td><td colSpan={4} /></tr></tfoot></table></div>}</div>}

      {tab === "history" && <div className="fx-card"><div className="fx-card-h"><h3>Last 60 days: what went out</h3><span className="fx-sp" /><button className="btn-ghost sm" onClick={histCsv}>📗 Excel</button></div>
        {hist.length === 0 ? <Empty>Nothing has been dispatched on this board yet.</Empty> : <div className="table-wrap"><table className="tbl"><thead><tr><th>Day</th><th className="r">Boxes</th><th className="r">Bills</th><th className="r">Parties</th><th className="r">Franchisee boxes</th><th className="r">Third-party boxes</th><th /></tr></thead>
          <tbody>{hist.map((h) => <tr key={h.day}><td><b>{fmtDate(h.day)}</b> <span className="small-muted">{dayName(h.day)}</span></td><td className="r"><b>{h.boxes}</b></td><td className="r">{h.bills}</td><td className="r">{h.parties}</td><td className="r">{h.fr} <span className="small-muted">({h.frBills})</span></td><td className="r">{h.tp} <span className="small-muted">({h.tpBills})</span></td><td><button className="fx-mini" onClick={() => { setDay(h.day); setTab("today"); }}>Open day</button></td></tr>)}</tbody></table></div>}</div>}

      {form && <EntryForm entry={form.id ? form : null} day={day} frOrders={frOrders.rows} entries={entries} me={me} onCancel={form.id ? () => { setCancelling(form); setForm(null); } : null} onClose={() => setForm(null)} onSaved={() => { setForm(null); dispatchEntries.reload(); }} />}
      {dispatching && <DispatchForm rows={dispatching} onClose={() => setDispatching(null)} onSaved={() => { setDispatching(null); setSel({}); dispatchEntries.reload(); }} />}
      {cancelling && <CancelForm entry={cancelling} onClose={() => setCancelling(null)} onSaved={() => { setCancelling(null); dispatchEntries.reload(); }} />}
    </div>
  );
}

function EntryForm({ entry: e, day, frOrders, entries, onClose, onSaved, onCancel }) {
  const { tpoOrders } = useData();
  const [f, setF] = useState({ source: e?.source || "tp", party_name: e?.party_name || "", ref_no: e?.ref_no || "", product: e?.product || "", cases: e?.cases ?? "", amount: e?.amount ?? "", received: e?.received ?? "", pi_shared: !!e?.pi_shared, instruction: e?.instruction || "", transporter: e?.transporter || "", note: e?.note || "", tick: e ? !!e.plan_date : true, fr_order_id: e?.fr_order_id || "", tpo_order_id: e?.tpo_order_id || "" });
  const [busy, setBusy] = useState(false); const set = (k) => (ev) => setF((x) => ({ ...x, [k]: ev.target.type === "checkbox" ? ev.target.checked : ev.target.value }));
  const used = new Set(entries.filter((x) => x.fr_order_id && !x.cancelled_at && x.id !== e?.id).map((x) => x.fr_order_id));
  const open = frOrders.filter((o) => !o.dispatched_at && !used.has(o.id) && !["Rejected", "Cancelled", "Delivered"].includes(o.status));
  const known = useMemo(() => [...new Set([...entries.map((x) => x.party_name), ...tpoOrders.rows.map((o) => o.company_name)].filter(Boolean))].sort(), [entries, tpoOrders.rows]);
  const tpOpen = tpoOrders.rows.filter((o) => !o.deleted_at && o.order_status !== "Closed" && (o.id === f.tpo_order_id || !f.party_name.trim() || String(o.company_name || "").toLowerCase().includes(f.party_name.trim().toLowerCase())));
  const setParty = (v) => setF((x) => { const lk = tpoOrders.rows.find((o) => o.id === x.tpo_order_id); const keep = !lk || String(lk.company_name || "").trim().toLowerCase() === v.trim().toLowerCase(); return { ...x, party_name: v, tpo_order_id: keep ? x.tpo_order_id : "" }; });
  const pickTp = (id) => setF((x) => { const o = tpoOrders.rows.find((r) => r.id === id); if (!o) return { ...x, tpo_order_id: "" }; return { ...x, tpo_order_id: o.id, party_name: o.company_name || x.party_name, product: x.product || o.brand_name || "" }; });
  const pickFr = (id) => { const o = open.find((x) => x.id === id); if (!o) { setF((x) => ({ ...x, fr_order_id: "" })); return; }
    setF((x) => ({ ...x, fr_order_id: o.id, party_name: o.party_name || x.party_name, ref_no: o.invoice_no || o.proforma_no || o.id, amount: o.net_payable ?? "", received: o.payment_amount ?? "", pi_shared: ["Proforma Sent", "Proforma Accepted", "Payment Received", "Processing"].includes(o.status), cases: o.cases || x.cases, transporter: o.transporter || x.transporter })); };
  const picked = open.find((o) => o.id === f.fr_order_id);
  const save = async () => {
    const cases = Math.round(num(f.cases) || 0);
    if (!f.party_name.trim()) { toast("Enter the party name.", "err"); return; }
    if (cases < 1) { toast("Enter the number of boxes (1 or more).", "err"); return; }
    setBusy(true);
    const row = { source: f.source, party_name: f.party_name.trim(), ref_no: txt(f.ref_no), product: txt(f.product), cases, amount: num(f.amount), received: num(f.received), pi_shared: f.pi_shared, instruction: txt(f.instruction), transporter: txt(f.transporter), note: txt(f.note), fr_order_id: f.source === "fr" ? txt(f.fr_order_id) : null, tpo_order_id: f.source === "tp" ? txt(f.tpo_order_id) : null };
    if (!e) row.plan_date = f.tick ? day : null; else if (!e.dispatched_on) row.plan_date = f.tick ? (e.plan_date || day) : null;
    const r = e ? await supabase.from("dispatch_entries").update(row).eq("id", e.id) : await supabase.from("dispatch_entries").insert(row);
    setBusy(false); if (r.error) { toast(r.error.message, "err"); return; } toast(e ? "Saved" : "Boxes added"); onSaved();
  };
  return (
    <Modal wide title={e ? "Edit bill" : "Add boxes ready for dispatch"} onClose={onClose} actions={<>{onCancel && <button className="btn-ghost" style={{ marginRight: "auto", color: "#b91c1c" }} onClick={onCancel}>Cancel this bill…</button>}<button className="btn-ghost" onClick={onClose}>Close</button><button className="btn-primary" onClick={save} disabled={busy}>{busy ? "Saving…" : "Save"}</button></>}>
      <div className="fx-tabs" style={{ marginTop: 0 }}>{[["tp", "Third-party"], ["fr", "Franchisee"]].map(([k, l]) => <button key={k} className={f.source === k ? "on" : ""} onClick={() => setF((x) => ({ ...x, source: k }))}>{l}</button>)}</div>
      {f.source === "fr" && !e && (open.length > 0
        ? <Field label="From the console (franchisee app)" hint="Fills party, invoice and value from the order; you still type the number of boxes."><select className="form-inp" value={f.fr_order_id} onChange={(ev) => pickFr(ev.target.value)}><option value="">— choose an order, or type below —</option>{open.map((o) => <option key={o.id} value={o.id}>{o.party_name} · {o.id} · {o.status}</option>)}</select></Field>
        : <div className="rg-note">No franchisee orders have been loaded yet. Press ↻ Franchisee orders on the board, or type the bill here.</div>)}
      {picked && frStatusNote(picked.status) && <div className="rg-note amber">{frStatusNote(picked.status)}: the party may not have accepted the proforma yet.</div>}
      <div className="form-grid">
        <Field label="Party name"><span className="dp-clearwrap"><input className="form-inp" list="dp-parties" value={f.party_name} onChange={(ev) => setParty(ev.target.value)} onFocus={(ev) => { ev.target.select(); ev.target.dataset.fresh = "1"; }} onMouseUp={(ev) => { if (ev.target.dataset.fresh) { ev.preventDefault(); delete ev.target.dataset.fresh; } }} placeholder="Type or choose a party" />{f.party_name && <button type="button" className="dp-clear" title="Clear the party" aria-label="Clear the party" onClick={() => setParty("")}>✕</button>}</span><datalist id="dp-parties">{known.map((n) => <option key={n} value={n} />)}</datalist></Field>
        <Field label="Invoice / proforma no."><input className="form-inp" value={f.ref_no} onChange={set("ref_no")} /></Field>
        <Field label="Boxes (cases)"><input className="form-inp" inputMode="numeric" value={f.cases} onChange={set("cases")} /></Field>
        <Field label="Product (optional)"><input className="form-inp" value={f.product} onChange={set("product")} /></Field>
        <Field label="Bill value ₹"><input className="form-inp" inputMode="decimal" value={f.amount} onChange={set("amount")} /></Field>
        <Field label="Payment received ₹"><input className="form-inp" inputMode="decimal" value={f.received} onChange={set("received")} /></Field>
        <Field label="How to send" hint="e.g. BY HAND, TCI EXPRESS, client will pick up"><input className="form-inp" value={f.instruction} onChange={set("instruction")} /></Field>
        <Field label="Transporter / courier (if known)"><input className="form-inp" value={f.transporter} onChange={set("transporter")} /></Field>
      </div>
      {f.source === "tp" && <Field label="Linked third-party order (optional)"><select className="form-inp" value={f.tpo_order_id} onChange={(ev) => pickTp(ev.target.value)}><option value="">— none —</option>{tpOpen.slice(0, 60).map((o) => <option key={o.id} value={o.id}>{o.company_name} · {o.brand_name} · {o.order_qty}</option>)}</select></Field>}
      <div className="dp-checks"><label><input type="checkbox" checked={f.pi_shared} onChange={set("pi_shared")} /> Proforma shared with the party</label><label><input type="checkbox" checked={f.tick} onChange={set("tick")} disabled={!!e?.dispatched_on} /> Party approved: tick for dispatch {e?.plan_date ? "(already ticked)" : "on the day shown"}</label></div>
      <Field label="Note (optional)"><input className="form-inp" value={f.note} onChange={set("note")} /></Field>
    </Modal>
  );
}

function DispatchForm({ rows, onClose, onSaved }) {
  const [on, setOn] = useState(istDate()); const [tr, setTr] = useState(rows.length === 1 ? rows[0].transporter || "" : ""); const [lr, setLr] = useState(""); const [busy, setBusy] = useState(false);
  const boxes = rows.reduce((s, e) => s + (Number(e.cases) || 0), 0);
  const save = async () => { setBusy(true); const change = { dispatched_on: on, ...(tr.trim() ? { transporter: tr.trim() } : {}), ...(rows.length === 1 && lr.trim() ? { lr_no: lr.trim() } : {}) };
    const r = await run(supabase.from("dispatch_entries").update(change).in("id", rows.map((e) => e.id)), `${rows.length} bill${rows.length > 1 ? "s" : ""} marked dispatched`); setBusy(false); if (r.ok) onSaved(); };
  return (
    <Modal title={`Mark dispatched: ${rows.length} bill${rows.length > 1 ? "s" : ""} · ${boxes} boxes`} onClose={onClose} actions={<><button className="btn-ghost" onClick={onClose}>Close</button><button className="btn-primary" onClick={save} disabled={busy}>{busy ? "Saving…" : "Mark dispatched"}</button></>}>
      <div className="small-muted" style={{ marginBottom: 8 }}>{rows.map((e) => e.party_name).slice(0, 6).join(" · ")}{rows.length > 6 ? ` … +${rows.length - 6}` : ""}</div>
      <div className="form-grid"><Field label="Dispatched on"><input type="date" className="form-inp" value={on} onChange={(e) => setOn(e.target.value)} /></Field>
        <Field label="Transporter / courier (optional)"><input className="form-inp" value={tr} onChange={(e) => setTr(e.target.value)} /></Field>
        {rows.length === 1 && <Field label="LR / builty no. (optional)"><input className="form-inp" value={lr} onChange={(e) => setLr(e.target.value)} /></Field>}</div>
      <div className="small-muted">Builty files and customer messages are still sent from Third-Party Orders / the console in this Beta.</div>
    </Modal>
  );
}

function CancelForm({ entry: e, onClose, onSaved }) {
  const [why, setWhy] = useState(""); const [busy, setBusy] = useState(false);
  const save = async () => { if (!why.trim()) { toast("Say why it is being cancelled.", "err"); return; } setBusy(true); const r = await run(supabase.from("dispatch_entries").update({ cancelled_at: new Date().toISOString(), cancel_reason: why.trim(), plan_date: null }).eq("id", e.id), "Bill cancelled"); setBusy(false); if (r.ok) onSaved(); };
  return (
    <Modal title={`Cancel: ${e.party_name} · ${e.cases} boxes`} onClose={onClose} actions={<><button className="btn-ghost" onClick={onClose}>Close</button><button className="btn-danger" onClick={save} disabled={busy}>Cancel this bill</button></>}>
      <div className="small-muted" style={{ marginBottom: 8 }}>The bill stays in the log with this reason; it is not counted any more.</div>
      <Field label="Why?"><input className="form-inp" value={why} onChange={(x) => setWhy(x.target.value)} autoFocus /></Field>
    </Modal>
  );
}
