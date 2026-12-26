import { useCallback, useEffect, useState } from "react";
import { supabase } from "../supabase";
import { toast, useData } from "../lib/data";
import { fmtDate, fmtDateTime } from "../lib/dates";
import { isOpen } from "../lib/tpOrders";
import { proofUrl } from "../lib/proofs";
import { mobile10, parseEmails } from "../lib/dispatchMail";
import { canReply, ownWhatsApp } from "../lib/waReply";
import { ORDER_ASKS, COMMON_ASKS, ASK_LABEL, partyGaps, haveNow, suggestAsk, suggestCommon, sameParty, askMessage, orderFormUrl, answerText, waits } from "../lib/askParty";
import { Field, Modal, useConfirm } from "./ui";

const VIA = { email: "by email", whatsapp: "on WhatsApp", own: "from own WhatsApp", copied: "(link copied)" };
const errText = async (error) => { try { const j = await error.context.json(); if (j?.error) return j.error; } catch { /* keep generic */ } return error.message; };

// On an open order: what is missing from the party, the button to ask, and the answers that came back.
export default function TpAskParty({ row }) {
  const { tpoOrders } = useData(); const [open, setOpen] = useState(false), [links, setLinks] = useState([]), [ans, setAns] = useState([]), [busy, setBusy] = useState(false), [ask, dialog] = useConfirm();
  const load = useCallback(async () => {
    const [l, a] = await Promise.all([supabase.from("tpo_ask_links").select("id, status, sent, expires_at, created_at, created_by_name, opened_at, answered_at").contains("order_ids", [row.id]).order("created_at", { ascending: false }),
      supabase.from("tpo_ask_answers").select("id, link_id, field, answer, old_value, state, created_at, decided_by_name, decided_at").eq("order_id", row.id).order("created_at", { ascending: false })]);
    if (l.error || a.error) { toast("Could not read the party's answers: " + (l.error || a.error).message, "err"); return; }
    setLinks(l.data || []); setAns(a.data || []);
  }, [row.id]);
  useEffect(() => { load(); const ch = supabase.channel(`ask-${row.id}-${Math.random().toString(36).slice(2)}`).on("postgres_changes", { event: "*", schema: "public", table: "tpo_ask_answers", filter: `order_id=eq.${row.id}` }, () => { load(); tpoOrders.reload(); }).subscribe(); return () => { supabase.removeChannel(ch); }; }, [load]); // eslint-disable-line react-hooks/exhaustive-deps
  const gaps = partyGaps(row), todo = ans.filter(waits), rest = ans.filter((r) => !waits(r)), last = links[0];
  const see = async (path) => { const u = await proofUrl(path); if (u) window.open(u, "_blank", "noopener"); else toast("Could not open the file.", "err"); };
  const decide = async (r, take) => {
    const q = r.field === "advance" && take ? { title: "Is the money in the bank?", body: `${answerText(r)}.\nThe order will show the advance as Received.`, okText: "Yes, received" }
      : r.field === "affidavit" && take ? { title: "Did you open and check the affidavit?", body: "It should be signed, stamped and attested. It will be marked received for every order on this link that needs it.", okText: "Yes, it is correct" }
      : r.field === "advance" ? { title: "Payment not found?", body: "Nothing changes on the order. The party can fill in the payment again on the same link. Please tell them.", okText: "Not found" }
      : r.field === "affidavit" ? { title: "Send the affidavit back?", body: "Nothing changes on the order. The party can add a new file on the same link. Please tell them what is wrong.", okText: "Not correct" } : null;
    if (q && !(await ask(q))) return;
    setBusy(true); const { error } = await supabase.rpc("tpo_ask_decide", { p_answer: r.id, p_take: take }); setBusy(false);
    if (error) toast(error.message, "err"); else toast(r.field === "confirm" ? "Marked as done" : take ? "Order updated" : "Nothing changed on the order");
    load(); tpoOrders.reload();
  };
  const buttons = (r) => r.field === "confirm" ? [["Done, order checked", true]] : r.field === "advance" && r.answer.paid === "yes" ? [["Money received", true], ["Not found", false]] : r.field === "affidavit" ? [["Accept", true], ["Not correct", false]] : [["Use the party's answer", true], ["Keep ours", false]];
  return (<>
    <div className={`skip-strip ask-strip${gaps.length ? "" : " ok"}`} role="note">
      {gaps.length ? <><b>Missing from party / पार्टी से बाकी:</b>{gaps.map((g) => <span key={g.k} className="skip-chip">{g.en}{g.hi !== g.en ? ` · ${g.hi}` : ""}</span>)}</> : <span>✅ Nothing missing from the party</span>}
      <button type="button" className={gaps.length ? "btn-primary sm" : "btn-ghost sm"} style={{ marginLeft: "auto" }} onClick={() => setOpen(true)}>📨 Ask the party</button>
      {last && <div className="small-muted" style={{ flexBasis: "100%" }}>{last.sent?.length ? `Asked ${fmtDateTime(last.sent[last.sent.length - 1].at)} ${VIA[last.sent[last.sent.length - 1].via] || ""} by ${last.sent[last.sent.length - 1].by}` : `Link made ${fmtDateTime(last.created_at)} by ${last.created_by_name}, not sent yet`}
        {" · "}{last.answered_at ? `answered ${fmtDateTime(last.answered_at)}` : last.opened_at ? "opened by the party, no answer yet" : "not opened yet"}{last.status === "open" ? ` · link works till ${fmtDate(last.expires_at)}` : ""}</div>}
    </div>
    {todo.length > 0 && <div className="ask-box"><b>Please check these answers from the party</b>
      {todo.map((r) => <div key={r.id} className="ask-row"><div><span className="ask-k">{ASK_LABEL[r.field]}</span> <b>{answerText(r)}</b>{r.answer.file && <> <button type="button" className="link-btn" onClick={() => see(r.answer.file)}>📎 Open the file</button></>}
        {r.state === "differs" && <div className="small-muted">We have: <b>{r.old_value}</b></div>}</div>
        <div className="ask-btns">{buttons(r).map(([l, t]) => <button key={l} type="button" className={t ? "btn-primary sm" : "btn-ghost sm"} disabled={busy} onClick={() => decide(r, t)}>{l}</button>)}</div></div>)}</div>}
    {rest.length > 0 && <details className="ask-done"><summary>From the party ({rest.length})</summary>{rest.map((r) => <div key={r.id} className="small-muted"><b>{ASK_LABEL[r.field]}:</b> {answerText(r)}{r.answer.file && <> <button type="button" className="link-btn" onClick={() => see(r.answer.file)}>📎 file</button></>} · {fmtDateTime(r.created_at)}
      {r.state === "accepted" ? ` · accepted by ${r.decided_by_name}` : r.state === "kept" ? ` · not used (${r.decided_by_name})` : r.state === "filled" ? " · filled in by itself" : ""}</div>)}</details>}
    {open && <AskDialog row={row} onClose={() => { setOpen(false); load(); }} />}
    {dialog}
  </>);
}

