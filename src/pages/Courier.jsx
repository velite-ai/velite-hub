// Courier (phase 1): every courier entered once, used for the label, the docket, tracking and the message to the party. Warnings only, nothing blocks.
import { Fragment, useEffect, useMemo, useState } from "react";
import { supabase } from "../supabase";
import { useData, run, toast } from "../lib/data";
import { Modal, Field, Empty, useConfirm } from "../components/ui";
import { fmtDate, fmtDateTime, todayISO, addDaysISO } from "../lib/dates";
import { downloadCsv } from "../lib/csv";
import { TYPES, KINDS, VENDORS, PACKING, SENDERS, STATE, ADDR_HEAD, typeFor, senderFor, isGoods, guessVendor, trackOf, toKg, kgText, live, fromElsewhere, stateOf, warningsOf, placeOf, monthsOf, pick, byType, shareText, key, nameKey, parseTracker, joinGoods, partyNames, parseAddresses, notDelivered, daysSince, doneBad, handover, handoverRows, handoverTotal, addressIdeas, LATE_DAYS } from "../lib/courier";
import guidePdf from "../assets/courier-guide.pdf?url"; // made from courier-guide.html (same folder): change both together
import { allSizes, drawLabels, labelList, toMm, sizeBad } from "../lib/courierLabel";

