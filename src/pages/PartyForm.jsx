import { useEffect, useState } from "react";
import { SUPABASE_URL, SUPABASE_KEY } from "../supabase";
import logo from "../assets/velite-logo.png";

// The page a party opens from the private link. No login. Talks only to the party-form function.
const GROUPS = { identity: "About your firm", statutory: "Registrations", contacts: "Contacts", addresses: "Addresses", dispatch: "Sending goods to you" };
const api = (path, opt) => fetch(`${SUPABASE_URL}/functions/v1/party-form${path}`, { ...opt, headers: { "Content-Type": "application/json", apikey: SUPABASE_KEY } });

export default function PartyForm({ code }) {
  const [st, setSt] = useState({ state: "loading" }); const [v, setV] = useState({}); const [errs, setErrs] = useState({}); const [busy, setBusy] = useState(false); const [msg, setMsg] = useState("");
  useEffect(() => { let off = false; (async () => {
    try { const r = await api(`?code=${encodeURIComponent(code)}`); const j = await r.json().catch(() => ({}));
      if (off) return; if (!r.ok) { setSt({ state: "error", error: j.error || "This link is not valid." }); return; }
      setSt(j); setV(j.prefill || {}); }
    catch { if (!off) setSt({ state: "error", error: "We could not reach Velite. Please check your internet and try again." }); } })(); return () => { off = true; }; }, [code]);
  const set = (k) => (e) => { setV((x) => ({ ...x, [k]: e.target.value })); setErrs((x) => ({ ...x, [k]: undefined })); };
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setMsg("");
    try { const r = await api("", { method: "POST", body: JSON.stringify({ code, answers: v, website: e.target.website?.value || "" }) }); const j = await r.json().catch(() => ({}));
      if (r.ok) setSt({ state: "done", party_name: st.party_name });
      else if (r.status === 422) { setErrs(j.errors || {}); setMsg(j.error || "Please check the highlighted entries."); window.scrollTo(0, 0); }
      else if (r.status === 410 || r.status === 404) setSt({ state: "error", error: j.error });
      else setMsg(j.error || "Something went wrong. Please try again."); }
    catch { setMsg("We could not reach Velite. Please check your internet and try again."); }
    setBusy(false);
  };
  const spec = st.spec || [];
  return (
    <div className="pf"><div className="pf-card">
      <img className="pf-logo" src={logo} alt="Velite" />
      {st.state === "loading" && <p className="pf-muted">Loading…</p>}
      {st.state === "error" && <><h1>Link problem</h1><p>{st.error}</p></>}
      {st.state === "submitted" && <><h1>Already received</h1><p>Thank you. We have already received the details for {st.party_name}. If something needs changing, please contact Velite.</p></>}
      {st.state === "done" && <><h1>Thank you</h1><p>We have received your details for {st.party_name}. Our team will check them. You do not need to do anything more.</p></>}
      {st.state === "open" && (
        <form onSubmit={submit} noValidate>
          <h1>Party details</h1>
          <p className="pf-lead">{st.party_name}. Please check what is filled in, correct it where needed and complete the rest. Fields marked * are needed.</p>
          {msg && <div className="pf-alert">{msg}</div>}
          {Object.entries(GROUPS).map(([g, title]) => { const fs = spec.filter((f) => f.group === g); if (!fs.length) return null; return (
            <section key={g}><h2>{title}</h2>
              {fs.map((f) => (
                <label key={f.key} className="pf-row"><span>{f.label}{f.required ? " *" : ""}</span>
                  {f.type === "select" ? <select value={v[f.key] || ""} onChange={set(f.key)}><option value="">Choose…</option>{f.options.map((o) => <option key={o}>{o}</option>)}</select>
                    : f.type === "area" ? <textarea rows={3} value={v[f.key] || ""} onChange={set(f.key)} maxLength={1000} />
                    : <input type={f.type === "date" ? "date" : "text"} inputMode={/phone|whatsapp|pin_|customer_care_no/.test(f.key) ? "numeric" : undefined} value={v[f.key] || ""} onChange={set(f.key)} maxLength={200} />}
                  {errs[f.key] && <em>{errs[f.key]}</em>}
                </label>))}
            </section>); })}
          <input name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" style={{ position: "absolute", left: "-9999px" }} />
          <button className="pf-btn" disabled={busy}>{busy ? "Sending…" : "Submit details"}</button>
          <p className="pf-muted">This link works once. After you press Submit, the details go to Velite for checking.</p>
        </form>)}
    </div></div>
  );
}
