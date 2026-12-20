import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "../supabase";
import { useData, run, toast } from "../lib/data";
import { Modal, Field, Empty, useConfirm } from "../components/ui";
import { fmtD, todayISO, addDays } from "../lib/qc";
import AccountsReport from "../components/AccountsReport";
import TemplateReport from "../components/TemplateReport";

// Daily Report: every person writes a short end-of-day note. Owners see the team view and can change the questions.
// The questions live in hub_report_fields; each saved report keeps a copy of the question text, so changing the format never garbles old reports.

const KINDS = { long: "Long answer", text: "Short answer", number: "Number", yesno: "Yes / No", choice: "Pick one" };
const dayName = (iso) => new Date(`${iso}T00:00:00`).toLocaleDateString("en-IN", { weekday: "long" });
const shortDay = (iso) => new Date(`${iso}T00:00:00`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" });

function useFields() {
  const [rows, setRows] = useState([]); const [loading, setLoading] = useState(true);
  const load = async () => { const { data } = await supabase.from("hub_report_fields").select("*").order("position"); setRows(data || []); setLoading(false); };
  useEffect(() => { load(); }, []);
  return { rows, loading, reload: load };
}

// loads the person's template; if it is missing or unreadable the standard three questions are shown instead
function TemplateByKey({ keyName, fallback }) {
  const [t, setT] = useState(undefined);
  useEffect(() => { supabase.from("hub_report_templates").select("title,spec").eq("key", keyName).maybeSingle().then(({ data }) => setT(data || null)); }, [keyName]);
  if (t === undefined) return <div className="loading">Loading…</div>;
  return t?.spec?.sections ? <TemplateReport spec={t.spec} title={t.title} /> : fallback;
}

export default function DailyReport() {
  const { isOwner, me } = useData();
  const [view, setView] = useState("mine");
  const fields = useFields();
  return (
    <div className="section qcp">
      <div className="mt-hero dr-hero">
        <div><div className="mt-hero-title">📝 Daily Report</div>
          <div className="mt-hero-sub">A short note at the end of each working day: what was done, what is stuck, what is next</div></div>
      </div>
      <div className="tk-views qc-tabs">
        {[["mine", "✍️ My report"], ...(isOwner ? [["team", "👥 Team"], ["format", "⚙️ Format"]] : [])].map(([k, l]) => (
          <button key={k} className={view === k ? "on" : ""} onClick={() => setView(k)}>{l}</button>))}
      </div>
      {view === "mine" && <Recognition />}
      {fields.loading ? <div className="loading">Loading…</div> : view === "mine" ? (me.report_template === "accounts" ? <AccountsReport /> : me.report_template ? <TemplateByKey keyName={me.report_template} fallback={<MyReport fields={fields.rows.filter((f) => f.active)} />} /> : <MyReport fields={fields.rows.filter((f) => f.active)} />)
        : view === "team" ? <Team /> : <Format fields={fields.rows} reload={fields.reload} />}
    </div>
  );
}

// ── my report ────────────────────────────────────────────────────────────
function MyReport({ fields }) {
  const { me } = useData();
  const today = todayISO();
  const days = [today, addDays(today, -1), addDays(today, -2), addDays(today, -3)];
  const [date, setDate] = useState(today);
  const [mine, setMine] = useState([]);
  const [vals, setVals] = useState({});
  const [busy, setBusy] = useState(false);
  const load = async () => { const { data } = await supabase.from("hub_daily_reports").select("*").eq("user_id", me.id).order("report_date", { ascending: false }).limit(30); setMine(data || []); };
  useEffect(() => { load(); }, []); // eslint-disable-line
  const current = mine.find((r) => r.report_date === date);
  // Auto-save: what is typed is kept on this computer as a draft (survives a power cut, a closed tab or a refresh) until the report is submitted.
  const draftKey = `hub-daily-draft:${me.id}:${date}`;
  const [restored, setRestored] = useState(false); const [draftAt, setDraftAt] = useState(null); const baseline = useRef("{}");
  const clean = (o) => JSON.stringify(Object.fromEntries(Object.entries(o || {}).filter(([, x]) => String(x ?? "").trim() !== "").sort(([a], [b]) => a.localeCompare(b))));
  useEffect(() => { // fill the boxes from what was saved, then put back an unsaved draft if there is one
    const v = {}; (current?.answers || []).forEach((a) => { v[a.id] = a.value ?? ""; }); baseline.current = clean(v);
    let d = null; try { d = JSON.parse(localStorage.getItem(draftKey) || "null"); } catch { /* storage blocked */ }
    if (d?.vals && clean(d.vals) !== "{}" && clean(d.vals) !== baseline.current) { setVals({ ...v, ...d.vals }); setRestored(true); } else { setVals(v); setRestored(false); }
    setDraftAt(null);
  }, [date, current?.id, current?.updated_at]); // eslint-disable-line
  useEffect(() => { // save a draft a moment after typing stops
    const t = setTimeout(() => { try { if (clean(vals) === baseline.current || clean(vals) === "{}") localStorage.removeItem(draftKey); else { localStorage.setItem(draftKey, JSON.stringify({ vals, at: Date.now() })); setDraftAt(Date.now()); } } catch { /* storage blocked */ } }, 600);
    return () => clearTimeout(t);
  }, [vals, draftKey]); // eslint-disable-line
  const set = (id, v) => setVals((x) => ({ ...x, [id]: v }));

  const save = async () => {
    const missing = fields.filter((f) => f.required && !String(vals[f.id] ?? "").trim());
    if (missing.length) { toast(`Please answer: ${missing[0].label}`, "err"); return; }
    setBusy(true);
    const answers = fields.map((f) => ({ id: f.id, label: f.label, kind: f.kind, value: String(vals[f.id] ?? "").trim() })).filter((a) => a.value !== "");
    const r = await run(supabase.from("hub_daily_reports").upsert({ user_id: me.id, report_date: date, answers }, { onConflict: "user_id,report_date" }), current ? "Report updated" : "Report submitted. Thank you!");
    setBusy(false);
    if (r.ok) { try { localStorage.removeItem(draftKey); } catch { /* ignore */ } setRestored(false); setDraftAt(null); load(); }
  };

  return (
    <>
      <div className="seg" style={{ marginBottom: 12 }}>
        {days.map((d) => { const done = mine.some((r) => r.report_date === d);
          return <button key={d} className={date === d ? "on" : ""} onClick={() => setDate(d)}>{d === today ? "Today" : shortDay(d)} {done ? "✓" : ""}</button>; })}
      </div>
      <div className="ipanel">
        <div className="ipanel-head"><div><h3>{dayName(date)}, {fmtD(date)}</h3>
          <p>{current ? `Submitted. You can still change it until ${fmtD(addDays(date, 3))}.` : "Not submitted yet. It takes about a minute."}</p></div></div>
        {restored && <div className="rg-note" style={{ marginBottom: 8 }}>✏️ Your earlier unsaved text has been put back. It was kept on this computer. Press {current ? "Update report" : "Submit report"} to save it.</div>}
        {fields.length === 0 && <Empty>No questions are set yet. Ask an owner to add them.</Empty>}
        {fields.map((f) => (
          <Field key={f.id} label={`${f.label}${f.required ? " *" : ""}`} hint={f.hint || undefined}>
            {f.kind === "long" ? <textarea className="form-inp" rows={3} value={vals[f.id] || ""} onChange={(e) => set(f.id, e.target.value)} />
              : f.kind === "number" ? <input className="form-inp" type="number" value={vals[f.id] || ""} onChange={(e) => set(f.id, e.target.value)} />
              : f.kind === "yesno" ? <div className="seg">{["Yes", "No"].map((o) => <button key={o} type="button" className={vals[f.id] === o ? "on" : ""} onClick={() => set(f.id, vals[f.id] === o ? "" : o)}>{o}</button>)}</div>
              : f.kind === "choice" ? <select className="form-inp" value={vals[f.id] || ""} onChange={(e) => set(f.id, e.target.value)}><option value="">Choose…</option>{(f.options || []).map((o) => <option key={o}>{o}</option>)}</select>
              : <input className="form-inp" value={vals[f.id] || ""} onChange={(e) => set(f.id, e.target.value)} />}
          </Field>))}
        {fields.length > 0 && <button className="btn-primary" onClick={save} disabled={busy}>{busy ? "Saving…" : current ? "Update report" : "Submit report"}</button>}
        {draftAt && <span className="small-muted" style={{ marginLeft: 10 }}>Draft kept on this computer · not submitted yet</span>}
      </div>
      {mine.length > 0 && (
        <div className="ipanel"><div className="ipanel-head"><div><h3>My earlier reports</h3></div></div>
          {mine.filter((r) => !days.includes(r.report_date)).slice(0, 10).map((r) => <Answers key={r.id} title={`${dayName(r.report_date)}, ${fmtD(r.report_date)}`} answers={r.answers} />)}
          {mine.filter((r) => !days.includes(r.report_date)).length === 0 && <Empty>Older reports will appear here.</Empty>}
        </div>)}
    </>
  );
}

function Answers({ title, answers }) {
  return (
    <div className="dr-ans">{title && <b>{title}</b>}
      {(answers || []).length === 0 ? <div className="small-muted">No answers.</div> : answers.map((a) => <div key={a.id}><span className="small-muted">{a.label}</span><div>{a.value}</div></div>)}</div>
  );
}

// ── my streak and the appreciation I received ───────────────────────────
const PRESETS = [["Well written!", "बहुत अच्छा लिखा!"], ["Thank you for the detail", "विस्तार से लिखने के लिए धन्यवाद"], ["Great work this week", "इस हफ्ते बढ़िया काम"], ["Keep it up!", "ऐसे ही जारी रखें!"]];
function Recognition() {
  const { me } = useData(); const [streak, setStreak] = useState(null), [thanks, setThanks] = useState([]);
  useEffect(() => {
    supabase.rpc("hub_report_streaks").then(({ data }) => { const mine = (data || []).find((r) => r.user_id === me.id); setStreak(mine ? mine.streak : null); });
    supabase.from("hub_report_thanks").select("*").eq("user_id", me.id).order("created_at", { ascending: false }).limit(5).then(({ data }) => setThanks(data || []));
  }, [me.id]);
  if (streak === null) return null;
  return (<div className="dr-reco">
    <div className="dr-streak">{streak >= 2 ? "🔥" : "📝"} <b>{streak}</b> {streak === 1 ? "working day" : "working days"} in a row <span className="small-muted">· लगातार रिपोर्ट</span>
      <small>{streak >= 20 ? "Excellent! उत्कृष्ट!" : streak >= 5 ? "Great habit! बढ़िया आदत!" : "Write every working day to build your streak. रोज़ लिखें, स्ट्रीक बढ़ाएँ।"}</small></div>
    {thanks.length > 0 && <div className="dr-thanks"><b>👏 Appreciation for you</b>{thanks.map((t) => <div key={t.id}><span className="small-muted">{fmtD(t.report_date)}</span> <b>{t.from_name}</b>: {t.message || "Thank you!"}</div>)}</div>}
  </div>);
}

// ── reminders sent (owners): who was sent what, and whether they opened it ──
const NOTICE = { report_due: ["📝", "Reminder (4:30 pm)"], report_missed: ["⏰", "Missing report"], report_thanks: ["🌟", "Thank you"], thanks: ["👏", "Appreciation from an owner"] };
const istDay = (ts) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(ts));
const istTime = (ts) => new Date(ts).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" });
function NoticesSent() {
  const [rows, setRows] = useState(null), [err, setErr] = useState(""), [open, setOpen] = useState(null);
  useEffect(() => { supabase.rpc("hub_report_notices", { p_from: addDays(todayISO(), -6) }).then(({ data, error }) => { if (error) setErr(error.message); else setRows(data || []); }); }, []);
  const days = useMemo(() => { const m = new Map(); (rows || []).forEach((r) => { const d = istDay(r.created_at); if (!m.has(d)) m.set(d, []); m.get(d).push(r); }); return [...m.entries()]; }, [rows]);
  return (
    <div className="ipanel">
      <div className="ipanel-head"><div><h3>📨 Reminders sent</h3><p>Notices sent to staff in the last 7 days. ✓ means the person has opened it in their 🔔 bell.</p></div></div>
      {err ? <div className="mt-dup">{err}</div> : rows === null ? <div className="loading">Loading…</div> : days.length === 0 ? <div className="small-muted">No reminders or thank-yous sent in the last 7 days.</div>
        : days.map(([d, list]) => (
          <div key={d} className="dr-sent-day">
            <div className="dr-sent-head"><b>{dayName(d)}, {fmtD(d)}</b>
              {Object.entries(NOTICE).map(([k, [ic, lb]]) => { const n = list.filter((x) => x.kind === k); return n.length ? <button key={k} type="button" className={`dr-sent-chip${open === d + k ? " on" : ""}`} onClick={() => setOpen(open === d + k ? null : d + k)}>{ic} {lb}: <b>{n.length}</b> <span className="small-muted">({n.filter((x) => x.read_at).length} opened)</span></button> : null; })}
            </div>
            {Object.keys(NOTICE).map((k) => open === d + k && <div key={k} className="dr-sent-list">{list.filter((x) => x.kind === k).sort((a, b) => a.full_name.localeCompare(b.full_name)).map((x) => <div key={x.id}><b>{x.full_name}</b> <span className="small-muted">sent {istTime(x.created_at)}</span> {x.read_at ? <span className="dr-seen">✓ opened {istTime(x.read_at)}</span> : <span className="small-muted">○ not opened yet</span>}</div>)}</div>)}
          </div>))}
    </div>);
}