const inr = (n) => `₹${Number(n || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const monthName = (m) => new Date(`${m}-15T00:00:00Z`).toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
const nz = (v) => { const t = String(v ?? "").trim(); return t || null; };
const Type = ({ t }) => <span className="dp-w" style={{ borderColor: TYPES[t].c, color: TYPES[t].c }}>{TYPES[t].label}</span>;
const Warn = ({ r, all }) => warningsOf(r, all).map((w) => <span key={w} className="dp-w" style={{ borderColor: "#f59e0b", color: "#92400e", background: "#fffbeb" }}>⚠ {w}</span>);
const St = ({ r }) => { const [l, c] = STATE[stateOf(r)]; return <b style={{ color: c, whiteSpace: "nowrap" }}>{l}</b>; };
const snap = (a) => ({ address_id: a.id, to_name: a.name, to_contact: a.contact, to_address: a.address, to_city: a.city, to_state: a.state, to_pin: a.pin, to_phone: a.phone });

function track(r) {
  const t = trackOf(r.vendor, r.docket_no); if (!t) return toast("No tracking page is known for this courier.", "err");
  if (!t.direct) { navigator.clipboard?.writeText(String(r.docket_no).trim()).then(() => toast(`Docket no. ${r.docket_no} copied. Paste it in the page that opened.`), () => toast(`Type this docket no. in the page: ${r.docket_no}`)); }
  window.open(t.url, "_blank", "noopener");
}
export const TrackBtn = ({ r }) => (key(r.docket_no) && trackOf(r.vendor, r.docket_no) ? <button className="fx-mini" onClick={() => track(r)} title="Opens the courier company's tracking page">📍 Track</button> : null);

export default function Courier() {
  const { me, couriers, courierAddresses } = useData(); const [ask, dialog] = useConfirm();
  const [tab, setTab] = useState("send"), [form, setForm] = useState(null), [open, setOpen] = useState(null), [addr, setAddr] = useState(null), [labels, setLabels] = useState(null), [load, setLoad] = useState(false), [how, setHow] = useState(false);
  const all = couriers.rows, today = todayISO(); const rows = useMemo(() => all.filter(live), [all]);
  const toSend = useMemo(() => rows.filter((r) => !r.sent_on).sort((a, b) => a.created_at.localeCompare(b.created_at)), [rows]);
  const sentToday = rows.filter((r) => r.sent_on === today), missing = useMemo(() => { const from = addDaysISO(today, -14); return rows.filter((r) => r.sent_on && r.sent_on < today && r.sent_on >= from && r.origin !== "sheet" && (!key(r.docket_no) || r.weight_kg == null)); }, [rows, today]);
  const late = useMemo(() => notDelivered(rows, today), [rows, today]);
  const reload = () => { couriers.reload(); courierAddresses.reload(); };
  const cancel = async (r) => { if (!(await ask({ title: "Cancel this courier?", message: `${r.to_name}: ${r.contents || "no contents written"}. It stays in the records as cancelled.`, okText: "Cancel courier", danger: true }))) return; const x = await run(supabase.from("couriers").update({ cancelled_at: new Date().toISOString(), cancel_reason: `Cancelled by ${me.full_name}` }).eq("id", r.id), "Courier cancelled"); if (x.ok) { setOpen(null); couriers.reload(); } };
  const shared = { all: rows, setOpen, setAddr, setLabels, reload };
  return (
    <div className="fx dp cr">
      <div className="fx-bar"><h2 style={{ margin: 0 }}>📮 Courier</h2><span className="fx-sp" /><button className="btn-ghost sm" onClick={() => setHow(!how)}>❓ How to use</button><button className="btn-ghost sm" title="One A4 page: how to use Courier" onClick={printGuide}>🖨 Print guide</button>{me.role === "owner" && <button className="btn-ghost sm" onClick={() => setLoad(true)}>📗 Load old records</button>}<button className="btn-primary" onClick={() => setForm({})}>＋ Send something</button></div>
      {how && <div className="dp-beta"><ol style={{ margin: "4px 0 4px 18px", padding: 0, lineHeight: 1.7 }}>
        <li><b>Sending a sample, tube or paper?</b> Press “＋ Send something”, choose the party and write what is inside. No need to tell anyone: it shows under “To send”.</li>
        <li><b>Goods of clients (third-party)</b> come here by themselves when a courier company is chosen in Dispatch: under “How to send” before they leave, or while marking them dispatched. The docket no. is typed in Dispatch, the weight here.</li>
        <li><b>Goods of franchisees</b> come by themselves from the Console. Do not enter any goods with a bill again.</li>
        <li><b>Dispatch person:</b> tick the couriers, press “Print label / envelope”, choose the size (or add your own), then type or scan the docket no. and the weight, and press “Sent”.</li>
        <li><b>Where is it?</b> Press “Track”. For Trackon and DTDC the docket no. is copied: just paste it in the page that opens.</li>
        <li><b>Not delivered yet:</b> once a day, track the parcels in this list and press “Delivered” or “Came back”.</li>
        <li><b>Pickup:</b> press “Handover list” under “Sent today”, print it and take the pickup person's signature.</li></ol></div>}
      <div className="fx-tabs">{[["send", `① To send (${toSend.length})`], ["late", `② Not delivered yet (${late.length})`], ["all", "③ All couriers"], ["book", `④ Address book (${courierAddresses.rows.filter((a) => a.active).length})`]].map(([k, l]) => <button key={k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{l}</button>)}</div>
      {couriers.error && <div className="small-muted" style={{ color: "#b91c1c" }}>Could not load the couriers. Please press Ctrl+F5.</div>}
      {tab === "send" && <ToSend {...shared} toSend={toSend} sentToday={sentToday} missing={missing} loading={couriers.loading} />}
      {tab === "late" && <Late rows={late} today={today} setOpen={setOpen} reload={reload} loading={couriers.loading} />}
      {tab === "all" && <All {...shared} everything={all} />}
      {tab === "book" && <Book rows={courierAddresses.rows} all={rows} setAddr={setAddr} onSend={(a) => setForm({ address: a })} />}
      {form && <NewCourier seed={form} me={me} addresses={courierAddresses.rows} onClose={() => setForm(null)} onSaved={() => { setForm(null); setTab("send"); reload(); }} />}
      {open && <Details r={all.find((x) => x.id === open) || {}} all={rows} onPrint={(r) => { setOpen(null); setLabels([r]); }} onClose={() => setOpen(null)} onCancel={cancel} onAddress={(r) => { setOpen(null); setAddr({ courier: r, ...(courierAddresses.rows.find((a) => a.id === r.address_id) || { name: r.to_name, kind: { fr: "franchisee", tp: "third_party" }[r.type.slice(0, 2)] || "other" }) }); }} onSaved={() => { setOpen(null); reload(); }} />}
      {addr && <AddressForm a={addr} addresses={courierAddresses.rows} onClose={() => setAddr(null)} onSaved={() => { setAddr(null); reload(); }} />}
      {labels && <Labels rows={labels} onClose={() => setLabels(null)} />}
      {load && <LoadOld onClose={() => setLoad(false)} onDone={reload} />}
      {dialog}
    </div>
  );
}

function ToSend({ toSend, sentToday, missing, all, setOpen, setAddr, setLabels, reload, loading }) {
  const [sel, setSel] = useState({}), [hand, setHand] = useState(false); const chosen = toSend.filter((r) => sel[r.id]); const every = toSend.length > 0 && chosen.length === toSend.length;
  const props = { all, setOpen, setAddr, setLabels, reload };
  const head = (first) => <thead><tr><th>{first}</th><th>To</th><th>What is inside</th><th>Boxes</th><th style={{ minWidth: 330 }}>Docket no. and weight</th><th /></tr></thead>;
  return <>
    <div className="fx-card"><div className="fx-card-h"><h3>To send ({toSend.length})</h3>{chosen.length > 0 && <button className="btn-primary" onClick={() => setLabels(chosen)}>🖨 Print label / envelope ({chosen.length})</button>}</div>
      {toSend.length === 0 ? <Empty>{loading ? "Loading…" : "Nothing is waiting to be sent."}</Empty> : <div className="table-wrap"><table className="tbl dp-t">{head(<input type="checkbox" aria-label="Tick all" checked={every} onChange={() => setSel(every ? {} : Object.fromEntries(toSend.map((r) => [r.id, true])))} />)}
        <tbody>{toSend.map((r) => <SendRow key={r.id} r={r} {...props} first={<input type="checkbox" aria-label={`Tick ${r.to_name}`} checked={!!sel[r.id]} onChange={() => setSel({ ...sel, [r.id]: !sel[r.id] })} />} />)}</tbody></table></div>}</div>
    {missing.length > 0 && <div className="fx-card" style={{ marginTop: 12 }}><div className="fx-card-h"><h3>⚠ Already sent, docket or weight missing ({missing.length})</h3></div><div className="small-muted">Last 14 days. The weight is needed later to check the courier company's bill.</div>
      <div className="table-wrap"><table className="tbl dp-t">{head("Sent")}<tbody>{missing.map((r) => <SendRow key={r.id} r={r} {...props} first={fmtDate(r.sent_on)} />)}</tbody></table></div></div>}
    <div className="fx-card" style={{ marginTop: 12 }}><div className="fx-card-h"><h3>Sent today ({sentToday.length})</h3><button className="btn-ghost sm" onClick={() => setHand(true)}>🖨 Handover list</button></div>
      {sentToday.length === 0 ? <Empty>Nothing sent yet today.</Empty> : <Table rows={sentToday} all={all} setOpen={setOpen} />}</div>
    {hand && <Handover rows={all} onClose={() => setHand(false)} />}
  </>;
}

// one line: scan the docket, type the weight, press Sent. The docket of goods is typed in Dispatch / the Console, so only the weight is asked here.
function SendRow({ r, all, first, setOpen, setAddr, setLabels, reload }) {
  const goods = fromElsewhere(r); const [d, setD] = useState(r.docket_no || ""), [v, setV] = useState(r.vendor || ""), [w, setW] = useState(""), [u, setU] = useState("kg"), [busy, setBusy] = useState(false);
  const guess = guessVendor(d), vendor = v || guess || ""; const kg = toKg(w, u);
  const twin = key(d) && all.find((x) => x.id !== r.id && key(x.docket_no) === key(d));
  const save = async () => {
    if (w.trim() && kg == null) return toast("Please type the weight as a number, for example 4.5", "err");
    const p = {}; if (kg != null) p.weight_kg = kg;
    if (!goods) { if (!key(d) && !r.sent_on) return toast("Please type or scan the docket no.", "err"); if (key(d) && !vendor) return toast("Please choose the courier company.", "err"); p.docket_no = nz(d); p.vendor = vendor || null; if (!r.sent_on) p.sent_on = todayISO(); }
    if (!Object.keys(p).length) return toast("Please type the weight.", "err");
    setBusy(true); const x = await run(supabase.from("couriers").update(p).eq("id", r.id), goods ? "Weight saved" : r.sent_on ? "Saved" : `Sent: ${r.to_name}`); setBusy(false); if (x.ok) reload();
  };
  return <tr><td style={{ whiteSpace: "nowrap" }}>{first}</td>
    <td><button className="cr-link" onClick={() => setOpen(r.id)}><b>{r.to_name}</b></button><div className="small-muted">{placeOf(r)}</div><Type t={r.type} />{!r.to_address && <button className="fx-mini" onClick={() => setAddr({ courier: r, name: r.to_name, kind: { fr: "franchisee", tp: "third_party" }[r.type.slice(0, 2)] || "other" })}>＋ Add address</button>}{r.to_address && warningsOf(r, all).filter((x) => /PIN|another/.test(x)).map((x) => <span key={x} className="dp-w" style={{ borderColor: "#f59e0b", color: "#92400e" }}>⚠ {x}</span>)}</td>
    <td>{r.contents}{r.invoice_no && <div className="small-muted">Inv. {r.invoice_no}</div>}{r.asked_by_name && !goods && <div className="small-muted">Asked by {r.asked_by_name}</div>}{r.note && <div className="small-muted">{r.note}</div>}</td>
    <td>{r.boxes || ""}{r.packing ? ` ${r.packing}` : ""}</td>
    <td><div className="cr-in">{goods ? <span className="small-muted" style={{ minWidth: 150 }}>{r.vendor} {r.docket_no || `· docket comes from ${r.origin === "console" ? "the Console" : "Dispatch"}`}</span> : <>
      <input className="form-inp" placeholder="Docket no. (scan)" aria-label={`Docket no. for ${r.to_name}`} value={d} onChange={(e) => setD(e.target.value)} />
      <select className="form-inp" aria-label="Courier company" value={vendor} onChange={(e) => setV(e.target.value)}><option value="">Company</option>{VENDORS.map((x) => <option key={x}>{x}</option>)}{vendor && !VENDORS.includes(vendor) && <option>{vendor}</option>}</select></>}
      {r.weight_kg == null ? <><input className="form-inp cr-w" inputMode="decimal" placeholder="Weight" aria-label={`Weight for ${r.to_name}`} value={w} onChange={(e) => setW(e.target.value)} onKeyDown={(e) => e.key === "Enter" && save()} /><select className="form-inp cr-u" aria-label="kg or gram" value={u} onChange={(e) => setU(e.target.value)}><option value="kg">kg</option><option value="g">gram</option></select></> : <b>{kgText(r.weight_kg)}</b>}</div>
      {twin && <div className="small-muted" style={{ color: "#b45309" }}>⚠ This docket no. is already on {twin.to_name}</div>}{kg > 100 && <div className="small-muted" style={{ color: "#b45309" }}>⚠ {kg} kg? Check kg or gram.</div>}</td>
    <td className="dp-act"><button className="fx-mini" title="Print the label or envelope" onClick={() => setLabels([r])}>🖨 Label</button>{(!goods || r.weight_kg == null) && <button className={goods || r.sent_on ? "fx-mini" : "btn-primary sm"} disabled={busy} onClick={save}>{goods || r.sent_on ? "Save" : "Sent ✓"}</button>}</td></tr>;
}

// parcels sent more than 5 days ago: track them, then say what happened
function Late({ rows, today, setOpen, reload, loading }) {
  const [sel, setSel] = useState({}), [done, setDone] = useState(null), [on, setOn] = useState(today), [busy, setBusy] = useState(false); const chosen = rows.filter((r) => sel[r.id]), every = rows.length > 0 && chosen.length === rows.length;
  const start = (list, what) => { setOn(today); setDone({ list, what }); };
  const save = async () => { const bad = doneBad(done.list, on, today); if (bad) return toast(bad, "err"); setBusy(true);
    const x = await run(supabase.from("couriers").update({ [done.what]: on }).in("id", done.list.map((r) => r.id)), done.what === "delivered_on" ? "Marked as delivered" : "Marked as came back"); setBusy(false); if (x.ok) { setDone(null); setSel({}); reload(); } };
  const got = done?.what === "delivered_on";
  return <div className="fx-card"><div className="fx-card-h"><h3>Not delivered yet ({rows.length})</h3>{chosen.length > 0 && <button className="btn-primary" onClick={() => start(chosen, "delivered_on")}>✓ Delivered ({chosen.length})</button>}</div>
    <div className="small-muted">Sent more than {LATE_DAYS} days ago, from 1 December 2026. Press Track, then Delivered or Came back.</div>
    {rows.length === 0 ? <Empty>{loading ? "Loading…" : "Nothing is pending. All older parcels are closed."}</Empty> : <div className="table-wrap"><table className="tbl dp-t"><thead><tr><th><input type="checkbox" aria-label="Tick all" checked={every} onChange={() => setSel(every ? {} : Object.fromEntries(rows.map((r) => [r.id, true])))} /></th><th>Sent</th><th>To</th><th>What is inside</th><th>Courier and docket no.</th><th /></tr></thead>
      <tbody>{rows.map((r) => <tr key={r.id}><td><input type="checkbox" aria-label={`Tick ${r.to_name}`} checked={!!sel[r.id]} onChange={() => setSel({ ...sel, [r.id]: !sel[r.id] })} /></td><td style={{ whiteSpace: "nowrap" }}>{fmtDate(r.sent_on)}<div style={{ color: "#b45309", fontSize: 13 }}>{daysSince(r.sent_on, today)} days ago</div></td>
        <td><button className="cr-link" onClick={() => setOpen(r.id)}><b>{r.to_name}</b></button><div className="small-muted">{[placeOf(r), r.to_phone].filter(Boolean).join(" · ")}</div><Type t={r.type} /></td><td>{r.contents}{r.invoice_no && <div className="small-muted">Inv. {r.invoice_no}</div>}</td><td>{r.vendor}<div>{key(r.docket_no) ? <b>{r.docket_no}</b> : <span style={{ color: "#b45309" }}>⚠ No docket no.</span>}</div></td>
        <td className="dp-act"><TrackBtn r={r} /><button className="fx-mini cr-ok" onClick={() => start([r], "delivered_on")}>✓ Delivered</button><button className="fx-mini" onClick={() => start([r], "returned_on")}>↩ Came back</button></td></tr>)}</tbody></table></div>}
    {done && <Modal title={got ? "Delivered" : "Came back"} onClose={() => setDone(null)} actions={<><button className="btn-ghost" onClick={() => setDone(null)}>Close</button><button className="btn-primary" disabled={busy} onClick={save}>Save</button></>}>
      <p style={{ marginTop: 0 }}><b>{done.list.length === 1 ? done.list[0].to_name : `${done.list.length} couriers`}</b></p>
      <Field label={got ? "Delivered on" : "Came back on"} hint={done.list.length > 1 ? "The same date is saved for all of them." : undefined}><input type="date" className="form-inp" value={on} max={today} onChange={(e) => setOn(e.target.value)} /></Field>
      <div className="small-muted">Pressed by mistake? Open the courier under “All couriers” and clear the date.</div></Modal>}
  </div>;
}

// one page per courier company, signed by the pickup person
function Handover({ rows, onClose }) {
  const [day, setDay] = useState(todayISO()), [pickV, setV] = useState(null), [busy, setBusy] = useState(false); const by = handover(rows, day), names = Object.keys(by).sort(); const v = names.includes(pickV) ? pickV : names[0], list = by[v] || [], blank = list.filter((r) => !key(r.docket_no)).length;
  const go = async (mode) => { setBusy(true); try { const { npdPdf } = await import("../lib/npdPdf");
    await npdPdf({ title: `Courier handover: ${v || "company not chosen"}`, subtitle: `Date: ${fmtDate(day)}     From: Velite, ${SENDERS[0].address}, Mob ${SENDERS[0].phone}`, head: ["No.", "Docket no.", "To", "Place", "Pieces", "Weight"], rows: handoverRows(list), totalRow: handoverTotal(list), landscape: false, fontSize: 9.5, grid: true, footer: "Velite Courier", fileName: `handover-${(v || "courier").toLowerCase().replace(/\s+/g, "-")}-${day}.pdf`, mode,
      extra: (doc) => { const H = doc.internal.pageSize.getHeight(); let y = doc.lastAutoTable.finalY + 50; if (y > H - 90) { doc.addPage(); y = 80; } doc.setFont("helvetica", "normal").setFontSize(10); [["Handed over by (Velite)", 28], ["Received by (courier company)", 310]].forEach(([l, x]) => { doc.text(l, x, y); ["Name", "Signature", "Time"].forEach((n, i) => { doc.text(`${n}:`, x, y + 24 + i * 24); doc.line(x + 52, y + 26 + i * 24, x + 230, y + 26 + i * 24); }); }); } });
  } catch { toast("Could not make the list. Please try again.", "err"); } setBusy(false); };
  return <Modal title="Handover list for the pickup" onClose={onClose} actions={<><button className="btn-ghost" onClick={onClose}>Close</button><button className="btn-ghost" disabled={busy || !list.length} onClick={() => go("download")}>⬇ PDF</button><button className="btn-primary" disabled={busy || !list.length} onClick={() => go("print")}>🖨 Print</button></>}>
    <div className="form-grid"><Field label="Sent on"><input type="date" className="form-inp" value={day} max={todayISO()} onChange={(e) => setDay(e.target.value)} /></Field>
      <Field label="Courier company"><select className="form-inp" value={v ?? ""} disabled={!names.length} onChange={(e) => setV(e.target.value)}>{names.map((n) => <option key={n} value={n}>{n || "Company not chosen"} ({by[n].length})</option>)}</select></Field></div>
    {list.length === 0 ? <Empty>Nothing was sent on this day.</Empty> : <div className="small-muted">{list.length} courier{list.length === 1 ? "" : "s"}: {list.map((r) => r.to_name).join(", ")}</div>}
    {blank > 0 && <div style={{ color: "#b45309", marginTop: 8 }}>⚠ {blank} without a docket no. The space is left empty to write it by hand.</div>}
  </Modal>;
}

function Table({ rows, all, setOpen }) {
  return <div className="table-wrap"><table className="tbl dp-t"><thead><tr><th>Date</th><th>To</th><th>Type</th><th>What is inside</th><th className="r">Weight</th><th>Courier and docket no.</th><th>Status</th><th /></tr></thead>
    <tbody>{rows.map((r) => <tr key={r.id} style={r.cancelled_at ? { opacity: 0.55 } : undefined}><td style={{ whiteSpace: "nowrap" }}>{fmtDate(r.sent_on) || "—"}</td><td><button className="cr-link" onClick={() => setOpen(r.id)}><b>{r.to_name}</b></button><div className="small-muted">{placeOf(r)}</div></td><td><Type t={r.type} /></td>
      <td>{r.contents}{r.invoice_no && <div className="small-muted">Inv. {r.invoice_no}</div>}</td><td className="r" style={{ whiteSpace: "nowrap" }}>{kgText(r.weight_kg)}</td><td>{[r.vendor, r.service].filter(Boolean).join(" ")}<div><b>{r.docket_no}</b></div></td><td><St r={r} /><div><Warn r={r} all={all} /></div></td><td className="dp-act"><TrackBtn r={r} /></td></tr>)}</tbody></table></div>;
}

function All({ everything, all, setOpen }) {
  const months = useMemo(() => monthsOf(all), [all]); const [type, setType] = useState("all"), [month, setMonth] = useState(null), [q, setQ] = useState(""), [state, setState] = useState("all"), [max, setMax] = useState(100);
  const m = month ?? months[0] ?? "all"; const base = pick(state === "cancelled" ? everything.filter((r) => r.cancelled_at) : all, { month: q.trim() ? "all" : m, q, state }), n = byType(base); const rows = (type === "all" ? base : base.filter((r) => r.type === type)).slice().sort((a, b) => (b.sent_on || "9").localeCompare(a.sent_on || "9") || b.created_at.localeCompare(a.created_at));
  const tot = (f) => base.filter(f).reduce((a, r) => a + (Number(r.charge) || 0), 0); useEffect(() => setMax(100), [type, m, q, state]);
  const csv = () => downloadCsv(`couriers-${m}.csv`, [["No.", "Sent on", "Type", "Who pays", "Sent by company", "To", "City", "State", "PIN", "Phone", "What is inside", "Boxes", "Packing", "Weight (kg)", "Courier", "Service", "Docket no.", "Invoice no.", "Charge", "Status", "Asked by", "Note"], ...rows.map((r) => [`C-${r.no}`, r.sent_on, TYPES[r.type].label, TYPES[r.type].pays, r.sender, r.to_name, r.to_city, r.to_state, r.to_pin, r.to_phone, r.contents, r.boxes, r.packing, r.weight_kg, r.vendor, r.service, r.docket_no, r.invoice_no, r.charge, STATE[stateOf(r)][0], r.asked_by_name, r.note])]);
  return <>
    <div className="dp-filter"><select className="inp inp-filter" aria-label="Month" value={m} onChange={(e) => setMonth(e.target.value)}>{months.map((x) => <option key={x} value={x}>{monthName(x)}</option>)}<option value="all">All months</option></select><input className="form-inp" placeholder="Search party, city, docket or invoice" value={q} onChange={(e) => setQ(e.target.value)} />
      <select className="inp inp-filter" aria-label="Status" value={state} onChange={(e) => setState(e.target.value)}><option value="all">Any status</option>{Object.entries(STATE).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</select><span className="fx-sp" /><button className="btn-ghost sm" onClick={csv}>📗 Excel</button></div>
    <div className="nx-chips"><button className={type === "all" ? "on" : ""} style={{ "--c": "#334155" }} onClick={() => setType("all")}><i /> All <b>{base.length}</b></button>{Object.entries(TYPES).map(([k, t]) => <button key={k} className={type === k ? "on" : ""} style={{ "--c": t.c }} onClick={() => setType(k)}><i /> {t.label} <b>{n[k].n}</b></button>)}</div>
    <div className="small-muted" style={{ marginBottom: 8 }}>{q.trim() ? "Searching all months. " : ""}{rows.length} courier{rows.length === 1 ? "" : "s"} · {kgText(rows.reduce((a, r) => a + (Number(r.weight_kg) || 0), 0)) || "no weight typed"}{type !== "all" ? ` · Paid by: ${TYPES[type].pays}` : ""}{tot(() => true) > 0 ? ` · Charges: party pays ${inr(tot((r) => isGoods(r.type)))}, Velite pays ${inr(tot((r) => !isGoods(r.type)))}` : ""}</div>
    <div className="fx-card">{rows.length === 0 ? <Empty>No couriers here.</Empty> : <Table rows={rows.slice(0, max)} all={all} setOpen={setOpen} />}{rows.length > max && <button className="btn-ghost" onClick={() => setMax(max + 200)}>Show more ({rows.length - max} left)</button>}</div>
  </>;
}

function Book({ rows, all, setAddr, onSend }) {
  const [q, setQ] = useState(""), [kind, setKind] = useState("all"), [max, setMax] = useState(100); const on = rows.filter((a) => a.active), chk = on.filter((a) => a.needs_check).length; const t = q.trim().toLowerCase();
  const used = useMemo(() => { const m = {}; all.forEach((r) => { if (r.address_id) m[r.address_id] = (m[r.address_id] || 0) + 1; }); return m; }, [all]);
  const list = on.filter((a) => (kind === "all" || (kind === "check" ? a.needs_check : a.kind === kind)) && (!t || [a.name, a.contact, a.city, a.address, a.phone, a.pin].some((x) => String(x || "").toLowerCase().includes(t)))).sort((a, b) => a.name.replace(/^m\/?s\.? /i, "").localeCompare(b.name.replace(/^m\/?s\.? /i, "")));
  return <>
    <div className="dp-filter"><input className="form-inp" placeholder="Search name, city, phone or PIN" value={q} onChange={(e) => setQ(e.target.value)} /><select className="inp inp-filter" aria-label="Kind" value={kind} onChange={(e) => setKind(e.target.value)}><option value="all">Everyone</option>{Object.entries(KINDS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}<option value="check">⚠ To check once ({chk})</option></select><span className="fx-sp" />
      <button className="btn-ghost sm" onClick={() => downloadCsv("courier-addresses.csv", [ADDR_HEAD, ...list.map((a) => [KINDS[a.kind], a.name, a.contact, a.address, a.city, a.state, a.pin, a.phone, a.fr_partner_code, "", a.needs_check ? "Yes" : ""])])}>📗 Excel</button><button className="btn-primary" onClick={() => setAddr({})}>＋ New address</button></div>
    {chk > 0 && kind !== "check" && <div className="dp-beta">{chk} addresses came from the old Word files and need one look. <button className="fx-mini" onClick={() => setKind("check")}>Show them</button></div>}
    <div className="fx-card">{list.length === 0 ? <Empty>No address found.</Empty> : <div className="table-wrap"><table className="tbl dp-t"><thead><tr><th>Name</th><th>Kind</th><th>Address</th><th>Phone</th><th className="r">Sent</th><th /></tr></thead><tbody>{list.slice(0, max).map((a) => <tr key={a.id}><td><b>{a.name}</b>{a.contact && <div className="small-muted">{a.contact}</div>}</td><td>{KINDS[a.kind]}{a.needs_check && <div style={{ color: "#b45309", fontSize: 12 }}>⚠ check once</div>}</td><td style={{ whiteSpace: "pre-line" }}>{a.address}<div className="small-muted">{[placeOf({ to_city: a.city, to_state: a.state }), a.pin].filter(Boolean).join(" · ")}</div></td><td>{a.phone}</td><td className="r">{used[a.id] || ""}</td>
      <td className="dp-act"><button className="fx-mini" onClick={() => setAddr(a)}>✎ Edit</button><button className="fx-mini" onClick={() => onSend(a)}>📮 Send</button></td></tr>)}</tbody></table></div>}{list.length > max && <button className="btn-ghost" onClick={() => setMax(max + 200)}>Show more ({list.length - max} left)</button>}</div>
  </>;
}

const EMPTY = { kind: "", name: "", contact: "", address: "", city: "", state: "", pin: "", phone: "" };
function AddressFields({ f, set, addresses, id, onUse }) {
  const k = nameKey(f.name); const same = k.length > 3 ? addresses.filter((a) => a.active && a.id !== id && nameKey(a.name) === k).slice(0, 3) : [];
  return <div className="form-grid">
    <Field label="Who is it? ★"><select className="form-inp" value={f.kind} onChange={(e) => set({ kind: e.target.value })}><option value="">Choose…</option>{Object.entries(KINDS).map(([x, l]) => <option key={x} value={x}>{l}</option>)}</select></Field>
    <Field label="Name on the label ★"><input className="form-inp" value={f.name} onChange={(e) => set({ name: e.target.value })} /></Field>
    {same.map((a) => <div key={a.id} className="small-muted" style={{ gridColumn: "1 / -1", color: "#b45309" }}>⚠ Already saved: <b>{a.name}</b>, {[a.address, a.city, a.pin].filter(Boolean).join(", ").slice(0, 110)} {onUse && <button className="fx-mini" onClick={() => onUse(a)}>Use this one</button>}</div>)}
    <Field label="Contact person"><input className="form-inp" value={f.contact || ""} onChange={(e) => set({ contact: e.target.value })} /></Field><Field label="Mobile"><input className="form-inp" value={f.phone || ""} onChange={(e) => set({ phone: e.target.value })} /></Field>
    <Field label="Address ★" wide><textarea className="form-inp" rows={3} value={f.address || ""} onChange={(e) => set({ address: e.target.value })} /></Field>
    <Field label="City"><input className="form-inp" value={f.city || ""} onChange={(e) => set({ city: e.target.value })} /></Field><Field label="State"><input className="form-inp" value={f.state || ""} onChange={(e) => set({ state: e.target.value })} /></Field><Field label="PIN code" hint={f.pin && !/^\d{6}$/.test(String(f.pin).replace(/\s/g, "")) ? "⚠ A PIN code has 6 digits" : undefined}><input className="form-inp" value={f.pin || ""} onChange={(e) => set({ pin: e.target.value })} /></Field></div>;
}
const addrRow = (f) => ({ kind: f.kind, name: f.name.trim(), contact: nz(f.contact), address: nz(f.address), city: nz(f.city), state: nz(f.state), pin: nz(f.pin), phone: nz(f.phone) });
const addrBad = (f) => (!f.kind ? "Please choose who it is." : !nz(f.name) ? "Please type the name." : !nz(f.address) ? "Please type the address." : null);

function AddressForm({ a, addresses, onClose, onSaved }) {
  const { frPartners, tpoParties } = useData(); const { courier, ...seed } = a; const [f, setF] = useState({ ...EMPTY, ...seed }), [busy, setBusy] = useState(false), [ideas, setIdeas] = useState([]); const set = (p) => setF((x) => ({ ...x, ...p }));
  // no address yet: look for this party in the other records of the Hub
  const ask = a.id ? "" : f.name.trim(); useEffect(() => { setIdeas([]); if (nameKey(ask).length < 2) return; let on = true; const t = setTimeout(async () => { const { data } = await supabase.rpc("courier_find_address", { p_name: ask }); if (on) setIdeas(addressIdeas(ask, data)); }, 400); return () => { on = false; clearTimeout(t); }; }, [ask]);
  const take = (x) => set({ address: x.address, city: x.city || f.city, state: x.state || f.state, pin: x.pin || f.pin, phone: x.phone || f.phone, contact: x.contact || f.contact, ...(x.fr_code ? { kind: "franchisee", fr_partner_code: x.fr_code } : x.tp_id && f.kind !== "franchisee" ? { kind: "third_party", tpo_party_id: x.tp_id } : {}) });
  // already in the address book: this courier gets that address, no second copy
  const useSaved = async (x) => { setBusy(true); const { to_name, ...s } = snap(x); const r = await run(supabase.from("couriers").update(s).eq("id", courier.id), "Address added"); setBusy(false); if (r.ok) onSaved(); };
  const save = async (extra = {}) => {
    const bad = extra.active === false ? null : addrBad(f); if (bad) return toast(bad, "err"); setBusy(true);
    const row = { ...addrRow(f), needs_check: false, fr_partner_code: f.fr_partner_code || null, tpo_party_id: f.tpo_party_id || null, ...extra };
    const r = await run(a.id ? supabase.from("courier_addresses").update(row).eq("id", a.id).select().single() : supabase.from("courier_addresses").insert(row).select().single(), extra.active === false ? "Address removed" : "Address saved");
    if (r.ok && extra.active !== false) { const { address_id, to_name, ...s } = snap(r.data); // labels not printed yet get the corrected address
      if (a.id) await run(supabase.from("couriers").update(s).eq("address_id", a.id).is("sent_on", null).is("cancelled_at", null));
      if (courier) await run(supabase.from("couriers").update({ ...s, address_id }).eq("id", courier.id)); }
    setBusy(false); if (r.ok) onSaved();
  };
  return <Modal wide title={a.id ? "Change address" : "New address"} onClose={onClose} actions={<>{a.id && !courier && <button className="btn-ghost" style={{ marginRight: "auto", color: "#b91c1c" }} disabled={busy} onClick={() => save({ active: false })}>Remove from the book</button>}<button className="btn-ghost" onClick={onClose}>Close</button><button className="btn-primary" disabled={busy} onClick={() => save()}>{a.needs_check ? "Checked, save" : "Save address"}</button></>}>
    {ideas.length > 0 && <div className="cr-ideas"><b>Found in the Hub's records</b> <span className="small-muted">Please check it is the right party before you save.</span>{ideas.map((x, i) => <div key={i}><div><b>{x.name}</b> <span className="small-muted">{x.src}</span>{x.near < 2 && <span style={{ color: "#b45309", fontSize: 13 }}> ⚠ name is a little different</span>}<div className="small-muted">{[x.address, x.city, x.state, x.phone].filter(Boolean).join(", ")}</div></div><button className="fx-mini" onClick={() => take(x)}>Fill this in</button></div>)}</div>}
    <AddressFields f={f} set={set} addresses={addresses} id={a.id} onUse={courier && !a.id && !busy ? useSaved : undefined} />
    {f.kind === "franchisee" && frPartners.rows.length > 0 && <Field label="Which franchisee?" hint="Then the goods of this party get this address by themselves."><select className="form-inp" value={f.fr_partner_code || ""} onChange={(e) => set({ fr_partner_code: e.target.value })}><option value="">Not linked</option>{frPartners.rows.map((p) => <option key={p.code} value={p.code}>{p.name} ({p.code})</option>)}</select></Field>}
    {f.kind === "third_party" && tpoParties.rows.length > 0 && <Field label="Which third-party?" hint="Then the goods of this party get this address by themselves."><select className="form-inp" value={f.tpo_party_id || ""} onChange={(e) => set({ tpo_party_id: e.target.value })}><option value="">Not linked</option>{tpoParties.rows.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>}
    {a.updated_at && <div className="small-muted">Last changed {fmtDateTime(a.updated_at)}{a.updated_by_name ? ` by ${a.updated_by_name}` : ""}</div>}
  </Modal>;
}

function NewCourier({ seed, me, addresses, onClose, onSaved }) {
  const [a, setA] = useState(seed.address || null), [q, setQ] = useState(""), [neu, setNeu] = useState(null), [busy, setBusy] = useState(false); const [f, setF] = useState({ contents: "", boxes: "1", packing: "Box", note: "", type: "", sender: "" }); const set = (p) => setF((x) => ({ ...x, ...p }));
  const kind = a?.kind || neu?.kind, type = f.type || (kind ? typeFor(kind) : ""), sender = f.sender || (type ? senderFor(type) : SENDERS[0].name); const t = q.trim().toLowerCase();
  const hits = t.length > 1 ? addresses.filter((x) => x.active && [x.name, x.contact, x.city, x.phone].some((y) => String(y || "").toLowerCase().includes(t))).slice(0, 8) : [];
  const save = async () => {
    let to = a; if (!to && !neu) return toast("Please choose who it goes to.", "err"); if (!nz(f.contents)) return toast("Please write what is inside.", "err"); if (neu && !a) { const bad = addrBad(neu); if (bad) return toast(bad, "err"); }
    setBusy(true); if (!to) { const r = await run(supabase.from("courier_addresses").insert(addrRow(neu)).select().single()); if (!r.ok) return setBusy(false); to = r.data; setA(to); }
    const r = await run(supabase.from("couriers").insert({ ...snap(to), type, sender, contents: f.contents.trim(), boxes: parseInt(f.boxes, 10) > 0 ? parseInt(f.boxes, 10) : null, packing: f.packing, note: nz(f.note), asked_by_name: me.full_name }), "Added. It now shows under “To send”."); setBusy(false); if (r.ok) onSaved();
  };
  return <Modal wide title="Send something by courier" onClose={onClose} actions={<><button className="btn-ghost" onClick={onClose}>Close</button><button className="btn-primary" disabled={busy} onClick={save}>{busy ? "Saving…" : "Add to the list"}</button></>}>
    <div className="small-muted" style={{ marginBottom: 8 }}>For samples, tubes, papers and other parcels. Goods with a bill come by themselves from Dispatch and the Console.</div>
    {a ? <div className="cr-to"><div><b>{a.name}</b> <span className="small-muted">{KINDS[a.kind]}</span><div className="small-muted">{[a.address, a.city, a.state, a.pin, a.phone].filter(Boolean).join(", ")}</div>{a.needs_check && <div style={{ color: "#b45309", fontSize: 13 }}>⚠ Address from the old Word file: please check it is still right.</div>}</div><button className="fx-mini" onClick={() => { setA(null); set({ type: "", sender: "" }); }}>Change</button></div>
      : neu ? <><AddressFields f={neu} set={(p) => setNeu({ ...neu, ...p })} addresses={addresses} onUse={(x) => { setA(x); setNeu(null); }} /><button className="fx-mini" onClick={() => setNeu(null)}>← Search the address book</button></>
      : <Field label="Who does it go to? ★"><input className="form-inp" autoFocus placeholder="Type the party's name, city or phone" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="cr-hits">{hits.map((x) => <button key={x.id} onClick={() => setA(x)}><b>{x.name}</b> <span className="small-muted">{KINDS[x.kind]} · {[x.city, x.pin].filter(Boolean).join(" ") || String(x.address || "").slice(0, 60)}</span></button>)}{t.length > 1 && <button onClick={() => setNeu({ ...EMPTY, name: q.trim() })}>＋ Not in the book: add <b>{q.trim()}</b></button>}</div></Field>}
    <Field label="What is inside? ★"><textarea className="form-inp" rows={2} placeholder="For example: 2 bottles of the serum trial, 1 empty tube" value={f.contents} onChange={(e) => set({ contents: e.target.value })} /></Field>
    <div className="form-grid"><Field label="How many"><input className="form-inp" type="number" min="1" value={f.boxes} onChange={(e) => set({ boxes: e.target.value })} /></Field><Field label="Packing"><select className="form-inp" value={f.packing} onChange={(e) => set({ packing: e.target.value })}>{PACKING.map((x) => <option key={x}>{x}</option>)}</select></Field>
      {type && <Field label="Type" hint={`Paid by: ${TYPES[type].pays}`}><select className="form-inp" value={type} onChange={(e) => set({ type: e.target.value })}>{Object.entries(TYPES).filter(([x]) => !isGoods(x)).map(([x, y]) => <option key={x} value={x}>{y.label}</option>)}</select></Field>}
      <Field label="Sent by company"><select className="form-inp" value={sender} onChange={(e) => set({ sender: e.target.value })}>{SENDERS.map((x) => <option key={x.name}>{x.name}</option>)}</select></Field></div>
    <Field label="Note for the dispatch person"><input className="form-inp" placeholder="For example: send by air, urgent" value={f.note} onChange={(e) => set({ note: e.target.value })} /></Field>
  </Modal>;
}

function Details({ r, all, onClose, onCancel, onAddress, onPrint, onSaved }) {
  const goods = fromElsewhere(r); const [f, setF] = useState({ type: r.type, sender: r.sender, contents: r.contents || "", boxes: r.boxes || "", packing: r.packing || "", weight: r.weight_kg ?? "", vendor: r.vendor || "", service: r.service || "", docket: r.docket_no || "", sent_on: r.sent_on || "", invoice: r.invoice_no || "", charge: r.charge ?? "", delivered: r.delivered_on || "", returned: r.returned_on || "", note: r.note || "" }), [busy, setBusy] = useState(false), [log, setLog] = useState(null); const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  if (!r.id) return null;
  const off = !!r.cancelled_at, from = r.origin === "console" ? "the Console" : "Dispatch";
  const save = async () => {
    const kg = String(f.weight).trim() ? toKg(f.weight, "kg") : null; if (String(f.weight).trim() && kg == null) return toast("Please type the weight in kg, for example 0.440", "err"); const ch = String(f.charge).trim() ? Number(f.charge) : null; if (ch != null && !(ch >= 0)) return toast("Please type the charge as a number.", "err");
    const p = { sender: f.sender, contents: nz(f.contents), boxes: parseInt(f.boxes, 10) > 0 ? parseInt(f.boxes, 10) : null, packing: nz(f.packing), weight_kg: kg, charge: ch, invoice_no: nz(f.invoice), delivered_on: f.delivered || null, returned_on: f.returned || null, note: nz(f.note) };
    if (!goods) Object.assign(p, { type: f.type, vendor: nz(f.vendor) || guessVendor(f.docket), service: nz(f.service), docket_no: nz(f.docket), sent_on: f.sent_on || null });
    setBusy(true); const x = await run(supabase.from("couriers").update(p).eq("id", r.id), "Saved"); setBusy(false); if (x.ok) onSaved();
  };
  const msg = shareText(r, fmtDate), ph = String(r.to_phone || "").replace(/\D/g, "").slice(-10);
  const history = async () => { const { data, error } = await supabase.from("courier_log").select("*").eq("courier_id", r.id).order("at", { ascending: false }).limit(50); if (error) toast("Could not load the history.", "err"); else setLog(data); };
  const date = (l, k) => <Field label={l}><input type="date" className="form-inp" value={f[k]} onChange={set(k)} disabled={off || (goods && k === "sent_on")} /></Field>;
  return <Modal wide title={`Courier C-${r.no} · ${r.to_name}`} onClose={onClose} actions={<>{!off && !goods && <button className="btn-ghost" style={{ marginRight: "auto", color: "#b91c1c" }} onClick={() => onCancel(r)}>Cancel courier</button>}<button className="btn-ghost" onClick={onClose}>Close</button>{!off && <button className="btn-primary" disabled={busy} onClick={save}>Save</button>}</>}>
    <div className="cr-to"><div><St r={r} /> <Type t={r.type} /> <Warn r={r} all={all} /><div className="small-muted" style={{ whiteSpace: "pre-line" }}>{[r.to_contact, r.to_address, placeOf(r), r.to_pin, r.to_phone].filter(Boolean).join("\n") || "No address saved"}</div></div><div className="cr-btns"><TrackBtn r={r} />{!off && <button className="fx-mini" onClick={() => onAddress(r)}>✎ Address</button>}{!off && <button className="fx-mini" onClick={() => onPrint(r)}>🖨 Label / envelope</button>}
      {!off && !isGoods(r.type) && r.docket_no && <button className="fx-mini" onClick={() => navigator.clipboard?.writeText(msg).then(() => toast("Message copied"), () => toast("Could not copy.", "err"))}>📋 Copy message</button>}{!off && !isGoods(r.type) && r.docket_no && ph.length === 10 && <a className="fx-mini" style={{ textDecoration: "none", color: "inherit" }} href={`https://wa.me/91${ph}?text=${encodeURIComponent(msg)}`} target="_blank" rel="noopener noreferrer">💬 WhatsApp</a>}</div></div>
    {goods && <div className="small-muted" style={{ margin: "6px 0" }}>Goods from {from}: the docket no., courier and date are changed there. Type the weight and charge here.</div>}
    <div className="form-grid">
      {!goods && <Field label="Type" hint={`Paid by: ${TYPES[f.type].pays}`}><select className="form-inp" value={f.type} onChange={set("type")} disabled={off}>{Object.entries(TYPES).map(([x, y]) => <option key={x} value={x}>{y.label}</option>)}</select></Field>}
      <Field label="Sent by company"><select className="form-inp" value={f.sender} onChange={set("sender")} disabled={off}>{[...new Set([...SENDERS.map((x) => x.name), f.sender])].map((x) => <option key={x}>{x}</option>)}</select></Field>
      <Field label="Courier company"><select className="form-inp" value={f.vendor} onChange={set("vendor")} disabled={off || goods}><option value="">Not chosen</option>{[...new Set([...VENDORS, ...(f.vendor ? [f.vendor] : [])])].map((x) => <option key={x}>{x}</option>)}</select></Field>
      <Field label="Air or surface"><select className="form-inp" value={f.service} onChange={set("service")} disabled={off || goods}><option value="">Not written</option><option>Air</option><option>Surface</option></select></Field>
      <Field label="Docket no."><input className="form-inp" value={f.docket} onChange={set("docket")} disabled={off || goods} /></Field>{date("Sent on", "sent_on")}
      <Field label="Weight (kg)"><input className="form-inp" inputMode="decimal" value={f.weight} onChange={set("weight")} disabled={off} /></Field><Field label="How many"><input className="form-inp" type="number" min="1" value={f.boxes} onChange={set("boxes")} disabled={off} /></Field>
      <Field label="Packing"><select className="form-inp" value={f.packing} onChange={set("packing")} disabled={off}><option value="">Not written</option>{PACKING.map((x) => <option key={x}>{x}</option>)}</select></Field>
      <Field label="Courier charge (₹)" hint="Actual cost, from the courier bill"><input className="form-inp" inputMode="decimal" value={f.charge} onChange={set("charge")} disabled={off} /></Field><Field label="Invoice no."><input className="form-inp" value={f.invoice} onChange={set("invoice")} disabled={off} /></Field>{date("Delivered on", "delivered")}{date("Came back on", "returned")}</div>
    <Field label="What is inside"><textarea className="form-inp" rows={2} value={f.contents} onChange={set("contents")} disabled={off} /></Field><Field label="Note"><input className="form-inp" value={f.note} onChange={set("note")} disabled={off} /></Field>
    <div className="small-muted">Entered {fmtDateTime(r.created_at)}{r.created_by_name ? ` by ${r.created_by_name}` : ""}{r.asked_by_name && r.asked_by_name !== r.created_by_name ? ` · asked by ${r.asked_by_name}` : ""}{r.sheet_ref ? " · in the old sheet" : ""}{off ? ` · ${r.cancel_reason || "Cancelled"}` : ""} {!log && <button className="fx-mini" onClick={history}>History</button>}</div>
    {log && <div className="small-muted" style={{ marginTop: 6 }}>{log.map((l) => <div key={l.id}>{fmtDateTime(l.at)} · {l.by_name} · {l.action === "insert" ? "added" : Object.entries(l.detail || {}).filter(([k]) => !["order_refs", "address_id"].includes(k)).map(([k, [o, n]]) => `${k.replace(/^to_/, "").replace(/_/g, " ")}: ${o ?? "empty"} → ${n ?? "empty"}`).join("; ") || "changed"}</div>)}</div>}
  </Modal>;
}

