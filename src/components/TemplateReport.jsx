import { useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "../supabase";
import { useData, run, toast } from "../lib/data";
import { fmtD, todayISO, addDays } from "../lib/qc";
import { dayRange } from "../lib/accountsReport";
import { loadAuto, loadProducts, loadPackDay, loadItems } from "../lib/reportAuto";
import { buildAnswers, stateFromAnswers, emptyLine, unitOf, lineHint, suggestItems, MAX_LINES, TOMORROW } from "../lib/reportTemplates";

const shortDay = (iso) => new Date(`${iso}T00:00:00`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" });
const dayName = (iso) => new Date(`${iso}T00:00:00`).toLocaleDateString("en-IN", { weekday: "long" });
const H = { margin: "16px 0 6px" };

// One report form that is drawn from a template (hub_report_templates.spec): ticks, numbers the Hub fills in, product lines, pick lists, one optional line.
export default function TemplateReport({ spec, title }) {
  const { me } = useData();
  const today = todayISO();
  const days = [today, addDays(today, -1), addDays(today, -2), addDays(today, -3)];
  const [date, setDate] = useState(today);
  const [mine, setMine] = useState([]);
  const [auto, setAuto] = useState({});
  const [products, setProducts] = useState([]);
  const [st, setStRaw] = useState(() => stateFromAnswers(spec, []));
  const dirty = useRef(false); const shown = useRef(date); // true once the person has typed on this day: a late reply from the server must never wipe it
  const setSt = (f) => { dirty.current = true; setStRaw(f); };
  const [autoL, setAutoL] = useState(null);
  const [busy, setBusy] = useState(false);
  const current = mine.find((r) => r.report_date === date);

  const loadMine = async () => { const { data } = await supabase.from("hub_daily_reports").select("*").eq("user_id", me.id).order("report_date", { ascending: false }).limit(30); setMine(data || []); };
  useEffect(() => { loadMine(); }, []); // eslint-disable-line
  const autoKeys = useMemo(() => (spec.sections || []).filter((s) => s.type === "counts").flatMap((s) => s.items.filter((i) => i.auto).map((i) => i.auto)), [spec]);
  const hasProducts = (spec.sections || []).some((s) => s.type === "lines" && s.product !== false && s.source !== "items");
  const hasItems = (spec.sections || []).some((s) => s.source === "items"); const [items, setItems] = useState([]); const [near, setNear] = useState(""); // near = the line being typed in
  useEffect(() => { if (hasItems) loadItems().then(setItems).catch(() => {}); }, [hasItems]);
  useEffect(() => { if (hasProducts) loadProducts().then(setProducts); }, [hasProducts]);
  useEffect(() => { let live = true; setAuto({}); if (autoKeys.length) loadAuto(autoKeys, me, dayRange(date)).then((a) => { if (live) setAuto(a); }); return () => { live = false; }; }, [date, autoKeys, me.id]); // eslint-disable-line
  useEffect(() => { if (shown.current !== date) { shown.current = date; dirty.current = false; } if (dirty.current) return; setStRaw(stateFromAnswers(spec, current?.answers)); }, [date, current?.id, current?.updated_at, spec]); // eslint-disable-line
  // packing numbers filled from Production → Packing for that day (only into sections still empty, and never over a saved report)
  const autoSecs = useMemo(() => (spec.sections || []).filter((x) => x.type === "lines" && x.auto), [spec]);
  useEffect(() => { let live = true; setAutoL(null); if (autoSecs.length) loadPackDay(date).then((a) => { if (live) setAutoL(a || {}); }); return () => { live = false; }; }, [date, autoSecs]);
  const fillAuto = (force) => setStRaw((s) => { const lines = { ...s.lines }; for (const sec of autoSecs) { const rows = autoL?.[sec.auto] || []; if (rows.length && (force || !(lines[sec.id] || []).some((r) => (r.product || "").trim() || String(r.qty ?? "").trim()))) lines[sec.id] = rows; } return { ...s, lines }; });
  useEffect(() => { if (autoL && !current) fillAuto(false); }, [autoL, current?.id, date]); // eslint-disable-line

  const countOf = (it) => (st.counts[it.key] !== undefined ? st.counts[it.key] : it.auto && auto[it.auto]?.length ? String(auto[it.auto].length) : "");
  const set = (part, id, v) => setSt((s) => ({ ...s, [part]: { ...s[part], [id]: v } }));
  const lines = (id) => (st.lines[id]?.length ? st.lines[id] : [emptyLine()]);
  const setLine = (id, i, patch) => set("lines", id, lines(id).map((r, k) => (k === i ? { ...r, ...patch } : r)));

  const save = async () => {
    setBusy(true);
    const counts = {}, names = {};
    for (const sec of spec.sections) if (sec.type === "counts") for (const it of sec.items) { const n = countOf(it); if (n !== "") counts[it.key] = n; if (it.auto && String(n) === String(auto[it.auto]?.length) && auto[it.auto]?.length) names[it.key] = auto[it.auto].slice(0, 8); }
    const answers = buildAnswers(spec, { ...st, counts, names });
    if (!answers.length) { setBusy(false); return toast("Nothing to report yet. Tick or fill at least one thing.", "err"); }
    const r = await run(supabase.from("hub_daily_reports").upsert({ user_id: me.id, report_date: date, answers }, { onConflict: "user_id,report_date" }), current ? "Report updated" : "Report submitted. Thank you!");
    setBusy(false); if (r.ok) { dirty.current = false; loadMine(); }
  };

  const seg = { display: "flex", flexWrap: "wrap", gap: 8 };
  let n = 0;
  return (
    <>
      <div className="seg" style={{ marginBottom: 12 }}>
        {days.map((d) => <button key={d} className={date === d ? "on" : ""} onClick={() => setDate(d)}>{d === today ? "Today" : shortDay(d)} {mine.some((r) => r.report_date === d) ? "✓" : ""}</button>)}
      </div>
      <div className="ipanel">
        <div className="ipanel-head"><div><h3>{dayName(date)}, {fmtD(date)}</h3>
          <p>{current ? `Submitted. You can still change it until ${fmtD(addDays(date, 3))}.` : `${title ? title + " · " : ""}Tap, tick and check the numbers: about two minutes.`}</p></div></div>
        <datalist id="rt-products">{products.map((p) => <option key={p} value={p} />)}</datalist>
        {spec.sections.map((sec) => { n += 1; const head = (extra) => <h4 style={H}>{n}. {sec.label || "Tomorrow"} {extra}</h4>;
          if (sec.type === "ticks") { const on = st.ticks[sec.id] || []; return <div key={sec.id}>{head(null)}
            <div style={seg}>{sec.options.map((o) => <label key={o} className="ac-cb"><input type="checkbox" checked={on.includes(o)} onChange={() => set("ticks", sec.id, on.includes(o) ? on.filter((x) => x !== o) : [...on, o])} /> {o}</label>)}</div></div>; }
          if (sec.type === "counts") return <div key={sec.id}>{head(<span className="small-muted">{sec.items.some((i) => i.auto) ? "(filled from the Hub where it knows; change it if wrong)" : ""}</span>)}
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(170px,1fr))", gap: 10 }}>
              {sec.items.map((it) => { const fromHub = it.auto && st.counts[it.key] === undefined && auto[it.auto]?.length > 0;
                return <label key={it.key} className="form-row" style={{ margin: 0 }}>
                  <span>{it.label}{fromHub && <span className="small-muted"> · from the Hub</span>}</span>
                  <input className="form-inp" type="number" min="0" inputMode="numeric" value={countOf(it)} onChange={(e) => set("counts", it.key, e.target.value)} />
                  {it.auto && auto[it.auto]?.length > 0 && <small className="small-muted">{auto[it.auto].slice(0, 5).join(", ")}{auto[it.auto].length > 5 ? ` +${auto[it.auto].length - 5} more` : ""}</small>}
                </label>; })}</div></div>;
          if (sec.type === "lines") return <div key={sec.id}>{head(<span className="small-muted">{sec.hint || ""}{sec.auto && autoL?.[sec.auto]?.length ? " (filled from Packing entries; change it if wrong)" : ""}</span>)}
            {sec.auto && autoL?.[sec.auto]?.length > 0 && <button type="button" className="link-btn" style={{ marginBottom: 6 }} onClick={() => setSt((x) => ({ ...x, lines: { ...x.lines, [sec.id]: autoL[sec.auto] } }))}>↻ Refill from Packing</button>}
            {lines(sec.id).map((r, i) => { const lid = `${sec.id}-${i}`, mine2 = sec.source === "items"; const kind = sec.opt && <select className="form-inp" style={{ flex: 1, minWidth: 120 }} value={r.opt} onChange={(e) => setLine(sec.id, i, { opt: e.target.value })}><option value="">{sec.opt.label}</option>{sec.opt.options.map((o) => <option key={o}>{o}</option>)}</select>;
              return <div key={i} style={{ display: "flex", gap: 6, marginBottom: 6, flexWrap: "wrap" }}>
              {sec.optFirst && kind}
              {sec.product !== false && <input className="form-inp" list={mine2 ? (near === lid ? "rt-items" : undefined) : "rt-products"} style={{ flex: 2, minWidth: 180 }} placeholder={sec.placeholder || "Product (pick or type)"} value={r.product} onFocus={mine2 ? () => setNear(lid) : undefined} onChange={(e) => setLine(sec.id, i, { product: e.target.value })} />}
              {mine2 && near === lid && <datalist id="rt-items">{suggestItems(items, r.opt, r.product).map((n) => <option key={n} value={n} />)}</datalist>}
              {!sec.optFirst && kind}
              {sec.qty !== false && <input className="form-inp" type="number" min="0" inputMode="decimal" style={{ width: 110 }} placeholder="Qty" value={r.qty} onChange={(e) => setLine(sec.id, i, { qty: e.target.value })} />}
              {sec.units ? <select className="form-inp" style={{ width: 80 }} value={unitOf(sec, r)} onChange={(e) => setLine(sec.id, i, { unit: e.target.value })}>{sec.units.map((u) => <option key={u}>{u}</option>)}</select> : sec.unit ? <span className="small-muted" style={{ alignSelf: "center" }}>{sec.unit}</span> : null}
              {lines(sec.id).length > 1 && <button type="button" className="link-btn" onClick={() => set("lines", sec.id, lines(sec.id).filter((_, k) => k !== i))}>Remove</button>}
              {lineHint(sec, r) && <small className="rt-hint">{lineHint(sec, r)}</small>}
            </div>; })}
            {lines(sec.id).length < (sec.max || MAX_LINES) && <button type="button" className="link-btn" onClick={() => set("lines", sec.id, [...lines(sec.id), { ...emptyLine(), opt: sec.optFirst ? lines(sec.id).at(-1).opt : "" }])}>＋ Add another</button>}</div>;
          if (sec.type === "pick") { const p = st.pick[sec.id] || {}; return <div key={sec.id}>{head(null)}
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <select className="form-inp" style={{ maxWidth: 300 }} value={p.value || ""} onChange={(e) => set("pick", sec.id, { ...p, value: e.target.value })}><option value="">Choose…</option>{sec.options.map((o) => <option key={o}>{o}</option>)}</select>
              {p.value && p.value !== sec.options[0] && <input className="form-inp" style={{ flex: 1, minWidth: 200 }} placeholder="Which one? (a few words)" maxLength={120} value={p.note || ""} onChange={(e) => set("pick", sec.id, { ...p, note: e.target.value })} />}</div></div>; }
          if (sec.type === "tomorrow") { const t = st.tomorrow || {}; return <div key={sec.id}>{head(null)}
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <select className="form-inp" style={{ maxWidth: 300 }} value={t.value || ""} onChange={(e) => setSt((s) => ({ ...s, tomorrow: { ...t, value: e.target.value } }))}><option value="">Choose…</option>{TOMORROW.map((o) => <option key={o}>{o}</option>)}</select>
              {t.value === TOMORROW[1] && <input className="form-inp" style={{ flex: 1, minWidth: 200 }} placeholder="What? (a few words)" maxLength={120} value={t.note || ""} onChange={(e) => setSt((s) => ({ ...s, tomorrow: { ...t, note: e.target.value } }))} />}</div></div>; }
          return <div key={sec.id}>{head(<span className="small-muted">(optional, one line)</span>)}<input className="form-inp" maxLength={160} value={st.line[sec.id] || ""} onChange={(e) => set("line", sec.id, e.target.value)} /></div>; })}
        <div style={{ marginTop: 14 }}><button className="btn-primary" onClick={save} disabled={busy}>{busy ? "Saving…" : current ? "Update report" : "Submit report"}</button></div>
      </div>
    </>
  );
}
