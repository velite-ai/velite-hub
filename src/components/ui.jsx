import { useEffect, useRef, useState } from "react";

export function Modal({ title, onClose, children, actions, wide, xl, cls }) {
  // Once something has been typed or chosen inside, a click outside the box (or Esc) must not throw it away: the backdrop click is ignored and Esc asks first.
  // The Cancel / Close buttons still close at once, because the person pressed them on purpose.
  const dirty = useRef(false); const latest = useRef(onClose); latest.current = onClose;
  useEffect(() => {
    const k = (e) => { if (e.key !== "Escape") return; if (dirty.current && !window.confirm("You have typed something that is not saved. Close anyway and lose it?")) return; latest.current(); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, []);
  return (
    <div className="modal-overlay" onMouseDown={() => { if (!dirty.current) latest.current(); }}>
      <div className={`modal ${wide ? "modal-wide" : ""}${xl ? " modal-xl" : ""}${cls ? " " + cls : ""}`} onMouseDown={(e) => e.stopPropagation()} onChange={() => { dirty.current = true; }}>
        {title && <h3>{title}</h3>}
        {children}
        {actions && <div className="modal-actions">{actions}</div>}
      </div>
    </div>
  );
}

// "Are you sure?" dialog. Usage: const [ask, dialog] = useConfirm(); ask({title, body, okText, danger}).then(ok => ...)
export function useConfirm() {
  const [state, setState] = useState(null);
  const ask = (opts) => new Promise((resolve) => setState({ ...opts, resolve }));
  const close = (v) => { state?.resolve(v); setState(null); };
  const dialog = state ? (
    <Modal title={state.title || "Are you sure?"} onClose={() => close(false)}
      actions={<>
        <button className="btn-ghost" onClick={() => close(false)}>Cancel</button>
        <button className={state.danger ? "btn-danger" : "btn-primary"} onClick={() => close(true)} autoFocus>
          {state.okText || "Yes"}
        </button>
      </>}>
      {state.body && <p className="modal-text">{state.body}</p>}
    </Modal>
  ) : null;
  return [ask, dialog];
}

export function Field({ label, children, hint, wide }) {
  return (
    <div className="form-row" style={wide ? { gridColumn: "1 / -1" } : undefined}>
      <label className="form-label">{label}</label>
      {children}
      {hint && <div className="form-hint">{hint}</div>}
    </div>
  );
}

export function Empty({ children }) {
  return <div className="empty">{children}</div>;
}

export function Tag({ color, children, title }) {
  return <span className="tag" style={{ background: color }} title={title}>{children}</span>;
}

export function SearchBox({ value, onChange, placeholder = "Search…" }) {
  return (
    <input className="inp search-inp" type="search" placeholder={placeholder}
      value={value} onChange={(e) => onChange(e.target.value)} />
  );
}

export function Collapse({ label, badge, children, defaultOpen = false, tone = "green" }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className={`collapse collapse-${tone}`}>
      <div className="collapse-head" onClick={() => setOpen((o) => !o)}>
        <span className="collapse-arrow">{open ? "▼" : "▶"}</span>
        <span className="collapse-label">{label}</span>
        {badge !== undefined && <span className="collapse-badge">{badge}</span>}
      </div>
      {open && <div className="collapse-body">{children}</div>}
    </div>
  );
}
