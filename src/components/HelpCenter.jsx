import { useEffect, useMemo, useState } from "react";
import Tour from "./Tour";
import { HELP, HELP_ORDER, HELP_LANG_KEY, HELP_SEEN_KEY } from "../lib/helpContent";

const get = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const put = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private window */ } };
const pick = (pair, hi) => (hi ? pair[1] : pair[0]);

// ❓ button on every screen: plain-language help with a flow chart, English / हिन्दी. Opens on the help of the screen the person is on.
export default function HelpCenter({ tab, tabs, go }) {
  const [open, setOpen] = useState(false), [hi, setHi] = useState(() => get(HELP_LANG_KEY, "en") === "hi");
  const [tour, setTour] = useState(null), [cur, setCur] = useState(tab), [seen, setSeen] = useState(() => get(HELP_SEEN_KEY, {}));
  const allowed = useMemo(() => HELP_ORDER.filter((k) => k === "general" || tabs.some((t) => t.k === k)), [tabs]);
  useEffect(() => { if (!open) setCur(HELP[tab] ? tab : "general"); }, [tab, open]);
  const setLang = (h) => { setHi(h); put(HELP_LANG_KEY, h ? "hi" : "en"); };
  const isNew = (k) => HELP[k] && (seen[k] || 0) < HELP[k].v;
  const read = (k) => { if (HELP[k] && (seen[k] || 0) < HELP[k].v) { const s = { ...seen, [k]: HELP[k].v }; setSeen(s); put(HELP_SEEN_KEY, s); } };
  useEffect(() => { if (open) read(cur); }, [open, cur]); // eslint-disable-line react-hooks/exhaustive-deps
  const here = HELP[tab] ? tab : "general", newHere = isNew(here);
  const h = HELP[cur] || HELP.general;
  return (<>
    <button className={`help-fab${newHere ? " has-new" : ""}`} onClick={() => setOpen(true)} title="How to use this screen / इस स्क्रीन का उपयोग कैसे करें">❓ <span>Help · सहायता</span>{newHere && <i className="help-dot">NEW</i>}</button>
    {tour && <Tour steps={tour} hi={hi} onClose={() => setTour(null)} />}
    {open && <div className="help-shade" onClick={() => setOpen(false)}><div className="help-panel" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Help">
      <div className="help-head"><b>{hi ? "सहायता — इस्तेमाल कैसे करें" : "Help — how to use the Hub"}</b>
        <div className="help-lang"><button className={!hi ? "on" : ""} onClick={() => setLang(false)}>English</button><button className={hi ? "on" : ""} onClick={() => setLang(true)}>हिन्दी</button></div>
        <button className="help-x" onClick={() => setOpen(false)} aria-label="Close">✕</button></div>
      <div className="help-body">
        <div className="help-menu">{allowed.map((k) => <button key={k} className={cur === k ? "on" : ""} onClick={() => setCur(k)}><span>{HELP[k].icon}</span> {pick(HELP[k].title, hi).split(" (")[0]}{isNew(k) && <i className="help-dot">NEW</i>}</button>)}</div>
        <div className="help-main">
          <h2>{h.icon} {pick(h.title, hi)}</h2>
          {h.tour && (cur === "general" || cur === tab) && <button className="btn-primary tour-start" onClick={() => { setOpen(false); setTimeout(() => setTour(h.tour), 150); }}>▶ {hi ? "स्क्रीन पर दिखाओ" : "Show me on the screen"}</button>}
          <p className="help-intro">{pick(h.intro, hi)}</p>
          <h3>{hi ? "कदम-दर-कदम" : "Step by step"}</h3>
          <div className="help-flow">{h.flow.map((s, i) => <div className="hf-wrap" key={i}><div className="hf-box"><b>{i + 1}</b><span>{pick(s, hi)}</span></div>{i < h.flow.length - 1 && <div className="hf-arrow">➜</div>}</div>)}</div>
          {h.must?.length > 0 && <><h3>✅ {hi ? "ये ज़रूर करें" : "Always do this"}</h3><ul className="help-list ok">{h.must.map((m, i) => <li key={i}>{pick(m, hi)}</li>)}</ul></>}
          {h.mistakes?.length > 0 && <><h3>❌ {hi ? "आम गलतियाँ" : "Common mistakes"}</h3><ul className="help-list bad">{h.mistakes.map((m, i) => <li key={i}>{pick(m, hi)}</li>)}</ul></>}
          {cur !== "general" && cur !== tab && tabs.some((t) => t.k === cur) && <button className="btn-primary" onClick={() => { setOpen(false); go(cur); }}>{hi ? "यह स्क्रीन खोलें" : "Open this screen"}</button>}
        </div>
      </div>
    </div></div>}
  </>);
}
