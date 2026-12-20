import { useEffect, useMemo, useState } from "react";
import { supabase } from "../supabase";
import { useData, run, toast } from "../lib/data";
import { Empty } from "./ui";
import { fmtD, todayISO, addDays } from "../lib/qc";
import { COMPANIES, BANKS, ITEMS, STATUS, NEXT, STUCK, COUNTS, dayRange, cellKey, openItems, buildAnswers } from "../lib/accountsReport";

const shortDay = (iso) => new Date(`${iso}T00:00:00`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" });
const dayName = (iso) => new Date(`${iso}T00:00:00`).toLocaleDateString("en-IN", { weekday: "long" });
const CHIP = { "": "", not_started: "#b45309", in_progress: "#1d4ed8", done: "#15803d" };

// Short daily report for the accounts person: ticks, numbers the Hub fills in, and a tracker that remembers each item between days.
export default function AccountsReport() {
  const { me } = useData();
  const today = todayISO();
  const days = [today, addDays(today, -1), addDays(today, -2), addDays(today, -3)];
  const [date, setDate] = useState(today);
  const [mine, setMine] = useState([]);
  const [saved, setSaved] = useState({});      // tracker as stored
  const [tracker, setTracker] = useState({});  // tracker being edited
  const [auto, setAuto] = useState({ pi: [], quote: [], invoice: [] });
  const [banks, setBanks] = useState([]);
  const [counts, setCounts] = useState({});
  const [stuck, setStuck] = useState("");
  const [stuckNote, setStuckNote] = useState("");
  const [tomorrow, setTomorrow] = useState(null); // null = all open items
  const [other, setOther] = useState("");
  const [busy, setBusy] = useState(false);

  const loadMine = async () => { const { data } = await supabase.from("hub_daily_reports").select("*").eq("user_id", me.id).order("report_date", { ascending: false }).limit(30); setMine(data || []); };
  const loadTracker = async () => {
    const { data } = await supabase.from("hub_report_tracker").select("item,company,status").eq("user_id", me.id);
    const t = {}; (data || []).forEach((r) => { t[cellKey(r.item, r.company)] = r.status; }); setSaved(t); setTracker(t);
  };
  useEffect(() => { loadMine(); loadTracker(); }, []); // eslint-disable-line
  const current = mine.find((r) => r.report_date === date);

  // what the Hub already knows she made that day
  useEffect(() => {
    let live = true; const [from, to] = dayRange(date);
    (async () => {
      const [pi, q, inv] = await Promise.all([
        supabase.from("zq_proformas").select("pi_no,request_id").eq("created_by", me.id).gte("created_at", from).lt("created_at", to),
        supabase.from("zq_requests").select("quote_no,customer_name").eq("created_by", me.id).gte("created_at", from).lt("created_at", to),
        supabase.from("tpo_orders").select("invoice_no,company_name").eq("updated_by_name", me.full_name).not("invoice_no", "is", null).is("deleted_at", null).gte("updated_at", from).lt("updated_at", to),
      ]);
      let piNames = (pi.data || []).map((x) => x.pi_no);
      const ids = (pi.data || []).map((x) => x.request_id).filter(Boolean);
      if (ids.length) { const r = await supabase.from("zq_requests").select("id,customer_name").in("id", ids); const m = Object.fromEntries((r.data || []).map((x) => [x.id, x.customer_name])); piNames = (pi.data || []).map((x) => (m[x.request_id] ? `${x.pi_no} ${m[x.request_id]}` : x.pi_no)); }
      if (live) setAuto({ pi: piNames, quote: (q.data || []).map((x) => `${x.quote_no} ${x.customer_name || ""}`.trim()), invoice: (inv.data || []).map((x) => `${x.invoice_no}${x.company_name ? " " + x.company_name : ""}`) });
    })();
    return () => { live = false; };
  }, [date, me.id, me.full_name]);

  // fill the form: from the saved report of that day, else empty (counts then follow the Hub)
  useEffect(() => {
    const d = {}; (current?.answers || []).forEach((a) => { d[a.id] = a; });
    setBanks(d.acc_bank?.data || []); setCounts(d.acc_counts?.data?.counts || {});
    setStuck(d.acc_stuck?.data?.stuck || ""); setStuckNote(d.acc_stuck?.data?.stuckNote || "");
    setTomorrow(d.acc_tomorrow?.data?.tomorrow || null); setOther(d.acc_other?.value || "");
  }, [date, current?.id, current?.updated_at]); // eslint-disable-line

  const countOf = (c) => (counts[c.key] !== undefined ? counts[c.key] : c.auto && auto[c.key]?.length ? String(auto[c.key].length) : "");
  const open = useMemo(() => openItems(tracker), [tracker]);
  const tomorrowSel = tomorrow === null ? open.map((o) => o.text) : tomorrow;
  const toggleTomorrow = (t) => setTomorrow(tomorrowSel.includes(t) ? tomorrowSel.filter((x) => x !== t) : [...tomorrowSel, t]);
  const tap = (item, c) => setTracker((t) => { const k = cellKey(item, c), n = NEXT[t[k] || ""]; const x = { ...t }; if (n) x[k] = n; else delete x[k]; return x; });

  const save = async () => {
    setBusy(true);
    const finalCounts = Object.fromEntries(COUNTS.map((c) => [c.key, countOf(c)]));
    const names = { pi: auto.pi, quote: auto.quote, invoice: auto.invoice };
    for (const k of Object.keys(names)) if (String(finalCounts[k]) !== String(auto[k].length)) names[k] = []; // names only when the count is the Hub's count
    let answers = buildAnswers({ banks, counts: finalCounts, names, before: saved, tracker, stuck, stuckNote, tomorrow: tomorrowSel, other });
    // the tracker line of an earlier save of this same day stays, so saving again never loses it
    const old = (current?.answers || []).find((a) => a.id === "acc_tracker")?.value;
    const now = answers.find((a) => a.id === "acc_tracker")?.value;
    const lines = [...new Set([...(old || "").split("\n"), ...(now || "").split("\n")].filter(Boolean))];
    answers = answers.filter((a) => a.id !== "acc_tracker"); if (lines.length) answers.splice(2, 0, { id: "acc_tracker", kind: "text", label: "Compliance, changed today", value: lines.join("\n") });
    if (!answers.length) { setBusy(false); toast("Nothing to report yet. Tick or fill at least one thing.", "err"); return; }
    // keep the tracker
    const rows = [], gone = [];
    for (const item of ITEMS) for (const c of COMPANIES) { const k = cellKey(item, c); if ((tracker[k] || "") !== (saved[k] || "")) { if (tracker[k]) rows.push({ user_id: me.id, item, company: c, status: tracker[k], updated_at: new Date().toISOString() }); else gone.push([item, c]); } }
    if (rows.length) { const r = await supabase.from("hub_report_tracker").upsert(rows, { onConflict: "user_id,item,company" }); if (r.error) { setBusy(false); return toast(r.error.message, "err"); } }
    for (const [item, c] of gone) await supabase.from("hub_report_tracker").delete().eq("user_id", me.id).eq("item", item).eq("company", c);
    const r = await run(supabase.from("hub_daily_reports").upsert({ user_id: me.id, report_date: date, answers }, { onConflict: "user_id,report_date" }), current ? "Report updated" : "Report submitted. Thank you!");
    setBusy(false);
    if (r.ok) { loadMine(); loadTracker(); }
  };

  const seg = { display: "flex", flexWrap: "wrap", gap: 6 };
  return (
    <>
      <div className="seg" style={{ marginBottom: 12 }}>
        {days.map((d) => <button key={d} className={date === d ? "on" : ""} onClick={() => setDate(d)}>{d === today ? "Today" : shortDay(d)} {mine.some((r) => r.report_date === d) ? "✓" : ""}</button>)}
      </div>
      <div className="ipanel">
        <div className="ipanel-head"><div><h3>{dayName(date)}, {fmtD(date)}</h3>
          <p>{current ? `Submitted. You can still change it until ${fmtD(addDays(date, 3))}.` : "Not submitted yet. Tap, tick and check the numbers: about two minutes."}</p></div></div>

        <h4 style={{ margin: "10px 0 6px" }}>1. Bank updated</h4>
        <div style={seg}>{BANKS.map((b) => <label key={b} className="ac-cb"><input type="checkbox" checked={banks.includes(b)} onChange={() => setBanks(banks.includes(b) ? banks.filter((x) => x !== b) : [...banks, b])} /> {b}</label>)}</div>

        <h4 style={{ margin: "16px 0 6px" }}>2. Work made today <span className="small-muted">(filled from the Hub where it knows; change it if wrong)</span></h4>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(170px,1fr))", gap: 10 }}>
          {COUNTS.map((c) => {
            const fromHub = c.auto && counts[c.key] === undefined && auto[c.key]?.length > 0;
            return <label key={c.key} className="form-row" style={{ margin: 0 }}>
              <span>{c.label}{fromHub && <span className="small-muted"> · from the Hub</span>}</span>
              <input className="form-inp" type="number" min="0" inputMode="numeric" value={countOf(c)} onChange={(e) => setCounts({ ...counts, [c.key]: e.target.value })} />
              {c.auto && auto[c.key]?.length > 0 && <small className="small-muted">{auto[c.key].slice(0, 6).join(", ")}{auto[c.key].length > 6 ? ` +${auto[c.key].length - 6} more` : ""}</small>}
            </label>;
          })}
        </div>

        <h4 style={{ margin: "16px 0 6px" }}>3. Compliance <span className="small-muted">(tap a box to move it: Not started → In progress → Done → blank. It is remembered for the next day.)</span></h4>
        <div className="table-wrap"><table className="tbl">
          <thead><tr><th></th>{COMPANIES.map((c) => <th key={c}>{c}</th>)}</tr></thead>
          <tbody>{ITEMS.map((item) => <tr key={item}><td><b>{item}</b></td>{COMPANIES.map((c) => { const s = tracker[cellKey(item, c)] || "";
            return <td key={c}><button type="button" onClick={() => tap(item, c)} style={{ minWidth: 96, padding: "6px 8px", borderRadius: 8, border: `1px solid ${CHIP[s] || "#cbd5e1"}`, background: s ? `${CHIP[s]}18` : "transparent", color: CHIP[s] || "#64748b", fontWeight: 600 }}>{STATUS[s]}</button></td>; })}</tr>)}</tbody>
        </table></div>

        <h4 style={{ margin: "16px 0 6px" }}>4. Anything stuck?</h4>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <select className="form-inp" style={{ maxWidth: 300 }} value={stuck} onChange={(e) => setStuck(e.target.value)}><option value="">Choose…</option>{STUCK.map((o) => <option key={o}>{o}</option>)}</select>
          {stuck && stuck !== "Nothing" && <input className="form-inp" style={{ flex: 1, minWidth: 200 }} placeholder="Which one? (a few words)" maxLength={120} value={stuckNote} onChange={(e) => setStuckNote(e.target.value)} />}
        </div>

        <h4 style={{ margin: "16px 0 6px" }}>5. Tomorrow <span className="small-muted">(items still open; untick what you will not do)</span></h4>
        {open.length === 0 ? <div className="small-muted">Nothing open in the compliance list.</div>
          : <div style={seg}>{open.map((o) => <label key={o.key} className="ac-cb"><input type="checkbox" checked={tomorrowSel.includes(o.text)} onChange={() => toggleTomorrow(o.text)} /> {o.text}</label>)}</div>}

        <h4 style={{ margin: "16px 0 6px" }}>6. Anything else? <span className="small-muted">(optional, one line)</span></h4>
        <input className="form-inp" maxLength={160} value={other} onChange={(e) => setOther(e.target.value)} />

        <div style={{ marginTop: 14 }}><button className="btn-primary" onClick={save} disabled={busy}>{busy ? "Saving…" : current ? "Update report" : "Submit report"}</button></div>
      </div>
      {mine.length === 0 && <Empty>Your earlier reports will appear here.</Empty>}
    </>
  );
}
