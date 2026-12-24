import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "../supabase";
import { useData, run, toast } from "../lib/data";
import { fmtDate, fmtDateTime } from "../lib/dates";
import { billGaps, billItems, billParts, billRow } from "../lib/dispatchBill";
import { notSent, orderIdsOf, sentState } from "../lib/consignSent";
import { sameDocket } from "../lib/partConsign";
import { uploadOrderDoc } from "../lib/proofs";
import { openSentFile } from "./SentDocuments";
import TpSendToParty from "./TpSendToParty";
import { Modal } from "./ui";

// what was sent to the parties from the Hub (emails and WhatsApp), to say "Sent" or "Not sent yet" on each consignment
export function useSends() {
  const [s, setS] = useState({ mails: [], was: [], ready: false }); const [tick, setTick] = useState(0);
  useEffect(() => { let live = true; Promise.all([
    supabase.from("tpo_dispatch_mails").select("entry_id, order_id, status, body, sent_at").order("sent_at", { ascending: false }).limit(1000),
    supabase.from("tpo_wa_messages").select("entry_id, order_id, status, direction, body, created_at").eq("direction", "out").order("created_at", { ascending: false }).limit(1000),
  ]).then(([m, w]) => { if (live && !m.error && !w.error) setS({ mails: m.data || [], was: w.data || [], ready: true }); }); return () => { live = false; }; }, [tick]);
  const reload = useCallback(() => setTick((x) => x + 1), []);
  return { ...s, reload };
}
const Sent = ({ st }) => st.any
  ? <span style={{ color: "#15803d", fontWeight: 700 }}>✔ Sent{[["email", "✉"], ["whatsapp", "💬"]].filter(([k]) => st[k]).map(([k, i]) => ` · ${i} ${fmtDateTime(st[k].at)}${st[k].own ? "" : " (from the full order)"}`).join("")}</span>
  : <span style={{ color: "#b45309", fontWeight: 700 }}>Not sent yet</span>;

// One consignment's paperwork in one place: invoice no. and pieces when missing, invoice and builty files, Email and WhatsApp, and whether it was sent.
export function ConsignSend({ entry, orderId, sends }) {
  const { dispatchEntries, dispatchEntryOrders, tpoOrders, tpoParties } = useData();
  const lines = dispatchEntryOrders.rows, order = tpoOrders.rows.find((o) => o.id === (orderId || entry.tpo_order_id));
  const items = useMemo(() => billItems(entry, lines, tpoOrders.rows), [entry, lines, tpoOrders.rows]);
  const parts = useMemo(() => billParts(entry, lines, tpoOrders.rows, dispatchEntries.rows), [entry, lines, tpoOrders.rows, dispatchEntries.rows]);
  const party = tpoParties.rows.find((p) => p.id === (entry.tpo_party_id || order?.party_id)) || {};
  const row = useMemo(() => billRow(entry, items, { email: order?.email_address || party.email, phone: order?.contact_no || party.phone, id: party.id }), [entry, items, order, party.email, party.phone, party.id]);
  const mine = lines.filter((l) => l.entry_id === entry.id); // the pieces are asked here for a bill with one product
  const needInv = !String(entry.ref_no || "").trim(), needPcs = mine.length < 2 && !(items[0]?.units > 0);
  const [inv, setInv] = useState(""); const [pcs, setPcs] = useState(""); const [busy, setBusy] = useState("");
  const st = sentState(entry, orderIdsOf(entry, lines), sends.mails, sends.was);
  const twins = order ? sameDocket(order.id, entry, dispatchEntries.rows, lines) : [];
  const reload = () => { dispatchEntries.reload(); dispatchEntryOrders.reload(); tpoOrders.reload(); };
  const save = async () => {
    const n = Number(String(pcs).replace(/,/g, "")), i = inv.trim();
    if (pcs.trim() && !(Number.isInteger(n) && n > 0)) { toast("Pieces must be a whole number, more than 0.", "err"); return; }
    if (!i && !pcs.trim()) { toast("Type the invoice number or the pieces first.", "err"); return; }
    setBusy("save");
    const own = { ...(i ? { ref_no: i } : {}), ...(pcs.trim() && !mine.length ? { units: n } : {}) };
    let ok = true;
    if (Object.keys(own).length) ok = (await run(supabase.from("dispatch_entries").update(own).eq("id", entry.id), "Saved")).ok;
    if (ok && pcs.trim() && mine.length) ok = (await run(supabase.from("dispatch_entry_orders").update({ units: n }).eq("id", mine[0].id), Object.keys(own).length ? undefined : "Saved")).ok;
    setBusy(""); if (ok) { setInv(""); setPcs(""); } reload();
  };
  const upload = async (kind, file) => {
    if (!file) return; setBusy(kind);
    const up = await uploadOrderDoc(entry.id, file, kind);
    if (up.error) toast(up.error, "err"); else await run(supabase.from("dispatch_entries").update({ [kind === "invoice" ? "invoice_path" : "bilty_path"]: up.path }).eq("id", entry.id), kind === "invoice" ? "Invoice saved" : "Builty saved");
    setBusy(""); reload();
  };
  const gaps = billGaps(entry, items);
  return (
    <div className="cns-box">
      {sends.ready && (entry.dispatched_on || st.any) && <div style={{ marginBottom: 6 }}><Sent st={st} /></div>}
      {twins.length > 0 && <div className="rg-note amber" style={{ marginBottom: 6 }}>⚠ Docket {entry.lr_no} is also on another consignment of this order ({twins.map((t) => `${t.cases} box${t.cases === 1 ? "" : "es"}${t.dispatched_on ? `, sent ${fmtDate(t.dispatched_on)}` : ""}`).join("; ")}). Was it entered twice? If yes, press Remove… on one of them.</div>}
      {(needInv || needPcs) && <div className="cns-line">
        {needInv && <input className="form-inp" aria-label="Invoice number" placeholder="Invoice number" value={inv} onChange={(e) => setInv(e.target.value)} />}
        {needPcs && <input className="form-inp" aria-label="Pieces" inputMode="numeric" placeholder="Pieces in it" value={pcs} onChange={(e) => setPcs(e.target.value)} />}
        <button type="button" className="btn-ghost sm" disabled={!!busy} onClick={save}>{busy === "save" ? "Saving…" : "Save"}</button>
      </div>}
      <div className="cns-line">
        {[["invoice", "Invoice", "application/pdf", entry.invoice_path], ["bilty", "Builty", "application/pdf,image/jpeg,image/png,image/webp", entry.bilty_path]].map(([k, t, acc, path]) => <span key={k} className="cns-doc">
          <b>{path ? "✔" : "○"} {t}</b>
          {path && <button type="button" className="btn-ghost sm" onClick={() => openSentFile(path)}>📎 Open</button>}
          <label className="btn-ghost sm" style={{ cursor: "pointer" }}>{busy === k ? "Uploading…" : path ? "Replace" : "⬆ Upload"}<input type="file" aria-label={`${t} file`} accept={acc} style={{ display: "none" }} disabled={!!busy} onChange={(e) => { upload(k, e.target.files[0]); e.target.value = ""; }} /></label>
        </span>)}
      </div>
      <TpSendToParty compact row={row} parts={parts} gaps={gaps} partyEmail={party.email || ""} partyPhone={party.phone || ""} onSent={sends.reload} />
    </div>);
}

