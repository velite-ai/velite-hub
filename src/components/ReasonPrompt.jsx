import { useState } from "react";
import { Modal } from "./ui";

// Asks for a written reason. ask({ title, body, okText }) resolves to the text, or "" when cancelled.
export function useReason() {
  const [state, setState] = useState(null); const [text, setText] = useState("");
  const ask = (opts) => new Promise((resolve) => { setText(""); setState({ ...opts, resolve }); });
  const close = (v) => { state?.resolve(v); setState(null); };
  const dialog = state ? (
    <Modal title={state.title} onClose={() => close("")}
      actions={<><button className="btn-ghost" onClick={() => close("")}>Cancel</button><button className="btn-primary" disabled={text.trim().length < 3} onClick={() => close(text.trim())}>{state.okText || "Continue"}</button></>}>
      {state.body}
      <textarea className="form-inp" rows={3} autoFocus placeholder="Reason (it is written into the order's history)" value={text} onChange={(e) => setText(e.target.value)} style={{ marginTop: 8 }} />
    </Modal>) : null;
  return [ask, dialog];
}
