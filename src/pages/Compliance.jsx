import { useEffect, useMemo, useState } from "react";
import { supabase } from "../supabase";
import { useData, run, toast } from "../lib/data";
import { daysUntil, fmtDate, todayISO, addDaysISO } from "../lib/dates";
import { Empty, SearchBox, Modal, Field } from "../components/ui";
import { Pill } from "./ipr/shared";
import {
  STATUS, isOpen, tone, dueBadge, personName, regenerate, exportCsv, applicability,
  DEPTS, deptStyle, firmColor, FirmBadge, DeptChip, GO_LIVE, isBacklog, ruleText,
} from "./compliance/common";
import { groupItems, sectionsOf, mostUrgent } from "../lib/complianceGroups";
import { parseIcs, expandEvents } from "../lib/ics";
import ItemModal from "./compliance/ItemModal";
import Licences from "./compliance/Licences";
import Library from "./compliance/Library";
import Firms from "./compliance/Firms";
import Checklists from "./compliance/Checklists";
import Passport from "./compliance/Passport";
import CompSearch from "./compliance/CompSearch";
import RegWatch from "./compliance/RegWatch";

const VIEWS = [
  ["dash", "📊 Dashboard"], ["chk", "✅ Checklists"], ["due", "📋 Due list"], ["cal", "🗓️ Calendar"], ["reg", "📰 Regulatory watch"], ["lic", "📜 Licences"], ["pass", "🛂 Firm passport"], ["lib", "📚 Library"], ["firms", "⚙️ Settings & emails", true],
];
const BLANK = { firm: "all", dept: "all", show: "open", mine: false, q: "" };

export default function Compliance() {
  const d = useData();
  const staff = d.isStaff;                          // employees only get their own items (Due list and Calendar)
  const [view, setView] = useState(d.isStaff ? "dash" : "due");
  const [filter, setFilter] = useState(BLANK);
  const [open, setOpen] = useState(null);
  const [adding, setAdding] = useState(false);
  const [openLic, setOpenLic] = useState(null);   // {id, n}: open a licence from search
  const [chkStart, setChkStart] = useState(null);  // {firm, dept, n}: open a checklist from search
  const loading = d.cmpItems.loading || d.cmpLib.loading || d.cmpFirms.loading;
  const goDue = (patch) => { setFilter({ ...BLANK, ...patch }); setView("due"); };
  const openItem = open && d.cmpItems.rows.find((i) => i.id === open.id);
  const [regNew, setRegNew] = useState(0);   // notices to review that are rated high (owners and managers)
  useEffect(() => {
    if (!d.isStaff) return;
    supabase.from("hub_reg_updates").select("id", { count: "exact", head: true }).eq("status", "new").eq("relevance", "high").then(({ count }) => setRegNew(count || 0));
  }, [d.isStaff, view]);

  return (
    <div className="ipr cmp">
      <div className="cmp-hero">
        <div>
          <div className="cmp-hero-title">🛡️ Compliance Tracker</div>
          <div className="cmp-hero-sub">Every filing, renewal and check for all four Velite firms — one place, nothing missed.</div>
          <div className="cmp-hero-firms">{d.cmpFirms.rows.map((f) => <span key={f.id} className="cmp-hero-firm" style={{ borderColor: firmColor(f.id) }}><FirmBadge id={f.id} /> {f.name}</span>)}</div>
        </div>
        <div className="cmp-hero-actions">
          {staff && <button className="cmp-btn-add" onClick={() => setAdding(true)}>＋ Add an item</button>}
          {d.isOwner && <button className="cmp-btn-light" onClick={async () => { await regenerate(); d.cmpItems.reload(); }}>↻ Refresh due dates</button>}
        </div>
      </div>
      {staff && <CompSearch onOpenItem={setOpen}
        onOpenLicence={(id) => { setOpenLic({ id, n: Date.now() }); setView("lic"); }}
        onOpenChecklist={(sel) => { setChkStart({ ...sel, n: Date.now() }); setView("chk"); }} />}
      <div className="cmp-tabs">
        {VIEWS.filter((v) => (!v[2] || d.isOwner) && (staff || v[0] === "due" || v[0] === "cal")).map(([k, l]) => <button key={k} className={view === k ? "on" : ""} onClick={() => setView(k)}>{k === "reg" && regNew > 0 ? `${l} (${regNew} new)` : l}</button>)}
      </div>
      {loading ? <div className="loading">Loading…</div> : <>
        {view === "dash" && <Dashboard goDue={goDue} onOpen={setOpen} goView={setView} />}
        {view === "chk" && <Checklists key={chkStart ? `c${chkStart.n}` : "c"} start={chkStart && chkStart.dept ? { firm: chkStart.firm, dept: chkStart.dept } : null} onOpenItem={setOpen} />}
        {view === "due" && <DueList filter={filter} setFilter={setFilter} onOpen={setOpen} />}
        {view === "cal" && <Calendar onOpen={setOpen} />}
        {view === "lic" && <Licences key={openLic ? `l${openLic.n}` : "l"} openId={openLic?.id} />}
        {view === "pass" && <Passport />}
        {view === "reg" && staff && <RegWatch />}
        {view === "lib" && <Library />}
        {view === "firms" && d.isOwner && <Firms />}
      </>}
      {openItem && <ItemModal item={openItem} quick={open.quick} onClose={() => setOpen(null)} />}
      {adding && <AddItemModal onClose={() => setAdding(false)} />}
    </div>
  );
}