// ── team (owners) ────────────────────────────────────────────────────────
function Team() {
  const today = todayISO();
  const [date, setDate] = useState(today);
  const [rows, setRows] = useState(null);
  const [week, setWeek] = useState({});
  const [open, setOpen] = useState(null);
  const [err, setErr] = useState("");
  const { profiles } = useData(); const [streaks, setStreaks] = useState({}); const [thank, setThank] = useState(null); const [msg, setMsg] = useState("");
  const loadStreaks = () => supabase.rpc("hub_report_streaks").then(({ data }) => setStreaks(Object.fromEntries((data || []).map((r) => [r.user_id, r]))));
  useEffect(() => { loadStreaks(); }, [date]); // eslint-disable-line react-hooks/exhaustive-deps
  const exempt = useMemo(() => new Set(profiles.rows.filter((p) => p.report_exempt).map((p) => p.id)), [profiles.rows]);
  const remind = async (r) => { const x = await run(supabase.rpc("hub_remind_report", { p_user: r.user_id }), `${r.full_name} has been reminded`); if (x.ok) setMsg(""); };
  const toggleExempt = async (r) => { const on = !exempt.has(r.user_id); const x = await run(supabase.rpc("hub_set_report_exempt", { p_user: r.user_id, p_exempt: on }), on ? `${r.full_name} is not expected to write a report` : `${r.full_name} will get reminders again`); if (x.ok) profiles.reload(); };
  const sendThanks = async () => { const x = await run(supabase.rpc("hub_appreciate", { p_user: thank.user_id, p_date: date, p_message: msg }), `${thank.full_name} has been told`); if (x.ok) { setThank(null); setMsg(""); } };
  useEffect(() => {
    let live = true; setRows(null); setErr("");
    supabase.rpc("hub_daily_overview", { p_date: date }).then(({ data, error }) => { if (!live) return; if (error) setErr(error.message); else setRows(data); });
    return () => { live = false; };
  }, [date]);
  useEffect(() => { // who wrote a report on each of the last 7 days
    const from = addDays(today, -6);
    supabase.from("hub_daily_reports").select("user_id,report_date").gte("report_date", from).then(({ data }) => {
      const m = {}; (data || []).forEach((r) => { (m[r.user_id] ||= new Set()).add(r.report_date); }); setWeek(m);
    });
  }, [date, today]);
  const last7 = Array.from({ length: 7 }, (_, i) => addDays(today, -6 + i));
  const expected = useMemo(() => (rows || []).filter((r) => (r.role !== "owner" && !exempt.has(r.user_id)) || r.submitted_at), [rows, exempt]);
  const sent = expected.filter((r) => r.submitted_at);
  const missing = expected.filter((r) => !r.submitted_at);
  const sum = (k) => (rows || []).reduce((a, r) => a + (r[k] || 0), 0);
  const stuck = sent.filter((r) => (r.answers || []).some((a) => /stuck|help|problem/i.test(a.label) && a.value && !/^(nothing|nil|no|none|na|n\/a|-)\.?$/i.test(a.value.trim())));

  if (err) return <div className="mt-dup">{err}</div>;
  if (!rows) return <div className="loading">Loading…</div>;
  return (
    <>
      <div className="dr-nav">
        <button className="btn-ghost sm" onClick={() => setDate(addDays(date, -1))}>◀</button>
        <input className="form-inp" type="date" max={today} value={date} onChange={(e) => e.target.value && setDate(e.target.value)} style={{ maxWidth: 170 }} />
        <button className="btn-ghost sm" onClick={() => setDate(addDays(date, 1))} disabled={date >= today}>▶</button>
        <b>{dayName(date)}</b>{date !== today && <button className="btn-ghost sm" onClick={() => setDate(today)}>Today</button>}
      </div>
      <div className="mt-kpis" style={{ gridTemplateColumns: "repeat(auto-fit,minmax(150px,1fr))" }}>
        <div className="mt-kpi green"><b>{sent.length} of {expected.length}</b><span>reports submitted</span></div>
        <div className="mt-kpi amber"><b>{stuck.length}</b><span>say they are stuck</span></div>
        <div className="mt-kpi blue"><b>{sum("tasks_done")}</b><span>tasks completed</span></div>
        <div className="mt-kpi rose"><b>{sum("tasks_overdue")}</b><span>tasks overdue (all open)</span></div>
      </div>
      {missing.length > 0 && <div className="mt-dup" style={{ marginTop: 10 }}>⏳ No report yet: {missing.map((r) => r.full_name).join(", ")}</div>}
      {stuck.length > 0 && (
        <div className="ipanel"><div className="ipanel-head"><div><h3>🆘 Stuck or need help</h3></div></div>
          {stuck.map((r) => { const a = r.answers.find((x) => /stuck|help|problem/i.test(x.label)); return <div key={r.user_id} className="qc-row"><span className="qc-row-main"><b>{r.full_name}</b><small>{a.value}</small></span></div>; })}
        </div>)}
      <div className="ipanel">
        <div className="ipanel-head"><div><h3>Everyone</h3><p>Press a name to read the report. “Hub activity” is what the Hub saw them do that day, so it also works as a cross-check.</p></div></div>
        <div className="table-wrap"><table className="tbl dr-tbl">
          <thead><tr><th>Name</th><th>Report</th><th>Hub activity</th><th>Open tasks</th><th>Last 7 days</th><th title="Working days in a row">Streak</th><th></th></tr></thead>
          <tbody>
            {rows.map((r) => {
              const isExp = r.role !== "owner" || r.submitted_at; const activity = [r.tasks_done && `${r.tasks_done} task${r.tasks_done > 1 ? "s" : ""} done`, r.qc_entries && `${r.qc_entries} QC`, r.batches_entered && `${r.batches_entered} batch${r.batches_entered > 1 ? "es" : ""}`].filter(Boolean).join(" · ");
              return (
                <Fragment key={r.user_id}>
                  <tr className="qc-tr" onClick={() => setOpen(open === r.user_id ? null : r.user_id)}>
                    <td><b>{r.full_name}</b>{r.role === "owner" && <small className="qc-sub"> owner</small>}</td>
                    <td>{r.submitted_at ? <span className="qc-pill" style={{ background: "#16a34a" }}>✓ {new Date(r.submitted_at).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}</span> : isExp ? <span className="qc-pill" style={{ background: "#d97706" }}>Not yet</span> : <span className="small-muted">—</span>}</td>
                    <td>{activity || <span className="small-muted">{r.other_actions ? `${r.other_actions} other action${r.other_actions > 1 ? "s" : ""}` : "none seen"}</span>}</td>
                    <td>{r.tasks_open}{r.tasks_overdue > 0 && <span className="due-over"> · {r.tasks_overdue} overdue</span>}</td>
                    <td className="nowrap">{last7.map((d) => <span key={d} title={shortDay(d)} className={`dr-dot ${week[r.user_id]?.has(d) ? "on" : ""}`} />)}</td>
                    <td className="nowrap">{streaks[r.user_id]?.streak > 0 ? <b>🔥 {streaks[r.user_id].streak}</b> : <span className="small-muted">0</span>}{streaks[r.user_id]?.missed_7 > 0 && <div className="small-muted" style={{ fontSize: 11 }}>{streaks[r.user_id].missed_7} missed in 7 days</div>}</td>
                    <td className="nowrap" onClick={(e) => e.stopPropagation()}>
                      {r.submitted_at ? <button className="btn-ghost sm" onClick={() => { setThank(r); setMsg(""); }}>👏 Appreciate</button>
                        : isExp && !exempt.has(r.user_id) ? <button className="btn-ghost sm" onClick={() => remind(r)}>🔔 Remind</button> : null}
                      {r.role !== "owner" && <button className="link-btn" style={{ marginLeft: 6, fontSize: 12 }} onClick={() => toggleExempt(r)}>{exempt.has(r.user_id) ? "Expect reports" : "Not required"}</button>}
                    </td>
                  </tr>
                  {open === r.user_id && <tr><td colSpan={7}>{r.submitted_at ? <Answers answers={r.answers} /> : <div className="small-muted">No report for this day.</div>}</td></tr>}
                </Fragment>);
            })}
          </tbody></table></div>
      </div>
      <NoticesSent />
      {thank && <Modal title={`Appreciate ${thank.full_name}`} onClose={() => setThank(null)} actions={<><button className="btn-ghost" onClick={() => setThank(null)}>Cancel</button><button className="btn-primary" onClick={sendThanks}>Send 👏</button></>}>
        <p className="modal-text">They get a notice in their bell with your message.</p>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 8 }}>{PRESETS.map(([en, hi]) => <button key={en} type="button" className="btn-ghost sm" onClick={() => setMsg(`${en} / ${hi}`)}>{en}</button>)}</div>
        <Field label="Your message (optional)"><textarea className="form-inp" rows={2} value={msg} onChange={(e) => setMsg(e.target.value)} placeholder="Thank you!" /></Field>
      </Modal>}
      <div className="small-muted" style={{ marginTop: 6 }}>Owners are listed but not expected to write a report. Work done outside the Hub (on the floor, on paper) does not show under Hub activity.</div>
    </>
  );
}