// "✉ Send to party…" on every third-party bill of the dispatch board
export function BillSend({ entry, sends }) {
  const { dispatchEntryOrders } = useData(); const [open, setOpen] = useState(false);
  if (entry.source !== "tp") return null;
  const st = sentState(entry, orderIdsOf(entry, dispatchEntryOrders.rows), sends.mails, sends.was);
  return (<>
    <button type="button" className="fx-mini" title="Invoice, builty, email and WhatsApp of this bill" onClick={() => setOpen(true)}>{sends.ready && st.any ? "✔ Sent to party" : "✉ Send to party…"}</button>
    {open && <Modal wide title={`Send to party · ${entry.party_name} · ${entry.ref_no || "bill"}`} onClose={() => setOpen(false)} actions={<button className="btn-ghost" onClick={() => setOpen(false)}>Close</button>}><ConsignSend entry={entry} sends={sends} /></Modal>}
  </>);
}

// a reminder, never a block: goods have left but the party got no papers from the Hub (closed orders too)
export function NotSentStrip({ sends }) {
  const { dispatchEntries, dispatchEntryOrders } = useData(); const [open, setOpen] = useState(false);
  const rows = sends.ready && !dispatchEntryOrders.loading ? notSent(dispatchEntries.rows, dispatchEntryOrders.rows, sends.mails, sends.was) : [];
  if (!rows.length) return null;
  return (<div className="rg-note amber" style={{ marginBottom: 10 }}>⚠ {rows.length} consignment{rows.length === 1 ? " has" : "s have"} left, but the invoice and builty were not sent to the party from the Hub. <button type="button" className="link-btn" onClick={() => setOpen(!open)}>{open ? "Hide" : "Show"}</button>
    {open && rows.map((e) => <div key={e.id} style={{ padding: "4px 0" }}><b>{e.party_name}</b> · {e.product || "—"} · {e.cases} box{e.cases === 1 ? "" : "es"} · sent {fmtDate(e.dispatched_on)}{e.lr_no ? ` · LR ${e.lr_no}` : ""} <BillSend entry={e} sends={sends} /></div>)}
  </div>);
}
