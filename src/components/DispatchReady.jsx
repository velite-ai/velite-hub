import { Fragment, useMemo, useState } from "react";
import { supabase } from "../supabase";
import { useData, run, toast } from "../lib/data";
import { Empty, Field, Modal } from "./ui";
import { fmtDate } from "../lib/dates";
import { PI_LABEL, buildFrTicks, buildTick, byParty, frOpen, orderOpen, parseSlip } from "../lib/dispatchReady";

// Dispatch board, "Ready party-wise" tab: boxes packed against each third-party order (typed by Head Office from the store's slip),
// what has gone, what is going today, and the balance. PI and payment are typed here and only warn; nothing is ever blocked.
const inr = (v) => (v == null || v === "" || Number(v) === 0 ? "—" : `₹${Number(v).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`);
const WARN_COL = { pi: "#b45309", pay: "#b91c1c", over: "#b91c1c" };

export default function DispatchReady({ rows, day, q, names, kind = "tp", onMakeBill }) {
  const { me, dispatchPacked, dispatchOrderInfo, dispatchEntries, dispatchEntryOrders } = useData(); const fr = kind === "fr"; const key = (r) => (fr ? { fr_order_id: r.id } : { order_id: r.id });
  const [open, setOpen] = useState({}); const [slip, setSlip] = useState(null); const [qty, setQty] = useState({}); const [how, setHow] = useState({}); const [busy, setBusy] = useState("");
  const byName = me?.full_name || me?.name || null;
  const shown = useMemo(() => { const t = q.trim().toLowerCase(); return t ? rows.filter((r) => `${r.party} ${r.product}`.toLowerCase().includes(t)) : rows; }, [rows, q]);
  const parties = useMemo(() => byParty(shown), [shown]);
  const saveInfo = async (r, change) => { const res = await run(supabase.from("dispatch_order_info").upsert({ ...key(r), pi_state: r.pi, received: r.received || null, ...change, updated_by_name: byName, updated_at: new Date().toISOString() }, { onConflict: fr ? "fr_order_id" : "order_id" })); if (res.ok) dispatchOrderInfo.reload(); };
  const sendToday = async (p) => {
    if (fr) {
      const t = buildFrTicks({ orders: p.orders, qty, how: how[p.key] ?? "", names, day, by: byName, openBills: dispatchEntries.rows.filter((e) => !e.cancelled_at && !e.dispatched_on) });
      if (t.error) { toast(t.error, "err"); return; }
      if (t.over && !window.confirm("Some quantities are more than the balance packed. Send them anyway?")) return;
      setBusy(p.key); const ins = await supabase.from("dispatch_entries").insert(t.rows); setBusy("");
      if (ins.error) { toast(ins.error.message, "err"); return; }
      setQty((x) => { const n = { ...x }; p.orders.forEach((o) => delete n[o.id]); return n; }); dispatchEntries.reload();
      toast(`${t.rows.reduce((a, r) => a + r.cases, 0)} boxes of ${p.party} ticked for today's lorry`); return;
    }
    const t = buildTick({ party: p.party, orders: p.orders, qty, how: how[p.key] ?? p.orders.find((o) => o.order.dispatch_through)?.order.dispatch_through ?? "", names, day, by: byName });
    if (t.error) { toast(t.error, "err"); return; }
    if (t.over && !window.confirm("Some quantities are more than the balance packed. Send them anyway?")) return;
    setBusy(p.key);
    const ins = await supabase.from("dispatch_entries").insert(t.row).select("id").single();
    if (ins.error) { setBusy(""); toast(ins.error.message, "err"); return; }
    const l = await supabase.from("dispatch_entry_orders").insert(t.lines.map((x) => ({ ...x, entry_id: ins.data.id })));
    if (l.error) { await supabase.from("dispatch_entries").delete().eq("id", ins.data.id); setBusy(""); toast(`Nothing was saved: ${l.error.message}`, "err"); return; }
    setBusy(""); setQty((x) => { const n = { ...x }; p.orders.forEach((o) => delete n[o.id]); return n; });
    dispatchEntries.reload(); dispatchEntryOrders.reload(); toast(`${t.row.cases} box${t.row.cases === 1 ? "" : "es"} of ${p.party} ticked for today's lorry`);
  };
  const fillAll = (p) => setQty((x) => { const n = { ...x }; p.orders.forEach((o) => { if (o.balance > 0) n[o.id] = String(o.balance); }); return n; });
  const cancelSlip = async (s) => { const why = window.prompt("Why is this packing slip being cancelled? (for example: typed against the wrong order)"); if (!why || !why.trim()) return; const res = await run(supabase.from("dispatch_packed").update({ cancelled_at: new Date().toISOString(), cancel_reason: why.trim() }).eq("id", s.id), "Packing slip cancelled"); if (res.ok) dispatchPacked.reload(); };
  return <div className="fx-card">
    <div className="fx-card-h"><h3>Ready party-wise — {fr ? "Franchisee (B)" : "Third-party (A)"}</h3><span className="fx-sp" /><button className="btn-primary sm" onClick={() => setSlip({})}>＋ Packing slip</button></div>
    <div className="small-muted" style={{ margin: "0 0 8px" }}>Boxes appear here when a packing slip is typed against {fr ? "a franchisee order (the list comes from the console; orders it shows as dispatched are left out)" : "an order"}. Ready = packed − dispatched. Proforma and payment only show warnings; you decide what goes.</div>
    {parties.length === 0 ? <Empty>No packed boxes yet. When the store hands over a packing slip, press “＋ Packing slip” and type it against the order.</Empty> :
      <div className="table-wrap"><table className="tbl dp-t"><thead><tr><th>Party / product</th><th className="r">Boxes ready</th><th className="r">Order value</th><th>Proforma</th><th className="r">Payment received</th><th className="r">Going today</th><th className="r">Send today</th><th className="r">Balance</th><th>Check</th><th /></tr></thead>
        <tbody>{parties.map((p) => <Fragment key={p.key}>
          <tr className="dp-party" onClick={() => setOpen((x) => ({ ...x, [p.key]: !x[p.key] }))} style={{ cursor: "pointer", background: "#f8fafc" }}>
            <td><b>{open[p.key] ? "▾" : "▸"} {p.party}</b> <span className="small-muted">{p.orders.length} order{p.orders.length === 1 ? "" : "s"}</span></td>
            <td className="r"><b>{p.ready}</b></td><td className="r">{inr(p.value)}</td><td /><td className="r">{inr(p.received)}</td><td className="r">{p.toGo || "—"}</td><td />
            <td className="r"><b>{p.balance}</b></td>
            <td>{p.warnings > 0 && <span className="dp-w" style={{ color: "#b45309", borderColor: "#b45309" }}>{p.warnings} to check</span>}</td><td /></tr>
          {open[p.key] && p.orders.map((r) => <tr key={r.id}>
            <td style={{ paddingLeft: 28 }}>{r.product || "—"}<div className="small-muted">packed {r.packed}{r.orderBoxes ? ` of ${r.orderBoxes} boxes` : ""}{r.sentBefore ? ` · sent earlier ${r.sentBefore}` : ""}</div>
              {r.slips.map((s) => <div key={s.id} className="small-muted">▫ {fmtDate(s.packed_on)} · {s.boxes} box{s.boxes === 1 ? "" : "es"}{s.slip_no ? ` · slip ${s.slip_no}` : ""}{s.note ? ` · ${s.note}` : ""} <button className="fx-mini" style={{ marginLeft: 6 }} onClick={() => cancelSlip(s)}>Cancel</button></div>)}</td>
            <td className="r">{r.ready}</td><td className="r">{inr(r.value)}</td>
            <td><select className="inp inp-filter" value={r.pi} onChange={(e) => saveInfo(r, { pi_state: e.target.value })}>{Object.entries(PI_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></td>
            <td className="r"><input className="form-inp" style={{ width: 110, textAlign: "right" }} defaultValue={r.received || ""} placeholder="0" inputMode="decimal" onBlur={(e) => { const v = Number(String(e.target.value).replace(/,/g, "")); if (e.target.value.trim() !== "" && !Number.isFinite(v)) { toast("Type the amount in numbers.", "err"); return; } if ((v || 0) !== (r.received || 0)) saveInfo(r, { received: v || null }); }} /></td>
            <td className="r">{r.toGo || "—"}</td>
            <td className="r"><input className="form-inp" style={{ width: 70, textAlign: "right" }} inputMode="numeric" placeholder="0" value={qty[r.id] ?? ""} onChange={(e) => setQty((x) => ({ ...x, [r.id]: e.target.value }))} /></td>
            <td className="r">{r.balance}</td>
            <td>{r.warnings.map((w) => <span key={w.key} className="dp-w" style={{ color: WARN_COL[w.key], borderColor: WARN_COL[w.key] }}>{w.text}</span>)}</td>
            <td className="dp-act"><button className="fx-mini" onClick={() => setSlip({ ref: r.id })}>＋ Slip</button>{!fr && <button className="fx-mini" onClick={() => onMakeBill(r)} title="Make a bill for these boxes">Make bill</button>}</td></tr>)}
          {open[p.key] && <tr key={`${p.key}-send`} style={{ background: "#f0fdfa" }}><td colSpan={10} style={{ paddingLeft: 28 }}>
            <span className="small-muted">How to send: </span><input className="form-inp" style={{ width: 220 }} list="dp-how" placeholder="Transporter, BY HAND, DELHIVERY…" value={how[p.key] ?? p.orders.find((o) => o.order.dispatch_through)?.order.dispatch_through ?? ""} onChange={(e) => setHow((x) => ({ ...x, [p.key]: e.target.value }))} />
            <button className="fx-mini" style={{ marginLeft: 8 }} onClick={() => fillAll(p)}>Fill all balance</button>
            <button className="btn-primary sm" style={{ marginLeft: 8 }} disabled={busy === p.key} onClick={() => sendToday(p)}>{busy === p.key ? "Saving…" : "Send today"}</button>
            <span className="small-muted" style={{ marginLeft: 8 }}>{fr ? "One bill per order: type the boxes against each order." : "One bill for this party: type the boxes against each order."}</span></td></tr>}
        </Fragment>)}</tbody></table><datalist id="dp-how">{(names || []).map((n) => <option key={n} value={n} />)}</datalist></div>}
    {slip && <SlipForm kind={kind} seed={slip} day={day} byName={byName} onClose={() => setSlip(null)} onSaved={() => { setSlip(null); dispatchPacked.reload(); }} />}
  </div>;
}

function SlipForm({ kind, seed, day, byName, onClose, onSaved }) {
  const { tpoOrders, frOrders } = useData(); const fr = kind === "fr";
  const [f, setF] = useState({ order_id: seed.ref || "", boxes: "", packed_on: day, slip_no: "", note: "" }); const [find, setFind] = useState(""); const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const orders = useMemo(() => { const t = find.trim().toLowerCase(); if (fr) return frOrders.rows.filter(frOpen).filter((o) => !t || `${o.party_name} ${o.id}`.toLowerCase().includes(t) || o.id === f.order_id).sort((a, b) => String(a.party_name).localeCompare(String(b.party_name)) || String(b.placed_on).localeCompare(String(a.placed_on))).slice(0, 80).map((o) => ({ id: o.id, label: `${o.party_name} — ${o.id}${o.proforma_no ? ` · PI ${o.proforma_no}` : ""}${o.net_payable ? ` · ₹${Number(o.net_payable).toLocaleString("en-IN")}` : ""}` })); return tpoOrders.rows.filter(orderOpen).filter((o) => !t || `${o.company_name} ${o.brand_name}`.toLowerCase().includes(t) || o.id === f.order_id).sort((a, b) => String(a.company_name).localeCompare(String(b.company_name)) || String(a.brand_name).localeCompare(String(b.brand_name))).slice(0, 80).map((o) => ({ id: o.id, label: `${o.company_name} — ${o.brand_name}${o.pack_size ? ` ${o.pack_size}` : ""}${o.order_qty ? ` · ${o.order_qty}` : ""}` })); }, [tpoOrders.rows, frOrders.rows, find, f.order_id, fr]);
  const save = async () => {
    if (!f.order_id) { toast("Choose the order this slip is for.", "err"); return; }
    const p = parseSlip(f); if (p.error) { toast(p.error, "err"); return; }
    setBusy(true); const r = await run(supabase.from("dispatch_packed").insert({ ...(fr ? { fr_order_id: f.order_id } : { order_id: f.order_id }), ...p.row, created_by_name: byName }), "Packing slip saved"); setBusy(false); if (r.ok) onSaved();
  };
  return <Modal title="Packing slip" onClose={onClose} actions={<><button className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" onClick={save} disabled={busy}>{busy ? "Saving…" : "Save slip"}</button></>}>
    <div className="form-grid">
      <Field label="Find the order" hint="Type part of the party or product name"><input className="form-inp" value={find} onChange={(e) => setFind(e.target.value)} placeholder="e.g. Dermaprime" /></Field>
      <Field label="Order"><select className="form-inp" value={f.order_id} onChange={set("order_id")}><option value="">— choose —</option>{orders.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select></Field>
      <Field label="Boxes packed (on this slip)"><input className="form-inp" inputMode="numeric" value={f.boxes} onChange={set("boxes")} placeholder="e.g. 25" /></Field>
      <Field label="Date of the slip"><input type="date" className="form-inp" value={f.packed_on} onChange={set("packed_on")} /></Field>
      <Field label="Slip no. (optional)"><input className="form-inp" value={f.slip_no} onChange={set("slip_no")} /></Field>
      <Field label="Note (optional)"><input className="form-inp" value={f.note} onChange={set("note")} placeholder="e.g. balance of the order" /></Field>
    </div>
  </Modal>;
}
