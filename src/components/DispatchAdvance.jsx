import { useMemo, useState } from "react";
import { supabase } from "../supabase";
import { useData, run, toast } from "../lib/data";
import { Empty, Field, Modal } from "./ui";
import { fmtDate } from "../lib/dates";
import { advanceParties, adjustOffer, parseAmount } from "../lib/dispatchAdvance";

const inr = (v) => `₹${Number(v || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const MODES = ["Bank transfer", "UPI", "Cheque", "Cash"];

// "Advance payment": type a new advance, and see every party's advance (received, adjusted, left)
export function AdvanceBook({ kind, day, seed, onClose }) {
  const { dispatchAdvances, tpoParties, frPartners } = useData(); const fr = kind === "fr";
  const parties = useMemo(() => {
    const seen = new Map();
    return (fr ? frPartners.rows.map((p) => ({ key: p.code, label: `${p.name}${p.city ? `, ${p.city}` : ""}`, on: p.is_active })) : tpoParties.rows.map((p) => ({ key: p.id, label: p.name, on: p.is_active })))
      .filter((p) => p.on !== false && p.label).sort((a, b) => a.label.localeCompare(b.label))
      .map((p) => { const k = p.label.toLowerCase(), c = (seen.get(k) || 0) + 1; seen.set(k, c); return c > 1 ? { ...p, label: `${p.label} (${c})` } : p; });
  }, [fr, frPartners.rows, tpoParties.rows]);
  const [f, setF] = useState({ party: parties.find((p) => p.key === seed)?.label || "", amount: "", on: day, mode: "", note: "" });
  const [busy, setBusy] = useState(false); const [open, setOpen] = useState(seed || "");
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const hit = parties.find((p) => p.label.toLowerCase() === f.party.trim().toLowerCase());
  const list = useMemo(() => advanceParties(dispatchAdvances.rows, kind), [dispatchAdvances.rows, kind]);
  const save = async () => {
    if (!hit) return toast("Choose the party from the list.", "err");
    const amount = parseAmount(f.amount); if (!amount) return toast("Type the advance amount in numbers.", "err");
    setBusy(true); const r = await run(supabase.rpc("dispatch_advance_add", { p_source: kind, p_key: hit.key, p_amount: amount, p_date: f.on || null, p_mode: f.mode, p_note: f.note }), `Advance of ${inr(amount)} saved for ${hit.label}`); setBusy(false);
    if (r.ok) { setF((x) => ({ ...x, party: "", amount: "", mode: "", note: "" })); setOpen(hit.key); dispatchAdvances.reload(); }
  };
  return <Modal title={`Advance payment · ${fr ? "Franchisee" : "Third-party"}`} onClose={onClose} wide actions={<><button className="btn-ghost" onClick={onClose}>Close</button><button className="btn-primary" onClick={save} disabled={busy}>{busy ? "Saving…" : "Save advance"}</button></>}>
    <div className="form-grid">
      <Field label="Party" hint={f.party && !hit ? "Keep typing, then choose the name from the list" : ""}><input className="form-inp" list="adv-parties" autoComplete="off" value={f.party} onChange={set("party")} placeholder="Type or choose the party" /><datalist id="adv-parties">{parties.map((p) => <option key={p.key} value={p.label} />)}</datalist></Field>
      <Field label="Advance received ₹"><input className="form-inp" inputMode="decimal" autoComplete="off" value={f.amount} onChange={set("amount")} placeholder="e.g. 50000" /></Field>
      <Field label="Date received"><input type="date" className="form-inp" value={f.on} onChange={set("on")} /></Field>
      <Field label="Paid by (optional)"><select className="form-inp" value={f.mode} onChange={set("mode")}><option value="">— choose —</option>{MODES.map((m) => <option key={m}>{m}</option>)}</select></Field>
      <Field label="UTR / cheque no. / note (optional)" wide><input className="form-inp" autoComplete="off" value={f.note} onChange={set("note")} /></Field>
    </div>
    <h4 style={{ margin: "14px 0 6px" }}>Advances so far</h4>
    {list.length === 0 ? <Empty>No advance entered yet.</Empty> : <div className="table-wrap"><table className="tbl"><thead><tr><th>Party</th><th className="r">Received</th><th className="r">Adjusted</th><th className="r">Left</th></tr></thead><tbody>
      {list.map((p) => [<tr key={p.key} style={{ cursor: "pointer" }} onClick={() => setOpen(open === p.key ? "" : p.key)}><td><b>{open === p.key ? "▾" : "▸"} {p.party}</b></td><td className="r">{inr(p.got)}</td><td className="r">{inr(p.used)}</td><td className="r"><b>{inr(p.left)}</b></td></tr>,
        open === p.key && <tr key={`${p.key}-l`}><td colSpan={4}>{p.lines.map((a) => <AdvLine key={a.id} a={a} />)}</td></tr>])}
    </tbody></table></div>}
  </Modal>;
}

function AdvLine({ a }) {
  const { dispatchAdvances } = useData(); const off = !!a.cancelled_at, adj = a.kind === "adjust";
  const cancel = async () => {
    const why = window.prompt(adj ? "Why is this adjustment being undone? The amount goes back to the advance." : "Why is this advance being cancelled?"); if (!why || !why.trim()) return;
    const r = await run(supabase.rpc("dispatch_advance_cancel", { p_id: a.id, p_reason: why.trim() }), adj ? "Adjustment undone" : "Advance cancelled"); if (r.ok) dispatchAdvances.reload();
  };
  return <div className="small-muted" style={{ padding: "3px 0" }}><span style={off ? { textDecoration: "line-through" } : undefined}>{fmtDate(a.on_date)} · {adj ? `− ${inr(a.amount)} adjusted in ${a.ref || "an order"}` : `+ ${inr(a.amount)} received${a.mode ? ` by ${a.mode}` : ""}${a.note ? ` · ${a.note}` : ""}`} · {a.created_by_name || "—"}</span>
    {off ? ` · cancelled by ${a.cancelled_by_name || "—"}: ${a.cancel_reason}` : <button className="fx-mini" style={{ marginLeft: 6 }} onClick={cancel}>{adj ? "Undo" : "Cancel"}</button>}</div>;
}

// use the party's advance for one order
export function AdjustAdvance({ r, left, onClose }) {
  const { dispatchAdvances } = useData(); const pending = Math.max(0, r.value - r.received);
  const [amt, setAmt] = useState(String(adjustOffer(r, left) || "")); const [busy, setBusy] = useState(false); const v = parseAmount(amt);
  const save = async () => {
    if (!v) return toast("Type the amount in numbers.", "err");
    if (v > left) return toast(`Only ${inr(left)} of advance is left.`, "err");
    if (v > pending + 0.5 && !window.confirm(`This is more than the ${inr(pending)} pending on this order. Adjust it anyway?`)) return;
    setBusy(true); const res = await run(supabase.rpc("dispatch_advance_adjust", { p_source: r.kind, p_order: r.id, p_amount: v }), `${inr(v)} of advance adjusted`); setBusy(false);
    if (res.ok) { dispatchAdvances.reload(); onClose(); }
  };
  return <Modal title="Adjust advance" onClose={onClose} actions={<><button className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" onClick={save} disabled={busy}>{busy ? "Saving…" : "Adjust"}</button></>}>
    <p className="modal-text"><b>{r.party}</b><br />{r.product}</p>
    <p className="modal-text">Pending on this order: <b>{inr(pending)}</b><br />Advance left with us: <b>{inr(left)}</b></p>
    <Field label="Adjust this much ₹"><input className="form-inp" inputMode="decimal" autoComplete="off" value={amt} onChange={(e) => setAmt(e.target.value)} /></Field>
    {v > 0 && <div className="small-muted">After this: pending {inr(Math.max(0, pending - v))}, advance left {inr(Math.max(0, left - v))}.</div>}
  </Modal>;
}
