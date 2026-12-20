import { useEffect, useRef, useState } from "react";
import { supabase } from "../supabase";
import logo from "../assets/velite-logo.png";

// Second step after the password: a 6-digit code emailed to the owner's address. Shown once per sign-in (a new session), not on every page load.
export default function LoginCode({ email, onDone, onSignOut }) {
  const [code, setCode] = useState("");
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [sentOnce, setSentOnce] = useState(false);
  const started = useRef(false);

  const call = async (body) => {
    const { data, error } = await supabase.functions.invoke("hub-login-code", { body });
    if (error) {
      let text = "Something went wrong. Please try again.";
      try { const j = await error.context.json(); if (j?.error) text = j.error; } catch { /* keep the plain message */ }
      return { error: text };
    }
    return { data };
  };
  const send = async () => {
    setBusy(true); setMsg(null);
    const r = await call({ action: "send" });
    setBusy(false);
    if (r.error) return setMsg({ kind: "err", text: r.error });
    setSentOnce(true); setMsg({ kind: "ok", text: "A code has been emailed for this sign-in. It works once and lasts 10 minutes." });
  };
  useEffect(() => { if (started.current) return; started.current = true; send(); }, []); // eslint-disable-line

  const verify = async (e) => {
    e.preventDefault(); setBusy(true); setMsg(null);
    const r = await call({ action: "verify", code });
    setBusy(false);
    if (r.error) return setMsg({ kind: "err", text: r.error });
    if (r.data?.verified) onDone();
  };

  return (
    <div className="pin-screen login-bg">
      <div className="pin-card login-card">
        <img className="login-logo" src={logo} alt="Velite" />
        <div className="pin-sub">ONE MORE STEP</div>
        <p className="login-help" style={{ marginTop: 0 }}>Signed in as <b>{email}</b>. A 6-digit code has been sent by email to the Hub owner. Type it here to open the Hub.</p>
        <form onSubmit={verify}>
          <input className="login-inp" inputMode="numeric" autoComplete="one-time-code" maxLength={7} placeholder="6-digit code" value={code}
            onChange={(e) => setCode(e.target.value.replace(/[^\d ]/g, ""))} autoFocus required />
          <button className="login-btn" disabled={busy || code.replace(/\s/g, "").length !== 6}>{busy ? "Please wait…" : "Open the Hub"}</button>
        </form>
        {msg && <div className={msg.kind === "err" ? "pin-error" : "login-ok"}>{msg.text}</div>}
        <div className="login-help">
          <button className="link-btn" disabled={busy} onClick={send}>{sentOnce ? "Send a new code" : "Send the code"}</button>
          {" · "}
          <button className="link-btn" onClick={onSignOut}>Sign out</button>
        </div>
      </div>
    </div>
  );
}
