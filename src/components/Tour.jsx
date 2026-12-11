import { useEffect, useLayoutEffect, useState } from "react";

// "Show me": darkens the screen, lights up one real button at a time and explains it in English and Hindi.
// steps: [{ sel, en, hi }]. Steps whose element is not on the screen right now are left out.
export default function Tour({ steps, hi, onClose }) {
  const [list] = useState(() => steps.filter((s) => document.querySelector(s.sel)));
  const [i, setI] = useState(0), [box, setBox] = useState(null);
  const s = list[i];
  const measure = () => { const el = s && document.querySelector(s.sel); if (!el) return; const r = el.getBoundingClientRect(); setBox({ top: r.top, left: r.left, w: r.width, h: r.height }); };
  useLayoutEffect(() => { const el = s && document.querySelector(s.sel); if (el) { el.scrollIntoView({ block: "center", inline: "nearest" }); } measure(); }, [i]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const f = () => measure(); window.addEventListener("resize", f); window.addEventListener("scroll", f, true); const k = (e) => { if (e.key === "Escape") onClose(); if (e.key === "ArrowRight") next(); if (e.key === "ArrowLeft") setI((x) => Math.max(0, x - 1)); }; window.addEventListener("keydown", k); return () => { window.removeEventListener("resize", f); window.removeEventListener("scroll", f, true); window.removeEventListener("keydown", k); }; }); // eslint-disable-line react-hooks/exhaustive-deps
  const next = () => (i + 1 >= list.length ? onClose() : setI(i + 1));
  if (!list.length) return <div className="tour-shade" onClick={onClose}><div className="tour-card" style={{ top: "40%", left: "50%", transform: "translateX(-50%)" }}><p>{hi ? "इस स्क्रीन पर दिखाने के लिए अभी कुछ नहीं है।" : "There is nothing to point at on this screen right now."}</p><button className="btn-primary" onClick={onClose}>OK</button></div></div>;
  const pad = 6, vw = window.innerWidth, vh = window.innerHeight, cardW = Math.min(340, vw - 24), cardH = 190;
  // below the lit-up element if there is room, else above it; always kept fully on screen (a tall element gets the card over its top part)
  let top = 12;
  if (box) top = box.top + box.h + pad + 10 + cardH < vh ? box.top + box.h + pad + 10 : box.top - pad - 10 - cardH > 0 ? box.top - pad - 10 - cardH : Math.max(12, Math.min(box.top + 12, vh - cardH - 12));
  const style = { top, left: box ? Math.max(12, Math.min(box.left, vw - cardW - 12)) : 12, width: cardW };
  return (<div className="tour-root">
    <div className="tour-block" onClick={onClose} />
    {box && <div className="tour-hole" style={{ top: box.top - pad, left: box.left - pad, width: box.w + pad * 2, height: box.h + pad * 2 }} />}
    <div className="tour-card" style={style} role="dialog">
      <div className="tour-step">{i + 1} / {list.length}</div>
      <p><b>{hi ? s.hi : s.en}</b></p>
      <div className="tour-btns"><button className="btn-ghost sm" onClick={onClose}>{hi ? "बंद करें" : "Close"}</button><span style={{ flex: 1 }} />
        {i > 0 && <button className="btn-ghost sm" onClick={() => setI(i - 1)}>← {hi ? "पीछे" : "Back"}</button>}
        <button className="btn-primary sm" onClick={next} autoFocus>{i + 1 >= list.length ? (hi ? "पूरा ✓" : "Done ✓") : (hi ? "आगे →" : "Next →")}</button></div>
    </div>
  </div>);
}
