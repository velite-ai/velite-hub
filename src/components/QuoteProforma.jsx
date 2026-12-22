import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "../supabase";
import { toast } from "../lib/data";
import { Modal, Field, useConfirm } from "./ui";
import { dmy } from "../lib/quoteRules";
import { buildProformaPdf } from "../lib/proformaPdf";
import { gstWarnings, hsnOk, hsnRate, lineGst } from "../lib/gstRates";
import { defaultGst, isInterstate, piTotals, inr, PI_TERMS } from "../lib/proformaRules";

const EMAIL_RE = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;
const num = (v) => (v === "" || v == null ? "" : v);

// Proforma invoice for an approved repeat quote. Rate unchanged -> allowed at once; rate revised -> only after the party accepted.
export function ProformaBox({ d, r, lines, prices, company, revised }) {
  const [list, setList] = useState([]); const [edit, setEdit] = useState(false); const [mail, setMail] = useState(null); const [busy, setBusy] = useState(false);
  const load = useCallback(async () => { const { data } = await supabase.from("zq_proformas").select("*").eq("request_id", r.id).neq("status", "cancelled").order("created_at", { ascending: false }); setList(data || []); }, [r.id]);
  useEffect(() => { load(); }, [load]);
  if (r.kind !== "repeat" || !["approved", "sent", "accepted"].includes(r.status)) return null;
  const pi = list[0];
  const blocked = revised && r.status !== "accepted";
  const pdf = async (p) => { setBusy(true); try { const doc = await buildProformaPdf(p.doc); doc.save(`${p.pi_no.replace(/\//g, "-")}.pdf`); } catch (e) { toast("Could not make the PDF: " + (e?.message || e), "err"); } setBusy(false); };
  const cancel = async (p) => { const why = window.prompt("Why is this proforma invoice cancelled? (a new one can then be made)"); if (!why || !why.trim()) return; const { error } = await supabase.rpc("zq_cancel_proforma", { p_id: p.id, p_reason: why.trim() }); if (error) toast(error.message, "err"); else { toast("Proforma cancelled"); load(); d.reloadAll(); } };
  return <div style={{ border: "1px solid #cbd5e1", borderRadius: 8, padding: 10, margin: "10px 0", background: "#f8fafc" }}>
    <b>Proforma invoice</b>
    {pi ? <div style={{ marginTop: 6 }}>
      <div style={{ fontSize: 13 }}>{pi.pi_no} · {dmy(pi.pi_date)} · ₹{inr(pi.total)} · made by {pi.created_by_name || "—"}{pi.status === "sent" ? ` · ✔ emailed ${dmy(pi.sent_at)} by ${pi.sent_by_name || "—"}` : " · not emailed yet"}</div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 6 }}>
        <button className="btn-ghost" disabled={busy} onClick={() => pdf(pi)}>Download PDF</button>
        <button className="btn-primary" onClick={() => setMail(pi)}>✉ {pi.status === "sent" ? "Email it again…" : "Email the proforma invoice…"}</button>
        {d.isApprover && <button className="btn-ghost" onClick={() => cancel(pi)}>Cancel this proforma</button>}
      </div></div>
    : blocked ? <div className="small-muted" style={{ marginTop: 6 }}>The rate was revised at approval, so the approved quote goes to the party first. Press <b>Party accepted</b> once they agree, and the proforma invoice can then be made.</div>
    : <div style={{ marginTop: 6 }}>
        <div className="small-muted" style={{ marginBottom: 6 }}>The rate is unchanged from the earlier quote, so the proforma invoice can be made now and emailed to the party from here.</div>
        <button className="btn-primary" onClick={() => setEdit(true)}>Create proforma invoice…</button></div>}
    {edit && <PiEditor d={d} r={r} lines={lines} prices={prices} company={company} onClose={() => setEdit(false)} onDone={() => { setEdit(false); load(); d.reloadAll(); }} />}
    {mail && <PiMail r={r} company={company} pi={mail} onClose={() => setMail(null)} onDone={() => { setMail(null); load(); d.reloadAll(); }} />}
  </div>;
}

