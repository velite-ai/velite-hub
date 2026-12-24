import { useMemo, useState } from "react";
import { supabase } from "../supabase";
import { useData, useTable, run, toast } from "../lib/data";
import { todayISO, fmtDate } from "../lib/dates";
import { Field, Modal } from "./ui";
import { qtyOf } from "../lib/tpOrders";
import { partsOfOrder } from "../lib/partConsign";
import { notSent } from "../lib/consignSent";
import { useSends } from "./ConsignSend";

// Closing an order: Cancelled by the party, or Supplied (fully, or partly with the quantity supplied).
// A partial supply keeps the order open with the balance quantity; a full supply closes it (it leaves the Orders list).
export default function TpCloseOrder({ order, onClose, onDone }) {
  const sup = useTable("tpo_order_supplies", { order: "created_at", ascending: true });
  const mine = useMemo(() => sup.rows.filter((s) => s.order_id === order.id), [sup.rows, order.id]);
  const prior = mine.reduce((t, s) => t + Number(s.supplied_qty || 0), 0);
  const ordered = qtyOf(order.order_qty) || Number(order.qty) || 0;
  const { dispatchEntries, dispatchEntryOrders } = useData(); const sends = useSends();
  const unsent = sends.ready ? notSent(partsOfOrder(order.id, dispatchEntries.rows, dispatchEntryOrders.rows).map((x) => x.entry), dispatchEntryOrders.rows, sends.mails, sends.was).length : 0;
  const [reason, setReason] = useState("supplied");
  const [mode, setMode] = useState("full");
  const [qty, setQty] = useState(String(ordered || ""));
  const [date, setDate] = useState(todayISO());
  const [invoice, setInvoice] = useState(order.invoice_no || "");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const n = Number(String(qty).replace(/,/g, "")) || 0;
  const balance = Math.max(0, ordered - n);

  const pick = (m) => { setMode(m); setQty(m === "full" ? String(ordered || "") : ""); };
  const submit = async () => {
    if (busy) return;
    if (reason === "cancelled") {
      setBusy(true);
      const r = await run(supabase.from("tpo_orders").update({ order_status: "Cancelled", close_reason: "cancelled", closed_note: note.trim() || null }).eq("id", order.id), "Order cancelled");
      setBusy(false); if (r.ok) { onDone(); onClose(); } return;
    }
    if (!(n > 0)) { toast("Enter the quantity supplied.", "err"); return; }
    if (!date) { toast("Enter the dispatch date.", "err"); return; }
    if (!invoice.trim()) { toast("Enter the invoice number.", "err"); return; }
    if (mode === "partial" && !(n < ordered)) { toast(`Partly supplied means less than the ${ordered} pcs ordered. If everything was supplied, choose Fully supplied.`, "err"); return; }
    setBusy(true);
    const s = await supabase.from("tpo_order_supplies").insert({ order_id: order.id, supplied_qty: n, dispatch_date: date, invoice_no: invoice.trim(), balance_after: mode === "partial" ? balance : 0, final: mode === "full", note: note.trim() || null }).select("id").single();
    if (s.error) { setBusy(false); toast(s.error.message, "err"); return; }
    let upd;
    if (mode === "full") upd = { order_status: "Closed", batch_status: "Order Closed", close_reason: "supplied", dispatch_date: date, invoice_no: invoice.trim(), dispatched_qty: prior + n, closed_note: note.trim() || null };
    else {
      const price = Number(String(order.order_price ?? "").replace(/,/g, ""));
      upd = { order_qty: String(balance), qty: balance, ordered_qty: order.ordered_qty ?? ordered, dispatch_date: date, invoice_no: invoice.trim(), dispatched_qty: prior + n, ...(price > 0 ? { order_value: Math.round(balance * price * 100) / 100 } : {}) };
    }
    const r = await run(supabase.from("tpo_orders").update(upd).eq("id", order.id), mode === "full" ? "Order closed: fully supplied" : `Partly supplied: ${balance} pcs balance stays on the order`);
    if (!r.ok) { await supabase.from("tpo_order_supplies").delete().eq("id", s.data.id); setBusy(false); return; }
    setBusy(false); onDone(); onClose();
  };

  const chip = (on, label, c, fn) => <button type="button" className={on ? "on" : ""} style={{ "--c": c }} onClick={fn}>{label}</button>;
  return (
    <Modal title={`Close order · ${order.company_name} · ${order.brand_name}`} onClose={onClose}
      actions={<><button className="btn-ghost" onClick={onClose}>Cancel</button><button className={reason === "cancelled" ? "btn-danger" : "btn-primary"} onClick={submit} disabled={busy}>{busy ? "Saving…" : reason === "cancelled" ? "Cancel the order" : mode === "full" ? "Close: fully supplied" : "Save partial supply"}</button></>}>
      <Field label="Why is the order closing?"><div className="nx-chips" style={{ margin: 0 }}>
        {chip(reason === "supplied", "Supplied", "#16a34a", () => setReason("supplied"))}{chip(reason === "cancelled", "Cancelled by the party", "#dc2626", () => setReason("cancelled"))}</div></Field>
      {reason === "cancelled" && <Field label="Note (optional)" hint="Written into the order's history."><input className="form-inp" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. party asked to cancel on phone" /></Field>}
      {reason === "supplied" && <>
        {unsent > 0 && <div className="rg-note amber" style={{ marginBottom: 8 }}>⚠ {unsent} consignment{unsent === 1 ? "" : "s"} of this order: the invoice and builty were not sent to the party yet. You can still close the order.</div>}
        <Field label="How much was supplied?"><div className="nx-chips" style={{ margin: 0 }}>
          {chip(mode === "full", "Fully supplied", "#16a34a", () => pick("full"))}{chip(mode === "partial", "Partially supplied", "#ca8a04", () => pick("partial"))}</div></Field>
        <div className="small-muted" style={{ marginBottom: 6 }}>Ordered: <b>{ordered || "—"}</b> pcs{prior > 0 ? <> · already supplied before: <b>{prior}</b></> : null}</div>
        <div className="form-grid">
          <Field label="Quantity supplied now (pcs)"><input className="form-inp" inputMode="numeric" value={qty} onChange={(e) => setQty(e.target.value.replace(/[^0-9,]/g, ""))} /></Field>
          <Field label="Dispatch date"><input className="form-inp" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          <Field label="Invoice number"><input className="form-inp" value={invoice} onChange={(e) => setInvoice(e.target.value)} /></Field>
        </div>
        {mode === "partial" && n > 0 && n < ordered && <div className="rg-note amber" style={{ marginBottom: 8 }}>The order stays in the list with a balance of <b>{balance} pcs</b>. Close it again when the balance is supplied.</div>}
        {mode === "partial" && n >= ordered && ordered > 0 && <div className="rg-note amber" style={{ marginBottom: 8 }}>That is the full quantity. Choose Fully supplied instead.</div>}
        <Field label="Note (optional)"><input className="form-inp" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        {mine.length > 0 && <div className="small-muted">Earlier supplies: {mine.map((s) => `${fmtDate(s.dispatch_date)} · ${s.supplied_qty} pcs · inv ${s.invoice_no}`).join("; ")}</div>}
      </>}
    </Modal>);
}

// shows every supply recorded for an order (in the order form)
export function SuppliesList({ orderId }) {
  const sup = useTable("tpo_order_supplies", { order: "created_at", ascending: true });
  const mine = sup.rows.filter((s) => s.order_id === orderId);
  if (!mine.length) return null;
  return (<>
    <h4 className="tp-h">Supplied so far</h4>
    <div className="small-muted" style={{ marginBottom: 6 }}>{mine.reduce((t, s) => t + Number(s.supplied_qty), 0)} pcs in {mine.length} supply{mine.length === 1 ? "" : "s"}.</div>
    {mine.map((s) => <div key={s.id} style={{ fontSize: 13, padding: "2px 0" }}>🚚 {fmtDate(s.dispatch_date)} · <b>{s.supplied_qty}</b> pcs · invoice {s.invoice_no}{s.final ? " · final" : ` · balance ${s.balance_after}`}{s.note ? ` · ${s.note}` : ""}</div>)}
  </>);
}
