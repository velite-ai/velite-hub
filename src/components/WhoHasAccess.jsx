import { useEffect, useMemo, useState } from "react";
import { supabase } from "../supabase";
import { useData } from "../lib/data";
import { Empty, Modal, SearchBox } from "./ui";
import { downloadCsv } from "../lib/csv";
import { OPEN_TO_ALL, accessCsv, accessList } from "../lib/whoHasAccess";

const useList = () => { const { profiles, cmpItems } = useData(); return useMemo(() => accessList(profiles.rows, cmpItems.rows), [profiles.rows, cmpItems.rows]); };
const Chip = ({ level }) => <span className={`ac-chip ${level === "full" ? "ac-on" : "ac-view"}`}>{level === "full" ? "Full" : "Part"}</span>;
const names = (l) => l.map((o) => o.name).join(", ");

// Owners only: one small line at the top of every app. Click it to see the names.
export function AccessLine({ tab, go }) {
  const l = useList(); const [open, setOpen] = useState(false);
  if (!l.owners.length) return null; // people are still loading
  const all = OPEN_TO_ALL[tab], a = l.apps.find((x) => x.k === tab);
  if (!all && !a) return null;
  const text = all ? "everyone with a Hub login" : !a.full.length && !a.part.length ? "owners only" : [a.full.length && `${a.full.length} full`, a.part.length && `${a.part.length} part`].filter(Boolean).join(" · ");
  const Group = ({ level, rows }) => <div style={{ marginTop: 12 }}><b>{level === "full" ? "Full access" : "Part access"} ({rows.length})</b>{rows.length === 0 ? <div className="small-muted">No one</div> : rows.map((r) => <div key={r.id} style={{ padding: "5px 0", borderBottom: "1px solid #eef2f7" }}><b style={{ fontWeight: 600 }}>{r.name}</b>{r.note && <span className="small-muted"> · {r.note}</span>}</div>)}</div>;
  return <div className="acc-line">
    <button type="button" className="acc-btn" onClick={() => setOpen(true)} title="Only the owners see this">👥 Access: <b>{text}</b></button>
    {open && <Modal title={`Who has access: ${all || a.name}`} onClose={() => setOpen(false)} actions={<><button className="btn-ghost" onClick={() => { setOpen(false); go("admin", "access"); }}>See all apps</button><button className="btn-primary" onClick={() => setOpen(false)}>Close</button></>}>
      <div className="small-muted">Owners ({names(l.owners)}) can open everything.</div>
      {all ? <div style={{ marginTop: 12 }}><b>Everyone with a Hub login ({l.team.length} besides the owners)</b><div>{names(l.team)}</div></div>
        : !a.full.length && !a.part.length ? <div style={{ marginTop: 12 }}><b>No one else can open this app.</b></div>
        : <><Group level="full" rows={a.full} /><Group level="part" rows={a.part} /></>}
      {a?.where && <div className="small-muted" style={{ marginTop: 12 }}>To change it: {a.where}</div>}
    </Modal>}
  </div>;
}

// Admin > Who has access: every app in one place, by app or by person
export default function WhoHasAccess() {
  const l = useList(); const [by, setBy] = useState("app"); const [q, setQ] = useState(""); const [fx, setFx] = useState(null);
  useEffect(() => { let live = true; supabase.from("formula_access").select("user_id").then(({ data, error }) => { if (live && !error) setFx(data || []); }); return () => { live = false; }; }, []);
  const hit = (...t) => { const s = t.join(" ").toLowerCase(); return q.toLowerCase().split(/\s+/).filter(Boolean).every((w) => s.includes(w)); };
  const apps = l.apps.filter((a) => hit(a.name, names(a.full), names(a.part))), people = l.people.filter((p) => hit(p.name, p.apps.map((x) => x.app).join(" ")));
  const everyone = [...l.owners, ...l.team];
  const People = ({ rows }) => rows.length ? rows.map((r) => <div key={r.id}><b style={{ fontWeight: 600 }}>{r.name}</b>{r.note && <span className="small-muted"> · {r.note}</span>}</div>) : <span className="small-muted">No one</span>;
  return <div className="admin-pad">
    <div style={{ background: "#ede9fe", borderRadius: 8, padding: "8px 12px", marginBottom: 10 }}><b>Owners, full access to every app:</b> {names(l.owners)}</div>
    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 10 }}>
      <div className="seg"><button className={by === "app" ? "on" : ""} onClick={() => setBy("app")}>By app</button><button className={by === "person" ? "on" : ""} onClick={() => setBy("person")}>By person</button></div>
      <SearchBox value={q} onChange={setQ} placeholder="App or person…" />
      <button className="btn-ghost sm" onClick={() => downloadCsv("Who has access.csv", [...accessCsv(l), ...(fx || []).map((f) => ["Third-Party formulas", everyone.find((p) => p.id === f.user_id)?.name || "Unknown", "Full", "Ingredient lists and calculations"])])}>⬇ Download for Excel</button>
    </div>
    <div className="table-wrap"><table className="tbl acc-tbl">
      {by === "app" ? <><thead><tr><th>App</th><th>Full access</th><th>Part access (which part)</th></tr></thead><tbody>
        {apps.map((a) => <tr key={a.k}><td><b>{a.name}</b></td>{!a.full.length && !a.part.length ? <td colSpan="2" className="small-muted">Owners only</td> : <><td><People rows={a.full} /></td><td><People rows={a.part} /></td></>}</tr>)}
        {fx && hit("Third-Party formulas") && <tr><td><b>Third-Party formulas</b><div className="small-muted">Even owners need this</div></td><td colSpan="2"><People rows={fx.map((f) => ({ id: f.user_id, name: everyone.find((p) => p.id === f.user_id)?.name || "Unknown" }))} /></td></tr>}
        {hit(...Object.values(OPEN_TO_ALL)) && <tr><td><b>{Object.values(OPEN_TO_ALL).join(", ")}</b></td><td colSpan="2">Everyone with a Hub login ({everyone.length} people)</td></tr>}
      </tbody></> : <><thead><tr><th>Person</th><th>Can open</th></tr></thead><tbody>
        {people.map((p) => <tr key={p.id}><td><b>{p.name}</b>{p.role !== "member" && <div className="small-muted">{p.role}</div>}</td><td>{p.apps.length ? p.apps.map((x) => <div key={x.k} style={{ marginBottom: 3 }}><Chip level={x.level} /> <b style={{ fontWeight: 600 }}>{x.app}</b>{x.note && <span className="small-muted"> · {x.note}</span>}</div>) : <span className="small-muted">Only {Object.values(OPEN_TO_ALL).join(", ")}</span>}</td></tr>)}
      </tbody></>}
    </table></div>
    {(by === "app" ? apps : people).length === 0 && <Empty>Nothing matches.</Empty>}
    <div className="small-muted" style={{ marginTop: 10 }}>This list only shows the access. Change it under Users; for Production, under Production → Access &amp; audit. People who are switched off or waiting for approval are not shown.</div>
  </div>;
}