function PiEditor({ d, r, lines, prices, company, onClose, onDone }) {
  const c = company || {};
  const [party, setParty] = useState({ name: r.company_line || r.customer_name || "", address: [r.city, r.state, r.country].filter(Boolean).join(", "), state: r.state || "", gstin: "", pan: "", dl_no: "", phone: r.phone || "" });
  const [meta, setMeta] = useState({ transport: "", delivery: "", remarks: "" });
  const [rows, setRows] = useState(() => lines.map((l) => ({ name: l.product_name + (l.pack_size ? ` (${l.pack_size})` : ""), hsn: "", batch: "", mfg: "", exp: "", qty: Number(l.qty) || 0, free: "", rate: Number(prices[l.id]?.price) || 0, gst: "" })));
  // HSN and GST: as confirmed by Accounts for the product (else the Zoho suggestion, with a warning). Nothing typed is overwritten.
  const [rates, setRates] = useState(null);
  useEffect(() => { let live = true; supabase.rpc("zq_gst_list").then(({ data }) => { if (!live) return; const g = Array.isArray(data) ? data : []; setRates(g); setRows((x) => x.map((y, i) => { if (y.hsn !== "" || y.gst !== "") return y; const w = lineGst(g, lines[i]); return { ...y, hsn: w.hsn, gst: w.gst }; })); }); return () => { live = false; }; }, []); // eslint-disable-line
  const warn = rates ? gstWarnings(rates, lines, rows) : [];
  const [extras, setExtras] = useState([]); const [manualInter, setManualInter] = useState(null); const [busy, setBusy] = useState(false);
  useEffect(() => { let live = true; if (!r.party_id) return; supabase.from("tpo_parties").select("name, gst_no, billing_address, phone, state").eq("id", r.party_id).maybeSingle().then(({ data }) => { if (!live || !data) return; setParty((p) => ({ ...p, name: data.name || p.name, gstin: data.gst_no || p.gstin, address: data.billing_address || p.address, state: data.state || p.state, phone: data.phone || p.phone })); }); return () => { live = false; }; }, [r.party_id]);
  const inter = manualInter ?? isInterstate(party.gstin, party.state, c.state_code || "03");
  const t = useMemo(() => piTotals(rows, extras, inter), [rows, extras, inter]);
  const setRow = (i, k, v) => setRows((x) => x.map((y, j) => (j === i ? { ...y, [k]: v, ...(k === "hsn" && hsnOk(v) ? { gst: hsnRate(rates, v) ?? defaultGst(v) } : {}) } : y)));
  const setEx = (i, k, v) => setExtras((x) => x.map((y, j) => (j === i ? { ...y, [k]: v } : y)));
  const bad = rows.some((l) => !(l.qty > 0) || !(l.rate > 0) || !l.hsn || l.gst === "") ? "Every line needs HSN, GST rate, quantity and rate." : !party.name.trim() ? "Enter the party's name." : "";
  const make = async () => {
    if (bad) { toast(bad, "err"); return; } setBusy(true);
    const doc = { title: "PROFORMA INVOICE FOR ADVANCE PAYMENT", company: { name: c.name, address: c.address, gstin: c.gstin, phone: c.phone, email: c.email, dl_no: c.dl_no, bank_text: c.bank_text, upi: c.upi },
      party, meta, quote_no: r.quote_no, pi_date: new Date().toISOString().slice(0, 10), interstate: inter,
      lines: rows.map((l) => ({ ...l, qty: Number(l.qty), rate: Number(l.rate), gst: Number(l.gst), free: l.free || "" })), extras: extras.map((e) => ({ ...e, amount: Number(e.amount), gst: Number(e.gst) })),
      totals: t, grand_total: t.grand, terms: c.pi_terms || PI_TERMS };
    const { data, error } = await supabase.rpc("zq_make_proforma", { p_request: r.id, p_doc: doc });
    setBusy(false); if (error) { toast(error.message, "err"); return; } toast(`Proforma invoice ${data} made`); onDone();
  };
  const cell = { width: "100%", minWidth: 0 };
  return <Modal wide xl title={`New proforma invoice · ${r.quote_no} · ${r.customer_name}`} onClose={onClose} actions={<><button className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy} onClick={make}>{busy ? "Making…" : `Make proforma invoice (₹${inr(t.grand)})`}</button></>}>
    <div className="small-muted" style={{ marginBottom: 8 }}>Check the figures. The number is given when you press the button, and the invoice can then be emailed from the quote. Rates are the approved quote rates.</div>
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(220px,1fr))", gap: 8 }}>
      <Field label="Party name"><input className="inp" value={party.name} onChange={(e) => setParty({ ...party, name: e.target.value })} /></Field>
      <Field label="Address"><input className="inp" value={party.address} onChange={(e) => setParty({ ...party, address: e.target.value })} /></Field>
      <Field label="State"><input className="inp" value={party.state} onChange={(e) => setParty({ ...party, state: e.target.value })} /></Field>
      <Field label="GSTIN"><input className="inp" value={party.gstin} onChange={(e) => setParty({ ...party, gstin: e.target.value.toUpperCase() })} /></Field>
      <Field label="PAN"><input className="inp" value={party.pan} onChange={(e) => setParty({ ...party, pan: e.target.value.toUpperCase() })} /></Field>
      <Field label="D.L. No."><input className="inp" value={party.dl_no} onChange={(e) => setParty({ ...party, dl_no: e.target.value })} /></Field>
      <Field label="Phone"><input className="inp" value={party.phone} onChange={(e) => setParty({ ...party, phone: e.target.value })} /></Field>
      <Field label="Transport"><input className="inp" value={meta.transport} onChange={(e) => setMeta({ ...meta, transport: e.target.value })} /></Field>
      <Field label="Delivery at"><input className="inp" value={meta.delivery} onChange={(e) => setMeta({ ...meta, delivery: e.target.value })} /></Field>
      <Field label="Remark"><input className="inp" value={meta.remarks} onChange={(e) => setMeta({ ...meta, remarks: e.target.value })} /></Field>
    </div>
    {warn.length > 0 && <div style={{ border: "1px solid #fcd34d", background: "#fffbeb", borderRadius: 8, padding: "8px 12px", marginTop: 10, fontSize: 13 }}><b>⚠ Please check HSN and GST</b>{warn.map((w) => <div key={w}>{w}</div>)}<div className="small-muted">Accounts confirms them once under Quotes → HSN &amp; GST rates.</div></div>}
    <div style={{ overflowX: "auto", marginTop: 10 }}><table className="tbl" style={{ minWidth: 820 }}>
      <thead><tr><th>#</th><th>Product</th><th>HSN</th><th>Batch</th><th>Mfg</th><th>Exp</th><th>Qty</th><th>Free</th><th>Rate</th><th>GST %</th><th style={{ textAlign: "right" }}>Amount</th></tr></thead>
      <tbody>{rows.map((l, i) => <tr key={i}><td>{i + 1}</td>
        <td><input className="inp" style={{ ...cell, minWidth: 160 }} value={l.name} onChange={(e) => setRow(i, "name", e.target.value)} /></td>
        <td><input className="inp" style={{ ...cell, width: 112 }} value={l.hsn} onChange={(e) => setRow(i, "hsn", e.target.value)} /></td>
        <td><input className="inp" style={{ ...cell, width: 70 }} value={l.batch} onChange={(e) => setRow(i, "batch", e.target.value)} /></td>
        <td><input className="inp" style={{ ...cell, width: 60 }} placeholder="MM/YY" value={l.mfg} onChange={(e) => setRow(i, "mfg", e.target.value)} /></td>
        <td><input className="inp" style={{ ...cell, width: 60 }} placeholder="MM/YY" value={l.exp} onChange={(e) => setRow(i, "exp", e.target.value)} /></td>
        <td><input className="inp" type="number" style={{ ...cell, width: 80 }} value={num(l.qty)} onChange={(e) => setRow(i, "qty", e.target.value)} /></td>
        <td><input className="inp" type="number" style={{ ...cell, width: 60 }} value={num(l.free)} onChange={(e) => setRow(i, "free", e.target.value)} /></td>
        <td><input className="inp" type="number" step="0.01" style={{ ...cell, width: 80 }} value={num(l.rate)} onChange={(e) => setRow(i, "rate", e.target.value)} /></td>
        <td><input className="inp" type="number" style={{ ...cell, width: 60 }} value={num(l.gst)} onChange={(e) => setRow(i, "gst", e.target.value)} /></td>
        <td style={{ textAlign: "right" }}>{inr((Number(l.qty) || 0) * (Number(l.rate) || 0))}</td></tr>)}
        {extras.map((e, i) => <tr key={"x" + i}><td>＋</td><td><input className="inp" style={{ ...cell, minWidth: 160 }} value={e.label} onChange={(ev) => setEx(i, "label", ev.target.value)} /></td>
          <td><input className="inp" style={{ ...cell, width: 90 }} value={e.hsn} onChange={(ev) => setEx(i, "hsn", ev.target.value)} /></td><td colSpan={5} /><td><input className="inp" type="number" style={{ ...cell, width: 80 }} value={num(e.amount)} onChange={(ev) => setEx(i, "amount", ev.target.value)} /></td>
          <td><input className="inp" type="number" style={{ ...cell, width: 60 }} value={num(e.gst)} onChange={(ev) => setEx(i, "gst", ev.target.value)} /></td>
          <td style={{ textAlign: "right" }}>{inr(e.amount)} <button className="btn-ghost sm" onClick={() => setExtras((x) => x.filter((_, j) => j !== i))}>✕</button></td></tr>)}
      </tbody></table></div>
    <div style={{ display: "flex", gap: 8, margin: "8px 0", flexWrap: "wrap", alignItems: "center" }}>
      <button className="btn-ghost sm" onClick={() => setExtras((x) => [...x, { label: "Packing & Forwarding", hsn: "48191010", amount: "", gst: 18 }])}>＋ Packing & forwarding / other charge</button>
      <label style={{ fontSize: 13 }}>Tax: <select className="inp" style={{ width: "auto" }} value={manualInter == null ? "auto" : manualInter ? "i" : "l"} onChange={(e) => setManualInter(e.target.value === "auto" ? null : e.target.value === "i")}>
        <option value="auto">Automatic ({inter ? "IGST" : "CGST + SGST"})</option><option value="l">CGST + SGST (same state)</option><option value="i">IGST (other state)</option></select></label>
    </div>
    <div style={{ textAlign: "right", fontSize: 13 }}>Taxable ₹{inr(t.taxable)} · {t.tax.map((g) => `${inter ? "IGST" : "GST"} ${g.rate}%: ₹${inr(g.amount)}`).join(" · ")} · round off {inr(t.roundOff)} · <b>Total ₹{inr(t.grand)}</b></div>
    {!c.bank_text && <div className="small-muted" style={{ color: "#b45309" }}>⚠ No bank details are saved for this company; the invoice will print without them.</div>}
  </Modal>;
}