function AskDialog({ row, onClose }) {
  const { tpoOrders, tpoParties } = useData(); const party = tpoParties.rows.find((p) => p.id === row.party_id);
  const [others] = useState(() => sameParty(tpoOrders.rows.filter((o) => !o.deleted_at && isOpen(o)), row).filter((o) => partyGaps(o).length).slice(0, 30));
  const [pick, setPick] = useState(() => ({ [row.id]: suggestAsk(row) })), [common, setCommon] = useState(() => suggestCommon([row]));
  const [link, setLink] = useState(null), [msg, setMsg] = useState(null), [busy, setBusy] = useState(false);
  const [email, setEmail] = useState(row.email_address || party?.email || ""), [phone, setPhone] = useState(mobile10(row.contact_no) || mobile10(party?.phone) || ""), [wa, setWa] = useState(false);
  const orders = [row, ...others].filter((o) => pick[o.id]);
  const flip = (id, k) => setPick((p) => ({ ...p, [id]: p[id].includes(k) ? p[id].filter((x) => x !== k) : [...p[id], k] }));
  const put = (list) => { setPick((p) => { const n = { [row.id]: p[row.id] }; list.forEach((o) => { n[o.id] = p[o.id] || suggestAsk(o); }); return n; }); setCommon(suggestCommon([row, ...list])); };
  const tick = (o) => put(others.filter((x) => (x.id === o.id ? !pick[x.id] : pick[x.id])));
  const make = async () => {
    setBusy(true);
    const r = await supabase.rpc("tpo_ask_create", { p_party: row.party_id, p_name: row.company_name, p_spec: { orders: orders.map((o) => ({ id: o.id, ask: pick[o.id] })), common }, p_days: 14 });
    setBusy(false); if (r.error) { toast(r.error.message, "err"); return; }
    setLink(r.data); setMsg(askMessage(orders, orderFormUrl(r.data.token)));
  };
  // WhatsApp allows a typed message only within 24 hours of the party's last one
  const d10 = mobile10(phone);
  useEffect(() => { let off = false; setWa(false); if (!link || d10.length !== 10) return undefined;
    supabase.from("tpo_wa_messages").select("direction, created_at").eq("phone", d10).eq("direction", "in").order("created_at", { ascending: false }).limit(1).then(({ data }) => { if (!off) setWa(canReply(data || [])); }); return () => { off = true; }; }, [link, d10]);
  const note = async (via, to) => { const r = await supabase.rpc("tpo_ask_sent", { p_link: link.id, p_via: via, p_to: to }); if (r.error) toast("Sent, but it could not be noted on the order: " + r.error.message, "err"); };
  const keep = async (ch) => { if (!row.party_id) return; const n = Object.fromEntries(Object.entries(ch).filter(([k, v]) => v && !String(party?.[k] || "").trim())); if (Object.keys(n).length) { const r = await supabase.rpc("tpo_party_update", { p_party: row.party_id, p_changes: n, p_order: row.id }); if (!r.error) tpoParties.reload(); } };
  const byMail = async () => {
    const t = parseEmails(email); if (!t.list.length || t.bad.length) { toast("Enter the party's email address", "err"); return; }
    setBusy(true); const { error } = await supabase.functions.invoke("tpo-ask-mail", { body: { link_id: link.id, to: t.list, subject: msg.subject, body: msg.body } }); setBusy(false);
    if (error) { toast(await errText(error), "err"); return; }
    keep({ email: t.list[0] }); toast(`Email sent to ${t.list.join(", ")}`); onClose();
  };
  const byWa = async () => {
    if (d10.length !== 10) { toast("Enter a 10 digit mobile number", "err"); return; }
    if (!wa) { window.open(ownWhatsApp(d10, msg.body), "_blank", "noopener"); await note("own", d10); keep({ phone: d10 }); toast("Press Send in your WhatsApp"); onClose(); return; }
    setBusy(true); const { error } = await supabase.functions.invoke("tpo-wa-send", { body: { action: "reply", to: d10, text: msg.body } }); setBusy(false);
    if (error) { toast(await errText(error), "err"); return; }
    await note("whatsapp", d10); keep({ phone: d10 }); toast("WhatsApp message sent"); onClose();
  };
  const copy = async () => { try { await navigator.clipboard.writeText(msg.body); toast("Message copied"); note("copied", ""); } catch { toast("Could not copy. Select the text and copy it.", "err"); } };
  const Chips = ({ list, on, flip: f, have }) => <div className="ask-chips">{list.map(([k, l]) => <label key={k} className={on.includes(k) ? "on" : ""}><input type="checkbox" checked={on.includes(k)} onChange={() => f(k)} /> {l}{have(k) ? <small> (have: {String(have(k)).slice(0, 24)})</small> : null}</label>)}</div>;
  const nOthers = others.filter((o) => pick[o.id]).length;
  if (!link) return (
    <Modal wide title={`Ask the party · ${row.company_name}`} onClose={onClose} actions={<><button className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" onClick={make} disabled={busy}>{busy ? "Please wait…" : "Next: how to send →"}</button></>}>
      <p className="small-muted" style={{ marginTop: 0 }}>The party gets a private link and fills in what you tick. The empty boxes of the order then fill by themselves. The party also confirms product, pack size and quantity. Rates are never shown.</p>
      <div className="ask-ord"><b>{row.brand_name}{row.pack_size ? ` · ${row.pack_size}` : ""}</b> <span className="small-muted">{row.order_qty} pcs</span><Chips list={ORDER_ASKS} on={pick[row.id]} flip={(k) => flip(row.id, k)} have={(k) => haveNow(row, k)} /></div>
      {others.length > 0 && <><div className="ask-more"><b>Other open orders of this party with missing details ({others.length})</b><button type="button" className="btn-ghost sm" onClick={() => put(nOthers === others.length ? [] : others)}>{nOthers === others.length ? "Remove all" : "Add all to this link"}</button></div>
        {others.map((o) => <div key={o.id} className="ask-ord"><label><input type="checkbox" checked={!!pick[o.id]} onChange={() => tick(o)} /> <b>{o.brand_name}{o.pack_size ? ` · ${o.pack_size}` : ""}</b> <span className="small-muted">{o.order_qty} pcs · missing: {partyGaps(o).map((g) => g.en).join(", ")}</span></label>
          {pick[o.id] && <Chips list={ORDER_ASKS} on={pick[o.id]} flip={(k) => flip(o.id, k)} have={(k) => haveNow(o, k)} />}</div>)}</>}
      <div className="ask-ord"><b>Once for the whole link</b><Chips list={COMMON_ASKS} on={common} flip={(k) => setCommon((c) => (c.includes(k) ? c.filter((x) => x !== k) : [...c, k]))} have={(k) => (orders.length === 1 ? haveNow(row, k) : "")} />
        <div className="small-muted">The affidavit is asked only when the brand is not registered.</div></div>
    </Modal>);
  return (
    <Modal wide title={`Send the link · ${row.company_name}`} onClose={onClose} actions={<><button className="btn-ghost" onClick={copy}>Copy message</button><button className="btn-ghost" onClick={onClose}>Close</button></>}>
      <div className="form-grid">
        <Field label="Email" hint="From thirdparty@velite.in. velite@ and thirdparty@ are copied."><input className="form-inp" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="party@example.com" /><button className="btn-primary" style={{ marginTop: 6 }} onClick={byMail} disabled={busy}>{busy ? "Sending…" : "✉ Send email"}</button></Field>
        <Field label="WhatsApp number" hint={wa ? "Goes from the Velite blue-tick number." : "Opens your own WhatsApp with the message typed. Velite's number can send it only within 24 hours of the party's last message."}><input className="form-inp" inputMode="numeric" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="98765 43210" /><button className="btn-primary" style={{ marginTop: 6, background: "#16a34a", borderColor: "#16a34a" }} onClick={byWa} disabled={busy}>{wa ? "💬 Send on WhatsApp" : "💬 Open my WhatsApp"}</button></Field>
      </div>
      <Field label="Message (you can change the words, but keep the link)"><textarea className="form-inp" rows={15} value={msg.body} onChange={(e) => setMsg((m) => ({ ...m, body: e.target.value }))} /></Field>
      <div className="small-muted">The link is private and works for 14 days.</div>
    </Modal>);
}