const libOf = (d, code) => d.cmpLib.rows.find((l) => l.code === code);

function Row({ i, onOpen, select }) {
  const d = useData();
  const lib = libOf(d, i.code);
  const b = dueBadge(i); const st = STATUS[i.status];
  return (
    <div className={`cmp-row ${tone(i)}`} onClick={() => onOpen({ id: i.id })}>
      {select && <input type="checkbox" className="cmp-sel" checked={select.has(i.id)} onClick={(e) => e.stopPropagation()} onChange={() => select.toggle(i.id)} />}
      <span className="cmp-icon" style={{ background: deptStyle(lib?.dept).c + "18" }} title={lib?.dept}>{deptStyle(lib?.dept).icon}</span>
      <span className={`due ${b.cls} cmp-due`}>{b.text}</span>
      <FirmBadge id={i.firm_id} />
      <span className="cmp-title"><b>{lib?.title || i.code}</b> <span className="small-muted">· {i.period_label}</span></span>
      <span className="small-muted cmp-who">{personName(d.profiles, i.owner_id) || ""}</span>
      <Pill tone={st.tone}>{st.label}</Pill>
      {isOpen(i) && <button className="cmp-quick" title="Mark as done" onClick={(e) => { e.stopPropagation(); onOpen({ id: i.id, quick: true }); }}>✓ Done</button>}
    </div>
  );
}

// One line per compliance: the firms are small tags (green done, red late, amber soon, grey open); click a tag to open that firm's item.
function GroupRow({ g, onOpen, libs, compact }) {
  const [more, setMore] = useState(false);
  const [bulk, setBulk] = useState(false);
  const lib = libs[g.code] || {};
  const first = g.items.find(isOpen) || g.items[0];
  const b = dueBadge(first);
  return (
    <div className={`cmp-grp ${g.tone}`}>
      <div className="cmp-grp-h" onClick={() => setMore(!more)}>
        <span className="cmp-icon" style={{ background: deptStyle(lib.dept).c + "18" }} title={lib.dept}>{deptStyle(lib.dept).icon}</span>
        <span className={`due ${b.cls} cmp-due`}>{g.open ? b.text : fmtDate(g.due)}</span>
        <span className="cmp-title"><b>{g.title}</b> <span className="small-muted">· {g.period}</span></span>
        <span className="cmp-chips">{g.items.map((i, k) => (
          <button key={i.id} className={`cmp-chip ${g.states[k]}`} title={`${i.firm_id}: ${STATUS[i.status].label}`} onClick={(e) => { e.stopPropagation(); onOpen({ id: i.id }); }}>{i.firm_id}{g.states[k] === "done" ? " ✓" : ""}</button>))}</span>
        <span className="small-muted cmp-count">{g.done}/{g.items.length} done</span>
        {g.open > 0 && <button className="cmp-quick" title={g.open > 1 ? "Mark this done for several firms at once" : "Mark as done"} onClick={(e) => { e.stopPropagation(); setBulk(true); }}>{g.open > 1 ? `✓ Done for all ${g.open}` : "✓ Done"}</button>}
        {!compact && <span className="cmp-chev">{more ? "▾" : "▸"}</span>}
      </div>
      {bulk && <BulkDone g={g} title={lib.title || g.code} onClose={() => setBulk(false)} />}
      {more && !compact && g.items.map((i) => <Row key={i.id} i={i} onOpen={onOpen} />)}
    </div>
  );
}