// the one-page guide: a computer opens the print box, a phone opens the page (phones cannot print from inside another page)
async function printGuide() {
  if (window.matchMedia("(pointer: coarse)").matches) { window.open(guidePdf, "_blank", "noopener"); return; }
  try { const [r, { printBlob }] = await Promise.all([fetch(guidePdf), import("../lib/npdPdf")]); if (!r.ok) throw new Error(); printBlob(await r.blob()); } catch { toast("Could not open the guide. Press Ctrl+F5 and try again.", "err"); }
}

// label or envelope: choose the size, or add one. The last size used is remembered on this computer, apart for boxes and for envelopes.
function Labels({ rows, onClose }) {
  const flat = rows.every((r) => r.packing === "Envelope"), store = flat ? "hubEnvelopeSize" : "hubLabelSize"; const [ask, dialog] = useConfirm();
  const [own, setOwn] = useState([]), [size, setSize] = useState(() => { try { return localStorage.getItem(store) || (flat ? "env_dl" : "a4x4"); } catch { return flat ? "env_dl" : "a4x4"; } }), [per, setPer] = useState(true), [busy, setBusy] = useState(false), [add, setAdd] = useState(null);
  const load = async () => { const { data, error } = await supabase.from("courier_label_sizes").select("*").eq("active", true).order("name"); if (error) toast("Could not load the sizes your team added.", "err"); else setOwn(data || []); }; useEffect(() => { load(); }, []);
  const sizes = allSizes(own), g = sizes.find((x) => x.id === size) || sizes.find((x) => x.id === (flat ? "env_dl" : "a4x4")), env = g.kind === "envelope", none = rows.filter((r) => !r.to_address), n = labelList(rows, per).length, boxes = rows.some((r) => r.packing !== "Envelope" && r.boxes > 1);
  const go = async (mode) => { setBusy(true); try { const [{ jsPDF }, { outputPdf }] = await Promise.all([import("jspdf"), import("../lib/npdPdf")]); outputPdf(drawLabels({ jsPDF }, rows, g, per), `courier-${env ? "envelopes" : "labels"}-${todayISO()}.pdf`, mode); try { localStorage.setItem(store, g.id); } catch { /* not kept */ } } catch { toast("Could not make the print. Please try again.", "err"); } setBusy(false); };
  const save = async () => { const w = toMm(add.w, add.unit), h = toMm(add.h, add.unit), bad = sizeBad(add.name, w, h); if (bad) return toast(bad, "err"); setBusy(true);
    const r = await run(supabase.from("courier_label_sizes").insert({ name: add.name.trim(), kind: add.kind, w_mm: w, h_mm: h }).select().single(), "Size added"); setBusy(false); if (r.ok) { setOwn((x) => [...x, r.data]); setSize(r.data.id); setAdd(null); } };
  const drop = async () => { if (!(await ask({ title: "Remove this size?", message: `${g.text}. It is removed from the list for everyone.`, okText: "Remove", danger: true }))) return; const r = await run(supabase.from("courier_label_sizes").update({ active: false }).eq("id", g.id), "Size removed"); if (r.ok) { setOwn((x) => x.filter((y) => y.id !== g.id)); setSize(flat ? "env_dl" : "a4x4"); } };
  const opts = (k) => sizes.filter((x) => x.kind === k).map((x) => <option key={x.id} value={x.id}>{x.text}</option>), ch = (k) => (e) => setAdd({ ...add, [k]: e.target.value });
  return <><Modal title={env ? `Print envelopes (${n})` : `Print labels (${n})`} onClose={onClose} actions={<><button className="btn-ghost" onClick={onClose}>Close</button><button className="btn-ghost" disabled={busy || !!add} onClick={() => go("download")}>⬇ PDF</button><button className="btn-primary" disabled={busy || !!add} onClick={() => go("print")}>🖨 Print</button></>}>
    <Field label="Size"><select className="form-inp" value={g.id} onChange={(e) => setSize(e.target.value)}><optgroup label="Labels">{opts("label")}</optgroup><optgroup label="Envelopes">{opts("envelope")}</optgroup></select></Field>
    <div className="cr-btns" style={{ justifyContent: "flex-start", marginBottom: 10 }}>{!add && <button className="fx-mini" onClick={() => setAdd({ name: "", kind: flat ? "envelope" : "label", w: "", h: "", unit: "inch" })}>＋ Add a size</button>}{g.own && !add && <button className="fx-mini" onClick={drop}>Remove this size</button>}</div>
    {add && <div className="cr-ideas"><b>Add a size</b><div className="form-grid" style={{ display: "grid", border: 0, padding: 0 }}><Field label="For"><select className="form-inp" value={add.kind} onChange={ch("kind")}><option value="label">Label</option><option value="envelope">Envelope</option></select></Field><Field label="Name ★"><input className="form-inp" placeholder="For example: Brown envelope" value={add.name} onChange={ch("name")} /></Field>
      <Field label="Width ★"><input className="form-inp" inputMode="decimal" value={add.w} onChange={ch("w")} /></Field><Field label="Height ★"><input className="form-inp" inputMode="decimal" value={add.h} onChange={ch("h")} /></Field><Field label="Measured in"><select className="form-inp" value={add.unit} onChange={ch("unit")}><option value="inch">inch</option><option value="cm">cm</option><option value="mm">mm</option></select></Field></div>
      <div className="cr-btns" style={{ border: 0, paddingTop: 0 }}><button className="btn-ghost sm" onClick={() => setAdd(null)}>Cancel</button><button className="btn-primary sm" disabled={busy} onClick={save}>Save size</button></div></div>}
    {boxes && <label style={{ display: "flex", gap: 8, alignItems: "center" }}><input type="checkbox" checked={per} onChange={() => setPer(!per)} /> One for every box</label>}
    {g.w_mm && <div className="small-muted" style={{ marginTop: 8 }}>In the print box, choose the same paper size ({g.w_mm} × {g.h_mm} mm) and Scale 100%.</div>}
    {none.length > 0 && <div style={{ color: "#b45309", marginTop: 8 }}>⚠ No address saved for: {none.map((r) => r.to_name).join(", ")}</div>}
  </Modal>{dialog}</>;
}

