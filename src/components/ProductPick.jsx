import { useEffect, useMemo, useState } from "react";
import { supabase } from "../supabase";
import { makeIndex, otherNames, productOf, searchProducts } from "../lib/productPick";

let kept = null;   // the list is read once and used by every form for five minutes
export const forgetMaster = () => { kept = null; };
export function useProductMaster(enabled = true) {
  const [ix, setIx] = useState(kept?.ix || null);
  useEffect(() => {
    if (!enabled) return undefined; if (kept && Date.now() - kept.at < 300000) { setIx(kept.ix); return undefined; }
    let live = true;
    supabase.rpc("product_master_list").then(({ data, error }) => { if (error || !data) return; kept = { at: Date.now(), ix: makeIndex(data) }; if (live) setIx(kept.ix); });
    return () => { live = false; };
  }, [enabled]);
  return ix;   // null while loading or when it cannot be read: the box then works as a plain box
}
// Remember that these names are these BOM products: [{ name, pack, code }]. A link confirmed earlier is never replaced; a failure here never stops the save.
export async function linkProducts(items) {
  const list = items.filter((x) => x.name && x.code); if (!list.length) return;
  const { error } = await supabase.rpc("product_master_link", { p_items: list }); if (!error) forgetMaster();
}

const row = { display: "block", width: "100%", textAlign: "left", padding: "7px 9px", border: 0, borderBottom: "1px solid #f1f5f9", color: "#0f172a", font: "inherit", fontSize: 13, cursor: "pointer" };
// Product box: type a part of the name (also an earlier name or the approval number) and choose. A new name can still be typed; it only shows "Not linked to BOM".
// others = names from the older list, offered below. code = the BOM product this line already holds (quotes); onClear removes it.
export function ProductPick({ ix, value, pack, onType, onPick, mine, others = [], onOther, code, onClear, cls = "form-inp", disabled, placeholder = "Type a part of the name and choose…" }) {
  const [open, setOpen] = useState(false), [at, setAt] = useState(-1);
  const found = useMemo(() => (open ? searchProducts(ix, value, mine) : []), [open, ix, value, mine]);
  const more = useMemo(() => (open ? otherNames(ix, others, value) : []), [open, ix, others, value]);
  const opts = [...found.map((x) => ({ ...x, go: () => onPick(x.f) })), ...more.map((n) => ({ n, go: () => (onOther || onType)(n) }))];
  const go = (o) => { o.go(); setOpen(false); setAt(-1); };
  const keys = (e) => {
    if (e.key === "Escape" && open) { e.stopPropagation(); setOpen(false); }
    else if (!open || !opts.length) return;
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); setAt((i) => (i + (e.key === "ArrowDown" ? 1 : -1) + opts.length) % opts.length); }
    else if (e.key === "Enter" && at >= 0 && opts[at]) { e.preventDefault(); go(opts[at]); }
  };
  return (<div>
    <div style={{ position: "relative" }}>
      <input className={cls} autoComplete="off" value={value} disabled={disabled} placeholder={placeholder} onFocus={() => setOpen(true)} onBlur={() => { setOpen(false); setAt(-1); }} onKeyDown={keys} onChange={(e) => { setOpen(true); setAt(-1); onType(e.target.value); }} />
      {open && opts.length > 0 && <div role="listbox" style={{ position: "absolute", zIndex: 30, left: 0, minWidth: "100%", width: "max-content", maxWidth: "min(440px, 86vw)", maxHeight: 270, overflow: "auto", background: "#fff", border: "1px solid #cbd5e1", borderRadius: 8, boxShadow: "0 8px 24px rgba(15,23,42,.14)" }}>
        {opts.map((o, i) => (<div key={o.f?.code || `n${o.n}`}>
          {i === found.length && <div className="small-muted" style={{ padding: "5px 9px", fontSize: 12, background: "#f8fafc" }}>{ix ? "Not linked to BOM yet" : "From the older list"}</div>}
          <button type="button" role="option" aria-selected={i === at} style={{ ...row, background: i === at ? "#eef2ff" : "#fff" }} onMouseDown={(e) => e.preventDefault()} onClick={() => go(o)}>
            {o.f ? <><b>{o.f.full}</b>{o.f.approval ? <small className="small-muted"> · {o.f.approval}</small> : null}{!o.f.approved && <small style={{ color: "#b45309" }}> · not approved in the BOM yet</small>}{o.also && <div className="small-muted" style={{ fontSize: 12 }}>also written: {o.also}</div>}</> : o.n}
          </button></div>))}
      </div>}
    </div>
    {!(open && opts.length > 0) && <BomChip ix={ix} name={value} pack={pack} code={code} onPick={disabled ? null : onPick} onClear={onClear && !disabled ? onClear : undefined} />}
  </div>);
}
const link = { background: "none", border: 0, padding: 0, marginLeft: 6, color: "#4338ca", font: "inherit", fontSize: 12, textDecoration: "underline", cursor: "pointer" };
export function BomChip({ ix, name, pack, code, onPick, onClear }) {
  if (!ix || !String(name || "").trim()) return null;
  const held = code ? ix.byCode.get(code) : null, st = held ? null : productOf(ix, name, pack), f = held || st?.f, box = { fontSize: 12, marginTop: 4 };
  if (!f) return <div style={{ ...box, color: "#b45309" }}>⚠ Not linked to BOM. Choose it from the list; a new product can stay as typed.</div>;
  if (onClear !== undefined && !held) return <div style={{ ...box, color: "#b45309" }}>The BOM has {f.full}.{onPick && <button type="button" style={link} onClick={() => onPick(f)}>Use it</button>}</div>;
  const other = !held && st.how === "linked" && !productOf({ ...ix, exact: new Map(), loose: new Map() }, name, pack);
  return <div style={{ ...box, color: "#15803d" }}>✔ BOM: {f.full}{other && onPick && <button type="button" style={link} onClick={() => onPick(f)}>Use this name</button>}{held && onClear && <button type="button" style={link} onClick={onClear}>Remove</button>}</div>;
}