// ── format (owners) ──────────────────────────────────────────────────────
function Format({ fields, reload }) {
  const [edit, setEdit] = useState(null);
  const [ask, dialog] = useConfirm();
  const move = async (f, dir) => {
    const list = fields.slice().sort((a, b) => a.position - b.position); const i = list.findIndex((x) => x.id === f.id); const j = i + dir;
    if (j < 0 || j >= list.length) return;
    const a = list[i], b = list[j];
    await supabase.from("hub_report_fields").update({ position: b.position === a.position ? b.position + dir : b.position }).eq("id", a.id);
    await supabase.from("hub_report_fields").update({ position: a.position }).eq("id", b.id);
    reload();
  };
  const toggle = async (f) => { const r = await run(supabase.from("hub_report_fields").update({ active: !f.active }).eq("id", f.id), f.active ? "Question hidden" : "Question back in the report"); if (r.ok) reload(); };
  const remove = async (f) => {
    if (!(await ask({ title: "Delete this question?", body: `“${f.label}” will no longer be asked. Reports already written keep their answers. Hiding is gentler: you can bring it back.`, okText: "Delete", danger: true }))) return;
    const r = await run(supabase.from("hub_report_fields").delete().eq("id", f.id), "Deleted"); if (r.ok) reload();
  };
  const sorted = fields.slice().sort((a, b) => a.position - b.position);
  return (
    <div className="ipanel">
      <div className="ipanel-head"><div><h3>⚙️ Questions in the daily report</h3><p>This is what everyone sees on the Daily Report screen. Changes apply from the next time someone opens it. Old reports keep the wording they were written with.</p></div>
        <button className="btn-primary sm" onClick={() => setEdit({})}>＋ Add a question</button></div>
      {sorted.map((f, i) => (
        <div key={f.id} className={`qc-row ${f.active ? "" : "row-off"}`}>
          <span className="qc-row-main"><b>{i + 1}. {f.label}{f.required ? " *" : ""}</b><small>{KINDS[f.kind]}{f.kind === "choice" ? `: ${(f.options || []).join(", ")}` : ""}{f.hint ? ` · ${f.hint}` : ""}{f.active ? "" : " · hidden"}</small></span>
          <button className="icon-btn" onClick={() => move(f, -1)} disabled={i === 0} title="Move up">↑</button>
          <button className="icon-btn" onClick={() => move(f, 1)} disabled={i === sorted.length - 1} title="Move down">↓</button>
          <button className="btn-ghost sm" onClick={() => setEdit(f)}>Edit</button>
          <button className="btn-ghost sm" onClick={() => toggle(f)}>{f.active ? "Hide" : "Show"}</button>
          <button className="btn-ghost sm" onClick={() => remove(f)}>Delete</button>
        </div>))}
      {sorted.length === 0 && <Empty>No questions. Add one to start.</Empty>}
      <div className="small-muted" style={{ marginTop: 8 }}>* means the person must answer it before submitting.</div>
      {edit && <FieldForm f={edit} count={fields.length} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); reload(); }} />}
      {dialog}
    </div>
  );
}