// Mark one compliance done for several firms with one acknowledgement / proof. Items with a licence cycle are left out (they need their next due date).
function BulkDone({ g, title, onClose }) {
  const { cmpItems, cmpFirms } = useData();
  const todo = g.items.filter(isOpen);
  const skipped = todo.filter((i) => i.licence_id);
  const doable = todo.filter((i) => !i.licence_id);
  const [pick, setPick] = useState(() => new Set(doable.map((i) => i.id)));
  const [f, setF] = useState({ filed_on: todayISO(), ref_no: "", proof_link: "", notes: "" });
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const save = async () => {
    if (!pick.size) return toast("Tick at least one firm.", "err");
    if (!f.ref_no.trim() && !f.proof_link.trim()) return toast("Add the acknowledgement / reference number or a proof link.", "err");
    setBusy(true);
    const r = await run(supabase.from("hub_cmp_items").update({ status: "filed", filed_on: f.filed_on || null, ref_no: f.ref_no.trim() || null, proof_link: f.proof_link.trim() || null, notes: f.notes.trim() || null }).in("id", [...pick]), `Marked done for ${pick.size} firm${pick.size === 1 ? "" : "s"}`);
    setBusy(false);
    if (r.ok) { cmpItems.reload(); onClose(); }
  };
  const firmName = (id) => cmpFirms.rows.find((x) => x.id === id)?.name || id;
  return (
    <Modal title={`Done: ${title}`} onClose={onClose} actions={<><button className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy} onClick={save}>{busy ? "Saving…" : `Mark done (${pick.size})`}</button></>}>
      <div className="small-muted" style={{ marginBottom: 8 }}>{g.period} · due {fmtDate(g.due)}. It goes to "Filed – to check" for each firm ticked, the same as marking each one done.</div>
      <Field label="Firms">
        {doable.map((i) => (
          <label key={i.id} style={{ display: "flex", gap: 8, alignItems: "center", padding: "3px 0" }}>
            <input type="checkbox" checked={pick.has(i.id)} onChange={() => { const n = new Set(pick); n.has(i.id) ? n.delete(i.id) : n.add(i.id); setPick(n); }} />
            <FirmBadge id={i.firm_id} /> {firmName(i.firm_id)}</label>))}
        {skipped.length > 0 && <div className="form-hint">Not included: {skipped.map((i) => i.firm_id).join(", ")} (licence renewals: open each one to set the next due date).</div>}
      </Field>
      <div className="cmp-form">
        <Field label="Done on"><input className="inp" type="date" value={f.filed_on} onChange={set("filed_on")} /></Field>
        <Field label="Acknowledgement / ARN / challan no."><input className="inp" value={f.ref_no} onChange={set("ref_no")} /></Field>
        <Field label="Proof link (Google Drive etc.)"><input className="inp" placeholder="https://drive.google.com/…" value={f.proof_link} onChange={set("proof_link")} /></Field>
      </div>
      <Field label="Notes"><textarea className="inp" rows={2} value={f.notes} onChange={set("notes")} /></Field>
    </Modal>
  );
}

function Ring({ pct, color, label }) {
  const r = 34, c = 2 * Math.PI * r;
  return (
    <svg width="92" height="92" viewBox="0 0 92 92" className="cmp-ring">
      <circle cx="46" cy="46" r={r} fill="none" stroke="rgba(255,255,255,0.25)" strokeWidth="9" />
      <circle cx="46" cy="46" r={r} fill="none" stroke={color} strokeWidth="9" strokeLinecap="round"
        strokeDasharray={`${(pct / 100) * c} ${c}`} transform="rotate(-90 46 46)" />
      <text x="46" y="51" textAnchor="middle" fontSize="19" fontWeight="700" fill="#fff">{label}</text>
    </svg>
  );
}