// owners: the old address labels and this year's sheet, from one Excel file (sheets "Addresses" and "COURIER TRACKER"). Safe to load again.
function LoadOld({ onClose, onDone }) {
  const { frPartners, tpoParties } = useData();
  const [d, setD] = useState(null), [busy, setBusy] = useState(""), [done, setDone] = useState(null);
  const read = async (file) => { if (!file) return; setBusy("Reading…"); setDone(null); try { const X = await import("xlsx"); const wb = X.read(await file.arrayBuffer(), { type: "array" }); let addr = null, track = null;
    for (const n of wb.SheetNames) { const rows = X.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, defval: "" }); addr = addr || parseAddresses(rows); if (!track && parseTracker(rows)?.length) track = rows; }
    setD({ addr, track, n: track ? parseTracker(track).length : 0 }); if (!addr && !track) toast("No address list or courier sheet was found in this file.", "err"); } catch { toast("Could not read this file.", "err"); } setBusy(""); };
  const send = async (fn, rows, label) => { const t = { added: 0, completed: 0, skipped: 0 }; for (let i = 0; i < rows.length; i += 150) { setBusy(`${label} ${i + 1} to ${Math.min(i + 150, rows.length)} of ${rows.length}…`); const r = await run(supabase.rpc(fn, { p_rows: rows.slice(i, i + 150) })); if (!r.ok) return null; for (const k in t) t[k] += r.data?.[k] || 0; } return t; };
  const go = async () => { const out = {}; if (d.addr?.length) { out.a = await send("courier_import_addresses", d.addr, "Addresses"); if (!out.a) { setBusy(""); onDone(); return; } }
    if (d.track) { const { data, error } = await supabase.from("courier_addresses").select("id, name, kind").eq("active", true).limit(1000); if (error) { toast("Could not read the address book.", "err"); setBusy(""); return; }
      const g = await supabase.from("couriers").select("id, type, origin, vendor, docket_no, sent_on, to_name, invoice_no, sheet_ref, cancelled_at").in("origin", ["console", "dispatch"]).order("sent_on", { ascending: false }).limit(1000); if (g.error) { toast("Could not read the couriers already here.", "err"); setBusy(""); return; }
      out.c = await send("courier_import_history", joinGoods(parseTracker(d.track, data, "2026-01-01", partyNames(frPartners.rows.map((p) => p.name), tpoParties.rows.map((p) => p.name))), g.data), "Couriers"); }
    setBusy(""); setDone(out); onDone(); };
  return <Modal title="Load old records" onClose={onClose} actions={<><button className="btn-ghost" onClick={onClose}>Close</button>{!done && <button className="btn-primary" disabled={!d || !!busy || (!d.addr && !d.track)} onClick={go}>Load</button>}</>}>
    <p style={{ marginTop: 0 }}>Choose the Excel file with the old addresses and this year's courier sheet. Loading the same file again does no harm: nothing is entered twice.</p>
    <input type="file" accept=".xlsx,.xls,.csv" aria-label="Excel file" onChange={(e) => read(e.target.files?.[0])} />
    {d && <p><b>{d.addr?.length || 0}</b> addresses and <b>{d.n}</b> couriers of 2026 found.</p>}{busy && <p>{busy}</p>}
    {done && <p style={{ color: "#15803d" }}>✓ {done.a && <Fragment>Addresses: {done.a.added} added, {done.a.skipped} already there. </Fragment>}{done.c && <Fragment>Couriers: {done.c.added} added, {done.c.completed} matched with goods already here.</Fragment>}</p>}
  </Modal>;
}
