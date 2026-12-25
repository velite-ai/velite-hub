import { Fragment, useMemo, useState } from "react";
import { supabase } from "../supabase";
import { useData, run, toast } from "../lib/data";
import { Empty, Field, Modal } from "./ui";
import { fmtDate, fmtDateTime } from "../lib/dates";
import { istDate } from "../lib/dispatch";
import { PI_LABEL, balanceRows, buildFrTicks, buildTick, byParty, daysBetween, frOpen, lastEdit, orderOpen, parseSlip, slipEditNotes, waitLevel } from "../lib/dispatchReady";
import { downloadCsv } from "../lib/csv";
import { advanceMaps } from "../lib/dispatchAdvance";
import { AdvanceBook, AdjustAdvance } from "./DispatchAdvance";

// Dispatch board, "Ready party-wise" tab: boxes packed against each third-party order (typed by Head Office from the store's slip),
// what has gone, what is going today, and the balance. PI and payment are typed here and only warn; nothing is ever blocked.
const inr = (v) => (v == null || v === "" || Number(v) === 0 ? "—" : `₹${Number(v).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`);
const FROM = { invoice: "console invoice", proforma: "console proforma", order: "console order value", typed: "typed here" };
const WARN_COL = { pi: "#b45309", inv: "#b45309", pay: "#b91c1c", over: "#b91c1c" };

// a money box: saves when you leave it, only if the figure changed; a figure that is not a number is refused
function AmountBox({ value, onSave, placeholder, fallback = 0 }) {
  return <input className="form-inp" style={{ width: 120, textAlign: "right" }} defaultValue={value || ""} placeholder={placeholder} inputMode="decimal" onBlur={(e) => { const raw = e.target.value.trim(); const v = Number(raw.replace(/,/g, "")); if (raw === "" && fallback > 0) e.target.value = fallback; /* emptied: back to the console's figure */ if (raw !== "" && (!Number.isFinite(v) || v < 0)) { toast("Type the amount in numbers.", "err"); return; } if ((raw === "" ? 0 : v) !== (value || 0)) onSave(raw === "" ? null : v); }} />;
}