function Dashboard({ goDue, onOpen, goView }) {
  const d = useData();
  const items = d.cmpItems.rows.filter((i) => !i.deleted_at);
  const open = items.filter(isOpen);
  const n = (i) => daysUntil(i.due_date);
  const preLive = open.filter(isBacklog);
  const over = open.filter((i) => n(i) < 0 && !isBacklog(i));
  const wk = open.filter((i) => n(i) >= 0 && n(i) <= 7);
  const mo = open.filter((i) => n(i) >= 0 && n(i) <= 30);
  const toCheck = items.filter((i) => i.status === "filed");
  const firms = d.cmpFirms.rows;
  const deptOf = (code) => libOf(d, code)?.dept;
  const depts = Object.keys(DEPTS).filter((x) => d.cmpLib.rows.some((l) => l.dept === x));

  // on-time score: items due since go-live (up to today) that were done by the due date
  const pastDue = items.filter((i) => !isBacklog(i) && n(i) < 0 && i.status !== "na");
  const onTime = pastDue.filter((i) => (i.status === "filed" || i.status === "verified") && i.filed_on && i.filed_on <= i.due_date).length;
  const score = pastDue.length ? Math.round((onTime / pastDue.length) * 100) : 100;
  const scoreColor = score >= 90 ? "#4ade80" : score >= 70 ? "#fbbf24" : "#f87171";

  const missing = [];
  for (const f of firms) for (const l of d.cmpLib.rows.filter((x) => x.rule?.t === "licence" && x.active)) {
    if (!applicability(f, l, d.cmpAssign.rows).applies) continue;
    if (!d.cmpLic.rows.some((x) => !x.deleted_at && x.firm_id === f.id && x.code === l.code)) missing.push({ f, l });
  }
  const unassigned = open.filter((i) => !i.owner_id && n(i) <= 30 && n(i) >= 0).length;
  const assumed = firms.filter((f) => !f.flags?.confirmed);
  const risks = open.filter((i) => libOf(d, i.code)?.risk === "H" && n(i) >= 0 && n(i) <= 45).slice(0, 8);

  // workload: next 6 months, stacked by department
  const months = [...Array(6)].map((_, k) => { const t = new Date(todayISO()); t.setUTCDate(1); t.setUTCMonth(t.getUTCMonth() + k); return t.toISOString().slice(0, 7); });
  const load = months.map((m) => { const by = {}; for (const i of open) if (i.due_date.startsWith(m)) { const dp = deptOf(i.code); by[dp] = (by[dp] || 0) + 1; } return by; });
  const maxLoad = Math.max(1, ...load.map((b) => Object.values(b).reduce((a, x) => a + x, 0)));

  // this week strip
  const days7 = [...Array(7)].map((_, k) => addDaysISO(todayISO(), k));

  return (
    <>
      {d.isOwner && preLive.length > 0 && (
        <div className="cmp-catch">
          <div><b>🧹 Catch-up: {preLive.length} items fell due before the tracker started (8 Nov).</b><br />
            Most were probably done already. Tick the ones that were done and press “Mark as already done”; anything left is a real gap to fix.</div>
          <button className="cmp-btn-add" onClick={() => goDue({ show: "prelive" })}>Review now →</button>
        </div>
      )}
      {d.isOwner && assumed.length > 0 && (
        <div className="cmp-alert">⚠️ Firm settings for <b>{assumed.map((f) => f.id).join(", ")}</b> are not yet confirmed — <button className="link-btn strong" onClick={() => goView("firms")}>check them</button> so only the right compliances appear.</div>
      )}

      <div className="cmp-kpis">
        <div className="cmp-kpi score"><Ring pct={score} color={scoreColor} label={`${score}%`} /><div><span>On-time score</span><small>{pastDue.length ? `${onTime} of ${pastDue.length} done on time since 8 Nov` : "Starts counting from 8 Nov"}</small></div></div>
        <div className="cmp-kpi red" onClick={() => goDue({ show: "overdue" })}><span>Overdue</span><strong>{over.length}</strong><small>after go-live</small></div>
        <div className="cmp-kpi amber" onClick={() => goDue({ show: "7" })}><span>Due in 7 days</span><strong>{wk.length}</strong><small>act now</small></div>
        <div className="cmp-kpi blue" onClick={() => goDue({ show: "30" })}><span>Due in 30 days</span><strong>{mo.length}</strong><small>{unassigned} with no one responsible</small></div>
        <div className="cmp-kpi teal" onClick={() => goDue({ show: "filed" })}><span>Filed – to check</span><strong>{toCheck.length}</strong><small>waiting for checker</small></div>
      </div>

      <div className="ipanel">
        <div className="ipanel-head"><div><h3>📆 This week</h3><p>What falls due each day for the next 7 days.</p></div></div>
        <div className="cmp-week">{days7.map((day, k) => {
          const list = open.filter((i) => i.due_date === day);
          return (
            <div key={day} className={`cmp-day ${k === 0 ? "today" : ""}`}>
              <div className="cmp-day-h">{k === 0 ? "Today" : new Date(day).toLocaleDateString("en-IN", { weekday: "short", timeZone: "UTC" })}<span>{fmtDate(day).slice(0, 6)}</span></div>
              {list.length === 0 && <div className="cmp-day-free">free</div>}
              {list.slice(0, 4).map((i) => { const l = libOf(d, i.code); return (
                <div key={i.id} className="cmp-day-item" style={{ borderLeftColor: deptStyle(l?.dept).c }} onClick={() => onOpen({ id: i.id })}>
                  <b style={{ color: firmColor(i.firm_id) }}>{i.firm_id}</b> {l?.title}</div>); })}
              {list.length > 4 && <div className="cmp-day-free" onClick={() => goDue({ show: "7" })}>+{list.length - 4} more</div>}
            </div>);
        })}</div>
      </div>

      <div className="cmp-two">
        <div className="ipanel">
          <div className="ipanel-head"><div><h3>🔥 High-risk items in the next 45 days</h3><p>Missing these costs the most (licence loss, prosecution, heavy fees).</p></div></div>
          {risks.length === 0 ? <Empty>No high-risk items coming up. 👍</Empty> : risks.map((i) => <Row key={i.id} i={i} onOpen={onOpen} />)}
        </div>
        <div className="ipanel">
          <div className="ipanel-head"><div><h3>📈 Workload — next 6 months</h3><p>Open items per month, coloured by department. Plan staff and CA time early.</p></div></div>
          <div className="cmp-bars">{months.map((m, k) => {
            const by = load[k]; const tot = Object.values(by).reduce((a, x) => a + x, 0);
            return (
              <div key={m} className="cmp-bar-col">
                <div className="cmp-bar-n">{tot}</div>
                <div className="cmp-bar" style={{ height: `${(tot / maxLoad) * 150}px` }}>
                  {Object.entries(by).map(([dp, c]) => <div key={dp} title={`${dp}: ${c}`} style={{ flex: c, background: deptStyle(dp).c }} />)}
                </div>
                <div className="cmp-bar-m">{new Date(m + "-01").toLocaleDateString("en-IN", { month: "short", timeZone: "UTC" })}</div>
              </div>);
          })}</div>
          <div className="cmp-legend">{depts.map((x) => <span key={x}><i style={{ background: deptStyle(x).c }} />{deptStyle(x).icon} {x}</span>)}</div>
        </div>
      </div>

      <div className="ipanel">
        <div className="ipanel-head"><div><h3>🩺 Health by firm and department</h3><p>🔴 overdue · 🟠 due within 7 days · 🟢 on track (number = open items in next 30 days). Click a box.</p></div></div>
        <div className="table-wrap">
          <table className="tbl cmp-grid">
            <thead><tr><th>Department</th>{firms.map((f) => <th key={f.id} title={f.name}><FirmBadge id={f.id} /></th>)}</tr></thead>
            <tbody>{depts.map((dep) => (
              <tr key={dep}><td><DeptChip dept={dep} /></td>{firms.map((f) => {
                const mine = open.filter((i) => i.firm_id === f.id && deptOf(i.code) === dep && !isBacklog(i));
                const o = mine.filter((i) => n(i) < 0).length;
                const a = mine.filter((i) => n(i) >= 0 && n(i) <= 7).length;
                const m = mine.filter((i) => n(i) >= 0 && n(i) <= 30).length;
                const any = d.cmpLib.rows.some((l) => l.dept === dep && applicability(f, l, d.cmpAssign.rows).applies);
                return <td key={f.id}>{any ? <button className={`cmp-cell ${o ? "red" : a ? "amber" : "green"}`} onClick={() => goDue({ firm: f.id, dept: dep, show: o ? "overdue" : "30" })}>{o ? `${o} late` : m || "✓"}</button> : <span className="small-muted">—</span>}</td>;
              })}</tr>
            ))}</tbody>
          </table>
        </div>
      </div>

      <div className="ipanel">
        <div className="ipanel-head"><div><h3>📜 Licences not yet in the register ({missing.length})</h3><p>These renewals cannot be reminded until you enter the licence with its next due date.</p></div>
          <button className="cmp-btn-add" onClick={() => goView("lic")}>Add licences →</button></div>
        {missing.length === 0 ? <Empty>All licence renewals are tracked. 🎉</Empty> : (
          <div className="cmp-missing">{missing.map(({ f, l }) => (
            <div key={f.id + l.code} className="cmp-miss" style={{ borderLeftColor: deptStyle(l.dept).c }}>
              <FirmBadge id={f.id} /> <span className="cmp-miss-t">{deptStyle(l.dept).icon} {l.title}</span>{l.risk === "H" && <Pill tone="red">High risk</Pill>}</div>
          ))}</div>
        )}
      </div>
    </>
  );
}