function FieldForm({ f, count, onClose, onSaved }) {
  const isNew = !f.id;
  const [v, setV] = useState({ label: f.label || "", hint: f.hint || "", kind: f.kind || "long", options: (f.options || []).join(", "), required: !!f.required });
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!v.label.trim()) { toast("Write the question.", "err"); return; }
    const options = v.kind === "choice" ? v.options.split(",").map((x) => x.trim()).filter(Boolean) : [];
    if (v.kind === "choice" && options.length < 2) { toast("Give at least two choices, separated by commas.", "err"); return; }
    setBusy(true);
    const row = { label: v.label.trim(), hint: v.hint.trim() || null, kind: v.kind, options, required: v.required };
    const r = isNew ? await run(supabase.from("hub_report_fields").insert({ ...row, position: (count + 1) * 10 }), "Question added") : await run(supabase.from("hub_report_fields").update(row).eq("id", f.id), "Saved");
    setBusy(false); if (r.ok) onSaved();
  };
  return (
    <Modal title={isNew ? "New question" : "Edit question"} onClose={onClose}
      actions={<><button className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" onClick={save} disabled={busy}>{busy ? "Saving…" : "Save"}</button></>}>
      <Field label="Question"><input className="form-inp" value={v.label} onChange={(e) => setV({ ...v, label: e.target.value })} placeholder="For example: Any sample or material pending with you?" /></Field>
      <Field label="Help text (optional)" hint="Shown under the question, in small grey letters."><input className="form-inp" value={v.hint} onChange={(e) => setV({ ...v, hint: e.target.value })} /></Field>
      <Field label="Type of answer"><select className="form-inp" value={v.kind} onChange={(e) => setV({ ...v, kind: e.target.value })}>{Object.entries(KINDS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
      {v.kind === "choice" && <Field label="Choices" hint="Separate with commas, for example: Good, Average, Poor"><input className="form-inp" value={v.options} onChange={(e) => setV({ ...v, options: e.target.value })} /></Field>}
      <label className="chk"><input type="checkbox" checked={v.required} onChange={(e) => setV({ ...v, required: e.target.checked })} /> The person must answer this before submitting</label>
    </Modal>
  );
}
