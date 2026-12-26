import { useEffect, useState } from "react";
import { SUPABASE_URL, SUPABASE_KEY } from "../supabase";
import logo from "../assets/velite-logo.png";
import affidavit from "../assets/brand-affidavit.pdf?url";
import { checkAnswers, wantsAffidavit } from "../../supabase/functions/order-form/check.js";

// The page a third-party party opens from the "Ask the party" link: check the order, fill what is missing. No login. Talks only to the order-form function.
const api = (path, opt = {}) => fetch(`${SUPABASE_URL}/functions/v1/order-form${path}`, { ...opt, headers: { apikey: SUPABASE_KEY, ...(opt.headers || {}) } });
const nice = (iso) => (iso ? String(iso).slice(0, 10).split("-").reverse().join("-") : "");

const Pick = ({ value, options, onChange }) => <div className="of-pick" role="group">{options.map(([v, l]) => <button type="button" key={v} aria-pressed={value === v} className={value === v ? "on" : ""} onClick={() => onChange(v)}>{l}</button>)}</div>;
const Row = ({ label, err, note, children }) => <div className="pf-row"><span>{label}</span>{children}{note && <div className="pf-muted">{note}</div>}{err && <em role="alert">{err}</em>}</div>;

function Upload({ code, value, onDone, label }) {
  const [busy, setBusy] = useState(false), [msg, setMsg] = useState(""), [name, setName] = useState("");
  const pick = async (e) => {
    const f = e.target.files?.[0]; e.target.value = ""; if (!f) return;
    if (f.size > 8 * 1024 * 1024) { setMsg("The file is bigger than 8 MB."); return; }
    setBusy(true); setMsg("");
    try { const fd = new FormData(); fd.append("file", f); const r = await api(`?code=${encodeURIComponent(code)}`, { method: "POST", body: fd }); const j = await r.json().catch(() => ({}));
      if (r.ok && j.path) { setName(f.name); onDone(j.path); } else setMsg(j.error || "The file could not be sent. Please try again."); }
    catch { setMsg("The file could not be sent. Please check your internet and try again."); }
    setBusy(false);
  };
  return <div>
    <label className={`of-file${value ? " ok" : ""}`}>{busy ? "Sending the file…" : value ? `✓ ${name || "File added"} · tap to change` : `📎 ${label}`}<input type="file" accept="image/jpeg,image/png,image/webp,application/pdf" onChange={pick} disabled={busy} aria-label={label} /></label>
    {msg && <em role="alert" className="of-err">{msg}</em>}</div>;
}