export default function DispatchReady({ rows, day, q, names, kind = "tp" }) {
  const { me, dispatchPacked, dispatchOrderInfo, dispatchEntries, dispatchEntryOrders, dispatchAdvances } = useData(); const fr = kind === "fr"; const key = (r) => (fr ? { fr_order_id: r.id } : { order_id: r.id });
  const [open, setOpen] = useState({}); const [slip, setSlip] = useState(null); const [qty, setQty] = useState({}); const [how, setHow] = useState({}); const [busy, setBusy] = useState("");
  const [book, setBook] = useState(null); const [adjust, setAdjust] = useState(null);
  const left = useMemo(() => advanceMaps(dispatchAdvances.rows, kind).left, [dispatchAdvances.rows, kind]);
  const byName = me?.full_name || me?.name || null;
  const shown = useMemo(() => { const t = q.trim().toLowerCase(); return t ? rows.filter((r) => `${r.party} ${r.product}`.toLowerCase().includes(t)) : rows; }, [rows, q]);
  const parties = useMemo(() => byParty(shown), [shown]);
  const saveInfo = async (r, change) => { const res = await run(supabase.from("dispatch_order_info").upsert({ ...key(r), pi_state: r.pi, ...change, updated_by_name: byName, updated_at: new Date().toISOString() }, { onConflict: fr ? "fr_order_id" : "order_id" })); if (res.ok) dispatchOrderInfo.reload(); };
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
  // how long the oldest packed box of these orders has been waiting (amber from 3 days, red from 7)
  const waitCell = (orders) => { const d = orders.filter((r) => r.balance > 0).flatMap((r) => r.slips.map((x) => x.packed_on)).sort()[0]; if (!d) return <span className="small-muted">—</span>; const n = daysBetween(d, day); const c = { ok: "#64748b", amber: "#b45309", red: "#b91c1c" }[waitLevel(n)]; return <span style={{ color: c, fontWeight: waitLevel(n) === "ok" ? 400 : 700 }}>{n} day{n === 1 ? "" : "s"}<div className="small-muted">{fmtDate(d)}</div></span>; };
  const waitingCsv = () => { const g = balanceRows(rows, day); downloadCsv(`dispatch-waiting-${day}.csv`, [["Party", "Boxes waiting", "Orders", "Waiting since", "Days", "Invoice value", "Payment pending", "Why waiting"], ...g.map((x) => [x.party, x.boxes, x.orders, x.since || "", x.days, x.value || "", x.pending || "", x.reasons.join("; ")])]); };
  const cancelSlip = async (s) => { const why = window.prompt("Why is this packing slip being cancelled? (for example: typed against the wrong order)"); if (!why || !why.trim()) return; const res = await run(supabase.from("dispatch_packed").update({ cancelled_at: new Date().toISOString(), cancel_reason: why.trim() }).eq("id", s.id), "Packing slip cancelled"); if (res.ok) dispatchPacked.reload(); };
  const editSlip = (r, s) => setSlip({ ref: r.id, row: r, slip: s });
  // Edit on a party line: opens the party, and its packing slip straight away when there is only one
  const editParty = (p) => { setOpen((x) => ({ ...x, [p.key]: true })); const all = p.orders.flatMap((r) => r.slips.map((s) => [r, s])); if (all.length === 1) editSlip(...all[0]); };
  return <div className="fx-card">
    <div className="fx-card-h"><h3>① Ready &amp; plan — {fr ? "Franchisee (B)" : "Third-party (A)"}</h3><span className="fx-sp" /><button className="btn-ghost sm" onClick={waitingCsv} title="Packed boxes still waiting, party by party">📗 Excel</button><button className="btn-ghost sm" onClick={() => setBook({})}>💰 Advance payment</button><button className="btn-primary sm" onClick={() => setSlip({})}>＋ Packing slip</button></div>
    <div className="small-muted" style={{ margin: "0 0 8px" }}>Boxes appear here when a packing slip is typed against {fr ? "a franchisee order (the list comes from the console; orders it shows as dispatched are left out)" : "an order"}. Ready = packed − dispatched. {fr ? <>The <b>invoice value</b> and payment come from the console by themselves; type a figure only to correct it.</> : <>Type the actual <b>invoice value</b> and the payment received; the app shows what is still pending.</>} Warnings never block: you decide what goes.</div>
    {parties.length === 0 ? <Empty>No packed boxes yet. When the store hands over a packing slip, press “＋ Packing slip” and type it against the order.</Empty> :
      <div className="table-wrap"><table className="tbl dp-t"><thead><tr><th>Party / product</th><th className="r">Packed</th><th className="r">Invoice value</th><th>Proforma</th><th className="r">Payment received</th><th className="r">Payment pending</th><th className="r">On lorry</th><th className="r">Send today</th><th className="r">Still waiting</th><th>Waiting since</th><th>Check</th><th /></tr></thead>
        <tbody>{parties.map((p) => <Fragment key={p.key}>
          <tr className="dp-party" onClick={() => setOpen((x) => ({ ...x, [p.key]: !x[p.key] }))} style={{ cursor: "pointer", background: "#f8fafc" }}>
            <td><b>{open[p.key] ? "▾" : "▸"} {p.party}</b> <span className="small-muted">{p.orders.length} order{p.orders.length === 1 ? "" : "s"}</span>{left.get(p.key) > 0 && <div><button className="dp-w" style={{ color: "#0f766e", borderColor: "#0f766e", background: "#f0fdfa", cursor: "pointer" }} onClick={(e) => { e.stopPropagation(); setBook({ seed: p.key }); }}>💰 Advance left {inr(left.get(p.key))}</button></div>}</td>
            <td className="r"><b>{p.ready}</b></td><td className="r">{inr(p.value)}</td><td /><td className="r">{inr(p.received)}</td><td className="r">{inr(p.pending)}</td><td className="r">{p.toGo || "—"}</td><td />
            <td className="r"><b>{p.balance}</b></td><td>{waitCell(p.orders)}</td>
            <td>{p.warnings > 0 && <span className="dp-w" style={{ color: "#b45309", borderColor: "#b45309" }}>{p.warnings} to check</span>}</td><td className="dp-act"><button className="fx-mini" title="Correct the packing slip, invoice value or payment of this party" onClick={(e) => { e.stopPropagation(); editParty(p); }}>✎ Edit</button></td></tr>
          {open[p.key] && p.orders.map((r) => <tr key={r.id}>
            <td style={{ paddingLeft: 28 }}>{r.product || "—"}<div className="small-muted">packed {r.packed}{r.orderBoxes ? ` of ${r.orderBoxes} boxes` : ""}{r.sentBefore ? ` · sent earlier ${r.sentBefore}` : ""}</div>
              {r.slips.map((s) => <div key={s.id} className="small-muted">▫ {fmtDate(s.packed_on)} · {s.boxes} box{s.boxes === 1 ? "" : "es"}{s.slip_no ? ` · slip ${s.slip_no}` : ""}{s.note ? ` · ${s.note}` : ""} <button className="fx-mini" style={{ marginLeft: 6 }} onClick={() => editSlip(r, s)}>✎ Edit</button> <button className="fx-mini" onClick={() => cancelSlip(s)}>Cancel</button>{lastEdit(s) && <div>edited by {lastEdit(s).by}, {fmtDateTime(lastEdit(s).at)}{lastEdit(s).boxes !== s.boxes ? ` (was ${lastEdit(s).boxes} boxes)` : ""}</div>}</div>)}</td>
            <td className="r">{r.ready}</td><td className="r"><AmountBox key={`v${r.value}`} value={r.value} fallback={r.consoleValue} placeholder="type invoice value" onSave={(v) => saveInfo(r, { invoice_value: v })} />{fr ? r.valueFrom && <div className="small-muted">{FROM[r.valueFrom]}{r.valueFrom === "typed" && r.consoleValue > 0 && r.consoleValue !== r.value ? ` · console ${inr(r.consoleValue)}` : ""}</div> : r.ordered > 0 && <div className="small-muted" title="The value on the order. Production never matches it exactly, so type the invoice value.">ordered {inr(r.ordered)}</div>}</td>
            <td><select className="inp inp-filter" value={r.pi} onChange={(e) => saveInfo(r, { pi_state: e.target.value })}>{Object.entries(PI_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></td>
            <td className="r"><AmountBox key={`p${r.paid}`} value={r.paid} fallback={r.consoleReceived} placeholder="0" onSave={(v) => saveInfo(r, { received: v })} />
              {r.advance > 0 && <div className="small-muted" style={{ color: "#0f766e" }}>+ advance {inr(r.advance)}</div>}
              {r.partyId && left.get(r.partyId) > 0 && (r.value > 0 ? r.value - r.received > 0.5 && <button className="fx-mini" onClick={() => setAdjust(r)}>Adjust advance</button> : <div className="small-muted">Type the invoice value to adjust the advance</div>)}</td>
            <td className="r">{r.value > 0 ? inr(Math.max(0, r.value - r.received)) : <span className="small-muted">—</span>}</td>
            <td className="r">{r.toGo || "—"}</td>
            <td className="r"><input className="form-inp" style={{ width: 70, textAlign: "right" }} inputMode="numeric" placeholder="0" value={qty[r.id] ?? ""} onChange={(e) => setQty((x) => ({ ...x, [r.id]: e.target.value }))} /></td>
            <td className="r">{r.balance}</td><td>{waitCell([r])}</td>
            <td>{r.warnings.map((w) => <span key={w.key} className="dp-w" style={{ color: WARN_COL[w.key], borderColor: WARN_COL[w.key] }}>{w.text}</span>)}{r.orderBoxes && r.packed < r.orderBoxes ? <span className="dp-w" style={{ color: "#64748b", borderColor: "#94a3b8" }}>Rest of the order not packed yet ({r.packed} of {r.orderBoxes})</span> : null}</td>

            <td className="dp-act"><button className="fx-mini" onClick={() => setSlip({ ref: r.id })}>＋ Slip</button></td></tr>)}
          {open[p.key] && <tr key={`${p.key}-send`} style={{ background: "#f0fdfa" }}><td colSpan={12} style={{ paddingLeft: 28 }}>
            <span className="small-muted">③ How to send: </span><HowPick names={names} value={how[p.key] ?? p.orders.find((o) => o.order.dispatch_through)?.order.dispatch_through ?? ""} onChange={(v) => setHow((x) => ({ ...x, [p.key]: v }))} />
            <button className="fx-mini" style={{ marginLeft: 8 }} onClick={() => fillAll(p)}>Fill all balance</button>
            <button className="btn-primary sm" style={{ marginLeft: 8 }} disabled={busy === p.key} onClick={() => sendToday(p)}>{busy === p.key ? "Saving…" : "③ Send today"}</button>
            <span className="small-muted" style={{ marginLeft: 8 }}>{fr ? "One bill per order: type the boxes against each order." : "One bill for this party: type the boxes against each order."}</span></td></tr>}
        </Fragment>)}</tbody></table></div>}
    {book && <AdvanceBook kind={kind} day={day} seed={book.seed} rows={rows} onClose={() => setBook(null)} />}
    {adjust && <AdjustAdvance r={adjust} left={left.get(adjust.partyId) || 0} onClose={() => setAdjust(null)} />}
    {slip && <SlipForm kind={kind} seed={slip} day={day} byName={byName} onClose={() => setSlip(null)} onSaved={() => { setSlip(null); dispatchPacked.reload(); }} />}
  </div>;
}

// "How to send": pick from the transporters list (BY HAND, DELHIVERY, ...); "Other" lets a new word be typed
function HowPick({ names, value, onChange }) {
  const list = names || []; const known = list.some((n) => n.toLowerCase() === String(value || "").trim().toLowerCase());
  const [other, setOther] = useState(!!String(value || "").trim() && !known);
  return <span><select className="form-inp" style={{ width: 230 }} value={other ? "__other" : known ? list.find((n) => n.toLowerCase() === String(value).trim().toLowerCase()) : ""} onChange={(e) => { if (e.target.value === "__other") { setOther(true); onChange(""); } else { setOther(false); onChange(e.target.value); } }}>
      <option value="">— choose how to send —</option>{list.map((n) => <option key={n} value={n}>{n}</option>)}<option value="__other">Other (type it)</option></select>
    {other && <input className="form-inp" style={{ width: 200, marginLeft: 6 }} placeholder="e.g. client will pick up" value={value || ""} onChange={(e) => onChange(e.target.value)} />}</span>;
}

const nrm = (v) => String(v ?? "").trim().replace(/\s+/g, " ").toUpperCase();
function SlipForm({ kind, seed, day, byName, onClose, onSaved }) {
  const { tpoOrders, frOrders, tpoParties, frPartners } = useData(); const fr = kind === "fr"; const old = seed.slip || null; // old = the slip being edited
  const [f, setF] = useState({ order_id: seed.ref || "", boxes: old ? String(old.boxes) : "", packed_on: old?.packed_on || day, slip_no: old?.slip_no || "", note: old?.note || "" }); const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  // every open order with the party it belongs to (the key is the Party master's id / code)
  const open = useMemo(() => fr
    ? frOrders.rows.filter((o) => frOpen(o) || (old && o.id === seed.ref)).map((o) => ({ id: o.id, party: o.party_code || nrm(o.party_name), label: `${o.id}${o.proforma_no ? ` · PI ${o.proforma_no}` : ""}${o.net_payable ? ` · ₹${Number(o.net_payable).toLocaleString("en-IN")}` : ""}${o.placed_on ? ` · ${fmtDate(o.placed_on)}` : ""}` }))
    : tpoOrders.rows.filter((o) => orderOpen(o) || (old && o.id === seed.ref)).map((o) => ({ id: o.id, party: o.party_id || nrm(o.company_name), label: `${o.brand_name}${o.pack_size ? ` ${o.pack_size}` : ""}${o.order_qty ? ` · ${o.order_qty}` : ""}${o.order_date ? ` · ${fmtDate(o.order_date)}` : ""}` })), [fr, frOrders.rows, tpoOrders.rows, old, seed.ref]);
  const parties = useMemo(() => {
    const m = new Map();
    if (fr) frPartners.rows.filter((p) => p.is_active !== false).forEach((p) => m.set(p.code, { key: p.code, label: `${p.name}${p.city ? `, ${p.city}` : ""}` }));
    else tpoParties.rows.filter((p) => p.is_active !== false).forEach((p) => m.set(p.id, { key: p.id, label: p.name }));
    // a party with an open order that is not in the master yet is still offered, so a slip is never stuck
    const src = fr ? frOrders.rows.filter(frOpen).map((o) => [o.party_code || nrm(o.party_name), o.party_name]) : tpoOrders.rows.filter(orderOpen).map((o) => [o.party_id || nrm(o.company_name), o.company_name]);
    src.forEach(([k, l]) => { if (!m.has(k)) m.set(k, { key: k, label: `${l} (not in the master)` }); });
    const seen = new Map(); // two parties with the same name get a number, so each line in the list is different
    return [...m.values()].sort((a, b) => a.label.localeCompare(b.label)).map((p) => { const k = p.label.toLowerCase(); const c = (seen.get(k) || 0) + 1; seen.set(k, c); return c > 1 ? { ...p, label: `${p.label} (${c})` } : p; });
  }, [fr, frPartners.rows, tpoParties.rows, frOrders.rows, tpoOrders.rows]);
  const [party, setParty] = useState(() => (seed.ref ? (open.find((o) => o.id === seed.ref)?.party || "") : ""));
  const [partyText, setPartyText] = useState(() => parties.find((p) => p.key === (seed.ref ? (open.find((o) => o.id === seed.ref)?.party || "") : ""))?.label || "");
  const pickParty = (text) => { setPartyText(text); const hit = parties.find((p) => p.label.toLowerCase() === text.trim().toLowerCase()); setParty(hit ? hit.key : ""); setF((x) => ({ ...x, order_id: "" })); };
  const orders = open.filter((o) => o.party === party);
  const save = async () => {
    if (!party) { toast("Choose the party first.", "err"); return; }
    if (!f.order_id) { toast("Choose the order this slip is for.", "err"); return; }
    const p = parseSlip(f); if (p.error) { toast(p.error, "err"); return; }
    if (old) {
      setBusy(true); const u = await supabase.from("dispatch_packed").update({ ...(fr ? { fr_order_id: f.order_id } : { order_id: f.order_id }), ...p.row }).eq("id", old.id).is("cancelled_at", null).select("id"); setBusy(false);
      if (u.error) { toast(u.error.message, "err"); return; }
      if (!u.data?.length) { toast("Nothing was changed: this slip was cancelled meanwhile. Refresh the page.", "err"); return; }
      toast("Packing slip corrected"); onSaved(); return;
    }
    setBusy(true); const r = await run(supabase.from("dispatch_packed").insert({ ...(fr ? { fr_order_id: f.order_id } : { order_id: f.order_id }), ...p.row, created_by_name: byName }), "Packing slip saved"); setBusy(false); if (r.ok) onSaved();
  };
  const notes = old && f.order_id ? slipEditNotes({ slip: old, row: seed.row, form: f, today: istDate() }) : [];
  return <Modal title={`${old ? "Edit packing slip" : "Packing slip"} · ${fr ? "Franchisee" : "Third-party"}`} onClose={onClose} actions={<><button className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" onClick={save} disabled={busy}>{busy ? "Saving…" : old ? "Save changes" : "Save slip"}</button></>}>
    <div className="small-muted" style={{ marginBottom: 8 }}>{old ? "Correct what is wrong and press Save changes. The old figure and your name are kept on record." : "Type what the store's packing slip says. Step by step: party → order → boxes. The boxes then show as Ready for this party."}</div>
    {notes.map((t) => <div key={t} className="rg-note amber">{t}</div>)}
    <div className="form-grid">
      <Field label={`① Party (from the ${fr ? "Franchisee" : "Third-party"} master)`} hint={partyText && !party ? "Not in the list yet: keep typing, then choose the name from the list" : "Click the box, type part of the name, and choose from the list"}><input className="form-inp" list="slip-parties" value={partyText} onChange={(e) => pickParty(e.target.value)} placeholder="Type or choose the party" autoComplete="off" /><datalist id="slip-parties">{parties.map((p) => <option key={p.key} value={p.label} />)}</datalist></Field>
      <Field label="② Order of this party" hint={party && orders.length === 0 ? "This party has no open order. Check the order is entered, or choose another party." : "Only orders not yet dispatched are listed"}><select className="form-inp" value={f.order_id} onChange={set("order_id")} disabled={!party}><option value="">— choose order —</option>{orders.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select></Field>
      <Field label="③ Boxes packed (on this slip)"><input className="form-inp" inputMode="numeric" value={f.boxes} onChange={set("boxes")} placeholder="e.g. 25" /></Field>
      <Field label="Date of the slip"><input type="date" className="form-inp" value={f.packed_on} onChange={set("packed_on")} /></Field>
      <Field label="Slip no. (optional)"><input className="form-inp" value={f.slip_no} onChange={set("slip_no")} /></Field>
      <Field label="Note (optional)"><input className="form-inp" value={f.note} onChange={set("note")} placeholder="e.g. balance of the order" /></Field>
    </div>
  </Modal>;
}