function DueList({ filter, setFilter, onOpen }) {
  const d = useData();
  const set = (k, v) => setFilter({ ...filter, [k]: v });
  const [sel, setSel] = useState(new Set());
  const [mode, setMode] = useState("grouped");          // grouped = one line per compliance, all firms together
  const [folds, setFolds] = useState({});               // month key -> opened (true) / closed (false); unset = default
  const libBy = useMemo(() => Object.fromEntries(d.cmpLib.rows.map((l) => [l.code, l])), [d.cmpLib.rows]);
  const q = filter.q.trim().toLowerCase();
  const rows = d.cmpItems.rows.filter((i) => {
    if (i.deleted_at) return false;
    if (filter.firm !== "all" && i.firm_id !== filter.firm) return false;
    if (filter.dept !== "all" && libBy[i.code]?.dept !== filter.dept) return false;
    if (filter.mine && i.owner_id !== d.me.id && i.checker_id !== d.me.id) return false;
    const n = daysUntil(i.due_date);
    switch (filter.show) {
      case "open": if (!isOpen(i)) return false; break;
      case "prelive": if (!isOpen(i) || !isBacklog(i)) return false; break;
      case "overdue": if (!isOpen(i) || n >= 0 || isBacklog(i)) return false; break;
      case "overdue_all": if (!isOpen(i) || n >= 0) return false; break;
      case "7": if (!isOpen(i) || n > 7) return false; break;
      case "30": if (!isOpen(i) || n > 30) return false; break;
      case "noowner": if (!isOpen(i) || i.owner_id || isBacklog(i) || n > 30) return false; break;
      case "filed": if (i.status !== "filed") return false; break;
      case "done": if (!["filed", "verified", "na"].includes(i.status)) return false; break;
      default: break;
    }
    if (q) { const l = libBy[i.code]; if (!`${l?.title} ${l?.dept} ${l?.form} ${i.period_label} ${i.firm_id} ${i.ref_no || ""}`.toLowerCase().includes(q)) return false; }
    return true;
  });
  const groups = {};
  for (const i of rows) { const k = i.due_date.slice(0, 7); (groups[k] = groups[k] || []).push(i); }
  const selectable = d.isOwner && filter.show === "prelive";
  const grouped = mode === "grouped" && !selectable;
  const today = todayISO();
  const gopts = { today, goLive: GO_LIVE };
  const sections = useMemo(() => (grouped ? sectionsOf(groupItems(rows, libBy, gopts), today) : []), [grouped, rows, libBy, today]);
  const allItems = d.cmpItems.rows.filter((i) => !i.deleted_at);
  const openAll = allItems.filter(isOpen);
  const days = (i) => daysUntil(i.due_date);
  const stats = [
    ["overdue", "🔴", "Overdue", openAll.filter((i) => days(i) < 0 && !isBacklog(i)).length, "red"],
    ["7", "🟠", "Due in 7 days", openAll.filter((i) => days(i) >= 0 && days(i) <= 7).length, "amber"],
    ["filed", "🟢", "To check", allItems.filter((i) => i.status === "filed").length, "green"],
    ["noowner", "👤", "Nobody responsible", openAll.filter((i) => !i.owner_id && !isBacklog(i) && days(i) <= 30).length, "grey"],
  ];
  const urgent = useMemo(() => mostUrgent(groupItems(allItems, libBy, gopts), 5), [allItems, libBy, today]);
  const openSection = (sec) => (q ? true : folds[sec.key] ?? sec.open);
  const select = selectable ? { has: (id) => sel.has(id), toggle: (id) => { const s = new Set(sel); s.has(id) ? s.delete(id) : s.add(id); setSel(s); } } : null;

  const markDone = async () => {
    if (!sel.size) { toast("Tick the items that were already done.", "err"); return; }
    const r = await run(supabase.rpc("hub_cmp_mark_predone", { p_ids: [...sel] }));
    if (r.ok) { toast(`${r.data} item(s) marked as already done`); setSel(new Set()); d.cmpItems.reload(); }
  };
  const csv = () => exportCsv([["Firm", "Department", "Compliance", "Period", "Due date", "Status", "Responsible", "Checker", "Filed on", "Reference", "Proof link", "Law", "Form", "Portal"],
    ...rows.map((i) => { const l = libBy[i.code] || {}; return [i.firm_id, l.dept, l.title, i.period_label, i.due_date, STATUS[i.status].label, personName(d.profiles, i.owner_id), personName(d.profiles, i.checker_id), i.filed_on, i.ref_no, i.proof_link, l.law, l.form, l.portal]; })],
    `velite-compliance-${todayISO()}.csv`);

  return (
    <div className="ipanel">
      {!selectable && (
        <div className="cmp-today">
          <div className="cmp-today-cards">{stats.map(([k, ic, l, n, c]) => (
            <button key={k} className={`cmp-today-card ${c} ${filter.show === k ? "on" : ""}`} onClick={() => set("show", k)}><b>{n}</b><span>{ic} {l}</span></button>))}</div>
          {urgent.length > 0 && (
            <div className="cmp-urgent"><div className="cmp-urgent-h">Look at these first</div>
              {urgent.map((g) => <GroupRow key={g.key} g={g} onOpen={onOpen} libs={libBy} compact />)}</div>)}
        </div>)}
      <div className="cmp-quickfilters">
        {[["open", "All open"], ["overdue", "🔴 Overdue"], ["7", "🟠 Next 7 days"], ["30", "🔵 Next 30 days"], ["noowner", "👤 Nobody responsible"], ["filed", "🟢 To check"], ["done", "✅ Done"], ...(d.isOwner ? [["prelive", "🧹 Catch-up"]] : [])].map(([k, l]) => (
          <button key={k} className={`filter-btn ${filter.show === k ? "active" : ""}`} onClick={() => set("show", k)}>{l}</button>))}
        <button className={`filter-btn ${filter.mine ? "active" : ""}`} onClick={() => set("mine", !filter.mine)}>👤 Only mine</button>
        {!selectable && <span className="cmp-viewtoggle"><button className={`filter-btn ${grouped ? "active" : ""}`} onClick={() => setMode("grouped")}>By compliance</button><button className={`filter-btn ${!grouped ? "active" : ""}`} onClick={() => setMode("all")}>All items</button></span>}
      </div>
      <div className="filter-bar" style={{ margin: "8px 0 10px" }}>
        <select className="inp inp-filter" value={filter.firm} onChange={(e) => set("firm", e.target.value)}>
          <option value="all">All firms</option>{d.cmpFirms.rows.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select>
        <select className="inp inp-filter" value={filter.dept} onChange={(e) => set("dept", e.target.value)}>
          <option value="all">All departments</option>{Object.keys(DEPTS).map((x) => <option key={x} value={x}>{deptStyle(x).icon} {x}</option>)}</select>
        <SearchBox value={filter.q} onChange={(v) => set("q", v)} placeholder="Search e.g. GSTR, PF, licence…" />
        <button className="btn-ghost" onClick={csv}>⬇ Excel</button>
      </div>
      {selectable && (
        <div className="cmp-catch small">
          <span>Tick what was <b>already done</b> before 8 Nov, then press the button. {sel.size} ticked.</span>
          <span style={{ display: "flex", gap: 6 }}>
            <button className="btn-ghost" onClick={() => setSel(new Set(rows.map((r) => r.id)))}>Tick all</button>
            <button className="btn-ghost" onClick={() => setSel(new Set())}>Clear</button>
            <button className="cmp-btn-add" onClick={markDone}>✓ Mark as already done</button>
          </span>
        </div>
      )}
      <div className="small-muted" style={{ marginBottom: 8 }}>{grouped ? `${sections.reduce((n, x) => n + x.count, 0)} compliances (${rows.length} firm items)` : `${rows.length} item${rows.length === 1 ? "" : "s"}`}</div>
      {rows.length === 0 && <Empty>Nothing here. 🎉</Empty>}
      {grouped && sections.map((sec) => (
        <div key={sec.key} className="cmp-month">
          <div className={`cmp-month-h cmp-fold ${sec.backlog ? "old" : ""}`} onClick={() => setFolds({ ...folds, [sec.key]: !openSection(sec) })}>
            <span className="cmp-fold-t">{openSection(sec) ? "▾" : "▸"} {sec.backlog ? "Old items from before 8 Nov (catch-up)" : new Date(sec.month + "-01").toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" })}</span>
            <span>{sec.late > 0 && <em className="cmp-late">{sec.late} late</em>}{sec.count}</span></div>
          {openSection(sec) && sec.groups.map((g) => <GroupRow key={g.key} g={g} onOpen={onOpen} libs={libBy} />)}
        </div>))}
      {!grouped && Object.entries(groups).map(([k, list]) => (
        <div key={k} className="cmp-month">
          <div className="cmp-month-h">{new Date(k + "-01").toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" })} <span>{list.length}</span></div>
          {list.map((i) => <Row key={i.id} i={i} onOpen={onOpen} select={select} />)}
        </div>
      ))}
    </div>
  );
}

// Family-wealth dates (owners only): the feed is fetched by a server function that keeps its secret address; cached for 10 minutes.
let wealthCache = null;
async function loadWealth(force) {
  if (!force && wealthCache && Date.now() - wealthCache.t < 600000) return wealthCache.events;
  const { data, error } = await supabase.functions.invoke("wealth-feed", { method: "POST" });
  if (error) {
    let msg = error.message; try { const j = await error.context.json(); msg = j.error || msg; } catch { /* keep message */ }
    throw new Error(msg);
  }
  const events = parseIcs(data.ics); wealthCache = { t: Date.now(), events }; return events;
}

function Calendar({ onOpen }) {
  const d = useData();
  const [wealth, setWealth] = useState({ state: d.isOwner ? "loading" : "off", events: [], error: "" });
  const [showWealth, setShowWealth] = useState(() => { try { return localStorage.getItem("hub-cal-wealth") !== "0"; } catch { return true; } });
  useEffect(() => {
    if (!d.isOwner) return undefined; let live = true;
    loadWealth().then((events) => live && setWealth({ state: "ok", events, error: "" })).catch((e) => live && setWealth({ state: e.message === "not_connected" ? "none" : "error", events: [], error: e.message }));
    return () => { live = false; };
  }, [d.isOwner]);
  const toggleWealth = () => { const v = !showWealth; setShowWealth(v); try { localStorage.setItem("hub-cal-wealth", v ? "1" : "0"); } catch { /* optional */ } };
  const [ym, setYm] = useState(todayISO().slice(0, 7));
  const [firm, setFirm] = useState("all");
  const [y, m] = ym.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1, 1));
  const startPad = (first.getUTCDay() + 6) % 7; // Monday first
  const daysIn = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const cells = [...Array(startPad).fill(null), ...[...Array(daysIn)].map((_, k) => `${ym}-${String(k + 1).padStart(2, "0")}`)];
  const move = (k) => { const t = new Date(Date.UTC(y, m - 1 + k, 1)); setYm(t.toISOString().slice(0, 7)); };
  const items = d.cmpItems.rows.filter((i) => !i.deleted_at && i.due_date.startsWith(ym) && (firm === "all" || i.firm_id === firm));
  const today = todayISO();
  const wev = useMemo(() => (wealth.state === "ok" && showWealth ? expandEvents(wealth.events, `${ym}-01`, `${ym}-${String(daysIn).padStart(2, "0")}`) : []), [wealth, showWealth, ym, daysIn]);
  return (
    <div className="ipanel">
      <div className="cmp-cal-top">
        <button className="btn-ghost" onClick={() => move(-1)}>‹</button>
        <h3>{first.toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" })}</h3>
        <button className="btn-ghost" onClick={() => move(1)}>›</button>
        <button className="filter-btn" onClick={() => setYm(today.slice(0, 7))}>Today</button>
        <select className="inp inp-filter" value={firm} onChange={(e) => setFirm(e.target.value)}><option value="all">All firms</option>{d.cmpFirms.rows.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select>
        <span className="small-muted">{items.length} items · {items.filter(isOpen).length} open</span>
        {d.isOwner && wealth.state === "ok" && <button className={`filter-btn ${showWealth ? "active" : ""}`} onClick={toggleWealth} title="Dates from the family wealth app (owners only)">💎 Wealth dates{showWealth ? ` (${wev.length})` : ""}</button>}
      </div>
      {d.isOwner && wealth.state === "ok" && showWealth && (() => {
        const all = wealth.events.length; const next = expandEvents(wealth.events, today, addDaysISO(today, 400))[0];
        return <div className="small-muted" style={{ marginBottom: 8 }}>💎 Wealth calendar connected: {all} item{all === 1 ? "" : "s"} in the feed{wev.length === 0 ? ` · none in ${first.toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" })}` : ""}{next ? ` · next: ${fmtDate(next.date)} ${next.title}` : all ? " · none coming up" : ""}</div>;
      })()}
      {d.isOwner && wealth.state === "none" && <div className="rg-note grey" style={{ marginBottom: 8 }}>💎 The wealth calendar is not connected yet. Add the feed address as the secret <b>WEALTH_FEED_URL</b> in Supabase (Edge Functions → Secrets), then reload.</div>}
      {d.isOwner && wealth.state === "error" && <div className="rg-note amber" style={{ marginBottom: 8 }}>💎 Wealth dates could not be loaded: {wealth.error} <button className="btn-ghost sm" onClick={() => { setWealth({ state: "loading", events: [], error: "" }); loadWealth(true).then((events) => setWealth({ state: "ok", events, error: "" })).catch((e) => setWealth({ state: "error", events: [], error: e.message })); }}>Try again</button></div>}
      <div className="cmp-cal">
        {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((x) => <div key={x} className="cmp-cal-h">{x}</div>)}
        {cells.map((day, k) => {
          if (!day) return <div key={k} className="cmp-cal-c empty" />;
          const list = items.filter((i) => i.due_date === day);
          return (
            <div key={day} className={`cmp-cal-c ${day === today ? "today" : ""} ${day < today ? "past" : ""}`}>
              <div className="cmp-cal-d">{Number(day.slice(8))}</div>
              {list.slice(0, 4).map((i) => { const l = libOf(d, i.code); const done = !isOpen(i); return (
                <div key={i.id} className={`cmp-cal-i ${done ? "done" : tone(i)}`} style={{ borderLeftColor: deptStyle(l?.dept).c }} onClick={() => onOpen({ id: i.id })} title={`${i.firm_id} · ${l?.title}`}>
                  <b style={{ color: firmColor(i.firm_id) }}>{i.firm_id}</b> {done ? "✓ " : ""}{l?.title}</div>); })}
              {list.length > 4 && <div className="cmp-cal-more">+{list.length - 4} more</div>}
              {wev.filter((e) => e.date === day).slice(0, 3).map((e, n) => <div key={`${e.uid}${n}`} className="cmp-cal-w" title={`${e.title}${e.desc ? `\n${e.desc}` : ""}`}>💎 {e.title}</div>)}
            </div>);
        })}
      </div>
    </div>
  );
}

function AddItemModal({ onClose }) {
  const d = useData();
  const [firm, setFirm] = useState(d.cmpFirms.rows[0]?.id);
  const [code, setCode] = useState("GN01");
  const [label, setLabel] = useState("");
  const [due, setDue] = useState(addDaysISO(todayISO(), 7));
  const [busy, setBusy] = useState(false);
  const lib = libOf(d, code);
  const events = d.cmpLib.rows.filter((l) => l.active && l.rule?.t === "event");
  const others = d.cmpLib.rows.filter((l) => l.active && l.rule?.t !== "event");
  const save = async () => {
    if (!label.trim()) { toast("Write what it is about.", "err"); return; }
    setBusy(true);
    const a = d.cmpAssign.rows.find((x) => x.firm_id === firm && x.code === code);
    const r = await run(supabase.from("hub_cmp_items").insert({ firm_id: firm, code, period_key: `E:${Date.now()}`, period_label: label.trim(),
      due_date: due, manual: true, owner_id: a?.owner_id || null, checker_id: a?.checker_id || null }), "Item added");
    setBusy(false);
    if (r.ok) { d.cmpItems.reload(); onClose(); }
  };
  return (
    <Modal title="＋ Add a compliance item" onClose={onClose}
      actions={<><button className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy} onClick={save}>Add</button></>}>
      <p className="small-muted" style={{ marginBottom: 10 }}>Use this for a notice, an inspection reply, a new product, a staff change — anything that needs action by a date.</p>
      <Field label="Firm"><select className="inp" value={firm} onChange={(e) => setFirm(e.target.value)}>{d.cmpFirms.rows.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select></Field>
      <Field label="Type">
        <select className="inp" value={code} onChange={(e) => { setCode(e.target.value); const l = libOf(d, e.target.value); if (l?.rule?.t === "event" && l.rule.offset > 0) setDue(addDaysISO(todayISO(), l.rule.offset)); }}>
          <optgroup label="Happens when an event occurs">{events.map((l) => <option key={l.code} value={l.code}>{deptStyle(l.dept).icon} {l.title}</option>)}</optgroup>
          <optgroup label="Regular items (extra one-off)">{others.map((l) => <option key={l.code} value={l.code}>{deptStyle(l.dept).icon} {l.title}</option>)}</optgroup>
        </select>
        {lib && <div className="form-hint">{ruleText(lib.rule)}{lib.law && lib.law !== "—" ? ` · ${lib.law}` : ""}</div>}
      </Field>
      <Field label="What is it about?"><input className="inp" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. FDA letter dated 5 Nov – reply needed" /></Field>
      <Field label="Due date"><input className="inp" type="date" value={due} onChange={(e) => setDue(e.target.value)} /></Field>
    </Modal>
  );
}