export default function OrderFormParty({ code }) {
  const [st, setSt] = useState({ state: "loading" }), [v, setV] = useState({ orders: {} }), [errs, setErrs] = useState({}), [busy, setBusy] = useState(false), [msg, setMsg] = useState("");
  const load = async () => {
    try { const r = await api(`?code=${encodeURIComponent(code)}`); const j = await r.json().catch(() => ({}));
      if (!r.ok) { setSt({ state: "error", error: j.error || "This link is not valid." }); return; }
      setSt(j); setErrs({}); setMsg("");
      setV({ ...(j.values || {}), orders: Object.fromEntries((j.orders || []).map((o) => { const w = /^(without|no) mrp$/i.test(o.values?.mrp || ""); return [o.id, { ...(o.values || {}), mrp: w ? "" : o.values?.mrp || "", no_mrp: w }]; })) }); }
    catch { setSt({ state: "error", error: "We could not reach Velite. Please check your internet and try again." }); }
  };
  useEffect(() => { load(); }, [code]); // eslint-disable-line react-hooks/exhaustive-deps
  const put = (k, x) => { setMsg(""); setV((c) => ({ ...c, [k]: x })); setErrs((c) => ({ ...c, [k]: undefined, none: undefined })); };
  const putO = (id, ch) => { setMsg(""); setV((c) => ({ ...c, orders: { ...c.orders, [id]: { ...c.orders[id], ...ch } } })); setErrs((c) => { const n = { ...c, none: undefined }; Object.keys(ch).forEach((k) => { delete n[`${id}.${k}`]; }); return n; }); };
  const showErrors = (e, m) => { setErrs(e); setMsg(e.none || m); setTimeout(() => (document.querySelector(".pf-row em") || document.querySelector(".pf-alert"))?.scrollIntoView({ block: "center" }), 50); };
  const submit = async (e) => {
    e.preventDefault(); const trap = e.target.website?.value || "";
    const { errors } = checkAnswers(st, v); if (Object.keys(errors).length) { showErrors(errors, "Please check the marked answers."); return; }
    setBusy(true); setMsg("");
    try { const r = await api("", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code, answers: v, website: trap }) }); const j = await r.json().catch(() => ({}));
      if (r.ok) { setSt((s) => ({ ...s, state: "sent", left: j.left })); window.scrollTo(0, 0); }
      else if (r.status === 422) showErrors(j.errors || {}, j.error);
      else if (r.status === 410 || r.status === 404) setSt({ state: "error", error: j.error });
      else setMsg(j.error || "Something went wrong. Please try again."); }
    catch { setMsg("We could not reach Velite. Please check your internet and try again."); }
    setBusy(false);
  };
  const orders = (st.orders || []).filter((o) => o.ask.length), has = (k) => (st.common || []).includes(k), paper = st.state === "open" && wantsAffidavit(st, v);
  return (
    <div className="pf"><div className="pf-card">
      <img className="pf-logo" src={logo} alt="Velite" />
      {st.state === "loading" && <p className="pf-muted">Loading…</p>}
      {st.state === "error" && <><h1>Link problem</h1><p>{st.error}</p></>}
      {st.state === "done" && <><h1>All received</h1><p>Thank you. We have everything we asked for from {st.party_name}. If something needs changing, please contact Velite.</p></>}
      {st.state === "sent" && <><h1>Thank you</h1><p>We have received your answers.</p>{st.left > 0
        ? <><p>Some details are still open. You can open this same link again until {nice(st.expires_at)} to send them, for example the signed affidavit or the payment details.</p><button type="button" className="pf-btn" onClick={load}>Fill the rest now</button></> : <p>You do not need to do anything more.</p>}</>}
      {st.state === "open" && (
        <form onSubmit={submit} noValidate>
          <h1>Your order with Velite</h1>
          <p className="pf-lead"><b>{st.party_name}</b>. {st.answered ? "Thank you for your earlier answers. Only these are still open." : "Please check your order and fill in the details below."} If something is not ready, leave it empty and open this link again later.</p>
          {msg && <div className="pf-alert" role="alert">{msg}</div>}
          {orders.map((o) => { const g = v.orders[o.id] || {}, asks = (k) => o.ask.includes(k), er = (k) => errs[`${o.id}.${k}`]; return (
            <section key={o.id} className="of-order">
              <h2>{[o.product, o.pack].filter(Boolean).join(" · ")}</h2>
              <p className="of-qty">Quantity: <b>{o.qty || "not given"}{o.qty ? " pcs" : ""}</b>{o.date ? ` · Order date ${nice(o.date)}` : ""}</p>
              {asks("confirm") && <Row label="Is this product, pack size and quantity correct?" err={er("confirm")}><Pick value={g.confirm} options={[["yes", "Correct"], ["no", "Not correct"]]} onChange={(x) => putO(o.id, { confirm: x, wrong: "" })} /></Row>}
              {g.confirm === "no" && <Row label="What is not correct?" err={er("wrong")}><textarea rows={2} maxLength={500} aria-label="What is not correct?" value={g.wrong || ""} onChange={(e) => putO(o.id, { wrong: e.target.value })} /></Row>}
              {asks("mrp") && <Row label="MRP to be printed (₹)" err={er("mrp")}>{!g.no_mrp && <input inputMode="decimal" aria-label="MRP to be printed" placeholder="e.g. 499" value={g.mrp || ""} onChange={(e) => putO(o.id, { mrp: e.target.value })} />}
                <label className="of-tick"><input type="checkbox" checked={!!g.no_mrp} onChange={(e) => putO(o.id, { no_mrp: e.target.checked, mrp: "" })} /> Without MRP</label></Row>}
              {asks("trademark") && <Row label="Is the brand name (trademark) registered?" err={er("trademark")}><Pick value={g.trademark} options={[["registered", "Registered"], ["applied", "Applied"], ["none", "Not applied"]]} onChange={(x) => putO(o.id, { trademark: x })} /></Row>}
              {asks("trademark") && ["registered", "applied"].includes(g.trademark) && <Row label="Trademark application number" err={er("tm_no")}><input aria-label="Trademark application number" maxLength={40} value={g.tm_no || ""} onChange={(e) => putO(o.id, { tm_no: e.target.value })} /></Row>}
              {asks("advance") && <Row label="Have you paid the advance for this order?"><Pick value={g.paid} options={[["yes", "Paid"], ["no", "Not yet"]]} onChange={(x) => putO(o.id, { paid: x })} /></Row>}
              {asks("advance") && g.paid === "yes" && <div className="of-sub">
                <Row label="Amount paid (₹)" err={er("amount")}><input inputMode="decimal" aria-label="Amount paid" value={g.amount || ""} onChange={(e) => putO(o.id, { amount: e.target.value })} /></Row>
                <Row label="Payment date" err={er("date")}><input type="date" aria-label="Payment date" value={g.date || ""} onChange={(e) => putO(o.id, { date: e.target.value })} /></Row>
                <Row label="UTR / reference number"><input aria-label="UTR number" maxLength={60} value={g.utr || ""} onChange={(e) => putO(o.id, { utr: e.target.value })} /></Row>
                <Row label="Payment slip (photo or PDF)"><Upload code={code} value={g.file} label="Add the payment slip" onDone={(p) => putO(o.id, { file: p })} /></Row></div>}
              {asks("po") && <Row label="Your PO number (if any)"><input aria-label="PO number" maxLength={60} value={g.po || ""} onChange={(e) => putO(o.id, { po: e.target.value })} /></Row>}
            </section>); })}
          {paper && <section className="of-order"><h2>Brand name affidavit</h2>
            <p>Needed because the brand name is not registered yet. One signed affidavit covers all the products on this page.</p>
            <p><a className="of-dl" href={affidavit} target="_blank" rel="noopener noreferrer">⬇ Download the format</a></p>
            <p className="pf-muted">Print it on stamp paper, sign and stamp it, and get it attested as written on it. Then add a photo or PDF here. You can do this later with the same link.</p>
            <Upload code={code} value={v.affidavit} label="Add the signed affidavit" onDone={(p) => put("affidavit", p)} /></section>}
          {(has("delivery") || has("gst") || has("care")) && <section className="of-order"><h2>For all the products above</h2>
            {has("delivery") && <Row label="Delivery address with PIN code"><textarea rows={3} maxLength={600} aria-label="Delivery address" value={v.delivery || ""} onChange={(e) => put("delivery", e.target.value)} /></Row>}
            {has("gst") && <Row label="GST number" err={errs.gst}><input aria-label="GST number" maxLength={20} autoCapitalize="characters" value={v.gst || ""} onChange={(e) => put("gst", e.target.value)} /></Row>}
            {has("care") && <Row label="Customer care details for the label" note="Phone number and email printed on the pack."><textarea rows={2} maxLength={300} aria-label="Customer care details" value={v.care || ""} onChange={(e) => put("care", e.target.value)} /></Row>}</section>}
          <input name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" style={{ position: "absolute", left: "-9999px" }} />
          <button className="pf-btn" disabled={busy}>{busy ? "Sending…" : "Send to Velite"}</button>
        </form>)}
    </div></div>
  );
}