function PiMail({ r, company, pi, onClose, onDone }) {
  const [ask, dialog] = useConfirm(); const cname = company?.name || "Velite";
  const [to, setTo] = useState(r.email || ""); const [cc, setCc] = useState(""); const [busy, setBusy] = useState(false);
  const [subject, setSubject] = useState(`Proforma Invoice ${pi.pi_no} from ${cname}`);
  const [body, setBody] = useState(`Dear ${r.contact_person || "Sir / Madam"},\n\nAgainst our quotation ${r.quote_no}, please find attached our proforma invoice ${pi.pi_no} dated ${dmy(pi.pi_date)} for Rs ${inr(pi.total)}.\n\nKindly arrange the advance payment as per the bank details on the invoice and share the payment details with us, so that we can start the order.\n\nRegards,\n${cname}`);
  const list = (s) => [...new Set(String(s || "").split(/[,;\s]+/).map((x) => x.trim().toLowerCase()).filter(Boolean))];
  const send = async () => {
    const t = list(to), c = list(cc), badAddr = [...t, ...c].filter((x) => !EMAIL_RE.test(x));
    if (!t.length) { toast("Enter the party's email address", "err"); return; } if (badAddr.length) { toast(`These do not look like email addresses: ${badAddr.join(", ")}`, "err"); return; }
    if (!(await ask({ title: pi.status === "sent" ? "Email it AGAIN?" : "Email the proforma invoice now?", body: `To: ${t.join(", ")}\nVelite is copied automatically.\nAn email cannot be taken back once sent.`, okText: "Send" }))) return;
    setBusy(true);
    try {
      const doc = await buildProformaPdf(pi.doc); const content = doc.output("datauristring").split(",")[1];
      const { error } = await supabase.functions.invoke("zq-send-mail", { body: { request_id: r.id, proforma_id: pi.id, to: t, cc: c, subject, body, attachments: [{ name: `${pi.pi_no.replace(/\//g, "-")}.pdf`, content }], force: pi.status === "sent" } });
      if (error) { let msg = error.message; try { const j = await error.context.json(); if (j?.error) msg = j.error; } catch { /* keep */ } toast(msg, "err"); setBusy(false); return; }
      toast("Proforma invoice emailed"); onDone();
    } catch (e) { toast(e.message || "Could not send", "err"); setBusy(false); }
  };
  return <Modal wide title={`Email ${pi.pi_no}`} onClose={onClose} actions={<><button className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy} onClick={send}>{busy ? "Sending…" : "✉ Send"}</button></>}>
    {dialog}
    <div className="small-muted" style={{ marginBottom: 8 }}>Nothing is sent until you press Send. It leaves from thirdparty@velite.in; replies come back there.</div>
    <Field label="To" hint="Add more with commas."><input className="inp" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
    <Field label="Copy" hint="velite@velite.in is always copied."><input className="inp" value={cc} onChange={(e) => setCc(e.target.value)} /></Field>
    <Field label="Subject"><input className="inp" value={subject} onChange={(e) => setSubject(e.target.value)} /></Field>
    <Field label="Message"><textarea className="inp" rows={9} value={body} onChange={(e) => setBody(e.target.value)} /></Field>
    <div style={{ fontSize: 13 }}>📄 {pi.pi_no.replace(/\//g, "-")}.pdf <small className="small-muted">(made automatically)</small></div>
  </Modal>;
}
