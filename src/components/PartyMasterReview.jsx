import { useEffect, useMemo, useState } from "react";
import { supabase } from "../supabase";
import { toast } from "../lib/data";

// Party master review (approvers). Records answers only: nothing here changes the Third-Party parties.
// 1. Match list: each name in the Third-Party master sheet that is not an exact match -> same as a Hub party / new / ignore.
// 2. Duplicates: groups of Hub parties that look like one firm -> which to keep.
const ACTIONS = [["same", "Same as a Hub party"], ["new", "New party"], ["ignore", "Ignore"]];
const Chip = ({ c, children }) => <span style={{ fontSize: 11, padding: "1px 8px", borderRadius: 10, background: c === "ok" ? "#dcfce7" : c === "warn" ? "#fef3c7" : "#e0e7ff", color: c === "ok" ? "#166534" : c === "warn" ? "#92400e" : "#3730a3", whiteSpace: "nowrap" }}>{children}</span>;

function MatchList({ rows, parties, reload, who }) {
  const [f, setF] = useState("open"); const [q, setQ] = useState(""); const [draft, setDraft] = useState({}); const [busy, setBusy] = useState(false);
  const nameOf = useMemo(() => Object.fromEntries(parties.map((p) => [p.id, p.name])), [parties]);
  const cur = (r) => draft[r.id] || { action: r.decision || r.proposed, party: (r.decision ? r.decision_party_id : r.proposed_party_id) || "" };
  const shown = rows.filter((r) => (f === "all" || (f === "open" ? !r.decision : f === "check" ? !r.decision && r.confidence === "check" : !!r.decision)) && (!q || r.sheet_name.toLowerCase().includes(q.toLowerCase()) || (nameOf[r.proposed_party_id] || "").toLowerCase().includes(q.toLowerCase())));
  const cnt = { open: rows.filter((r) => !r.decision).length, check: rows.filter((r) => !r.decision && r.confidence === "check").length, done: rows.filter((r) => r.decision).length };
  const save = async (list) => {
    setBusy(true);
    for (const r of list) {
      const c = cur(r); if (c.action === "same" && !c.party) { toast(`Choose the Hub party for "${r.sheet_name.slice(0, 40)}"`, "err"); setBusy(false); return; }
      const { error } = await supabase.from("tpo_party_review_match").update({ decision: c.action, decision_party_id: c.action === "same" ? c.party : null, decided_by: who, decided_at: new Date().toISOString() }).eq("id", r.id);
      if (error) { toast("Not saved: " + error.message, "err"); setBusy(false); return; }
    }
    setBusy(false); setDraft({}); toast(`${list.length} saved`); reload();
  };
  const clear = async (r) => { const { error } = await supabase.from("tpo_party_review_match").update({ decision: null, decision_party_id: null, decided_by: null, decided_at: null }).eq("id", r.id); if (error) toast(error.message, "err"); else reload(); };
  const high = rows.filter((r) => !r.decision && r.confidence === "high");
  return <div>
    <div className="nx-chips" style={{ marginBottom: 8 }}>
      {[["open", `Still to confirm (${cnt.open})`], ["check", `Needs a careful look (${cnt.check})`], ["done", `Confirmed (${cnt.done})`], ["all", `All (${rows.length})`]].map(([k, l]) => <button key={k} className={f === k ? "on" : ""} onClick={() => setF(k)}>{l}</button>)}
      <input className="inp" style={{ maxWidth: 220 }} placeholder="Search a name" value={q} onChange={(e) => setQ(e.target.value)} />
      {high.length > 0 && <button className="btn-primary" disabled={busy} onClick={() => { if (confirm(`Confirm my proposal for the ${high.length} clear spelling matches? You can still change any of them.`)) save(high); }}>✔ Confirm the {high.length} clear matches</button>}
    </div>
    <div style={{ overflowX: "auto" }}><table className="tbl"><thead><tr><th>Name in the sheet</th><th>In</th><th>My proposal</th><th>Your answer</th><th></th></tr></thead><tbody>
      {shown.map((r) => { const c = cur(r), changed = !!draft[r.id];
        return <tr key={r.id} style={r.decision ? { background: "#f0fdf4" } : undefined}>
          <td style={{ maxWidth: 260 }}><b>{r.sheet_name.replace(/\s*\n\s*/g, " / ")}</b></td>
          <td style={{ whiteSpace: "nowrap", fontSize: 12 }}>{[r.in_customer && "Customers", r.in_product && "Products"].filter(Boolean).join(" + ")}</td>
          <td style={{ maxWidth: 300, fontSize: 13 }}>{r.proposed === "same" ? <>Same as <b>{(nameOf[r.proposed_party_id] || "?").replace(/\s*\n\s*/g, " / ")}</b></> : r.proposed === "new" ? <b>New party</b> : <b>Ignore</b>} <Chip c={r.confidence === "high" ? "ok" : "warn"}>{r.confidence === "high" ? "clear" : "check"}</Chip><div className="small-muted" style={{ fontSize: 12 }}>{r.reason}</div></td>
          <td style={{ minWidth: 280 }}>
            <select className="inp" value={c.action} onChange={(e) => setDraft({ ...draft, [r.id]: { ...c, action: e.target.value } })}>{ACTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
            {c.action === "same" && <select className="inp" style={{ marginTop: 4 }} value={c.party} onChange={(e) => setDraft({ ...draft, [r.id]: { ...c, party: e.target.value } })}><option value="">Choose the Hub party…</option>{parties.map((p) => <option key={p.id} value={p.id}>{p.name.replace(/\s*\n\s*/g, " / ")}</option>)}</select>}
          </td>
          <td style={{ whiteSpace: "nowrap" }}>{r.decision && !changed ? <><Chip c="ok">confirmed</Chip> <button className="btn-ghost" onClick={() => clear(r)}>Undo</button></> : <button className="btn-primary" disabled={busy} onClick={() => save([r])}>{changed ? "Save" : "Confirm"}</button>}</td>
        </tr>; })}
      {!shown.length && <tr><td colSpan={5} className="small-muted" style={{ padding: 16 }}>Nothing here.</td></tr>}
    </tbody></table></div>
  </div>;
}

function Dupes({ rows, parties, reload, who }) {
  const nameOf = useMemo(() => Object.fromEntries(parties.map((p) => [p.id, p.name])), [parties]);
  const groups = useMemo(() => { const g = {}; rows.forEach((r) => (g[r.group_name] = g[r.group_name] || []).push(r)); return Object.entries(g); }, [rows]);
  const set = async (r, decision) => { const { error } = await supabase.from("tpo_party_review_dupes").update({ decision, decided_by: decision ? who : null, decided_at: decision ? new Date().toISOString() : null }).eq("id", r.id); if (error) toast(error.message, "err"); else reload(); };
  const OPTS = [["keep", "Keep"], ["merge", "Merge into the kept one"], ["separate", "Separate firm"], ["remove", "Remove (test row)"]];
  return <div>
    <p className="small-muted">These Hub parties look like the same firm written differently. Choose what to do with each. Nothing is merged or removed now; your answers are recorded and used when the cleanup is run, so orders and product rates move to the kept party first.</p>
    {groups.map(([g, list]) => <div key={g} style={{ border: "1px solid #e2e8f0", borderRadius: 10, padding: 10, marginBottom: 10 }}>
      <b>{g}</b>
      {list.map((r) => { const cur = r.decision || (r.proposed_keep ? "keep" : list.length === 1 ? "remove" : "merge");
        return <div key={r.id} style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", padding: "6px 0", borderTop: "1px solid #f1f5f9" }}>
          <div style={{ flex: "1 1 320px" }}>{(nameOf[r.party_id] || "?").replace(/\s*\n\s*/g, " / ")} {r.proposed_keep && <Chip c="ok">proposed to keep</Chip>}<div className="small-muted" style={{ fontSize: 12 }}>{r.reason}</div></div>
          <select className="inp" style={{ maxWidth: 230 }} value={cur} onChange={(e) => set(r, e.target.value)}>{OPTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
          {r.decision ? <Chip c="ok">saved</Chip> : <button className="btn-ghost" onClick={() => set(r, cur)}>Confirm</button>}
        </div>; })}
    </div>)}
  </div>;
}

export default function PartyMasterReview({ who = "approver" }) {
  const [tab, setTab] = useState("match"); const [match, setMatch] = useState([]); const [dupes, setDupes] = useState([]); const [parties, setParties] = useState([]); const [err, setErr] = useState("");
  const load = async () => {
    const [a, b, c] = await Promise.all([supabase.from("tpo_party_review_match").select("*").order("sheet_name"), supabase.from("tpo_party_review_dupes").select("*").order("group_name"), supabase.from("tpo_parties").select("id,name").order("name")]);
    const e = a.error || b.error || c.error; if (e) setErr(e.message); else { setMatch(a.data); setDupes(b.data); setParties(c.data); }
  };
  useEffect(() => { load(); }, []);
  if (err) return <p className="small-muted">Could not load the party review: {err}</p>;
  const done = match.filter((r) => r.decision).length;
  return <div>
    <p className="small-muted" style={{ marginTop: 0 }}>One master list of Third-Party parties: the Hub’s Third-Party Orders list stays the master, and the Google sheet “THIRD_PARTY_MASTER” fills it. Before anything is filled, confirm which sheet names are the same firm as a Hub party. <b>This screen only records answers — no party is changed.</b></p>
    <div className="nx-chips" style={{ marginBottom: 10 }}>
      {[["match", `Match list (${done}/${match.length} confirmed)`], ["dupes", `Duplicates (${new Set(dupes.map((d) => d.group_name)).size} groups)`]].map(([k, l]) => <button key={k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{l}</button>)}
    </div>
    {tab === "match" ? <MatchList rows={match} parties={parties} reload={load} who={who} /> : <Dupes rows={dupes} parties={parties} reload={load} who={who} />}
  </div>;
}
