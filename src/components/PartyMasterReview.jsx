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


// ---------- differences: what the sheet would fill, and where it disagrees with the Hub (Hub value kept) ----------
const FIELD = { email: "Email", phone: "Phone", gst_no: "GST number", billing_address: "Billing address", delivery_address: "Delivery address", dispatch_through: "Dispatch through", delivery_type: "Delivery type", dl_number: "Drug licence no.", contact_person: "Contact person", location: "City", state: "State", customer_care_email: "Customer-care email", customer_care_no: "Customer-care phone", status: "Active / inactive", export: "Export party", party: "Party" };
const KIND = { fill: ["Will fill a blank", "ok"], conflict: ["Differs — Hub kept", "warn"], same: ["Already the same", "info"], deactivate: ["Switch off (Inactive)", "warn"], export: ["Mark as export", "info"], bad: ["Looks wrong in the sheet", "warn"], new: ["New party", "info"], unmatched: ["No match yet", "warn"], ambiguous: ["Several matches", "warn"] };
const csvCell = (v) => { let t = String(v ?? ""); if (/^[=+\-@]/.test(t)) t = "'" + t; return `"${t.replace(/"/g, '""')}"`; };
function Differences() {
  const [rows, setRows] = useState(null); const [err, setErr] = useState(""); const [at, setAt] = useState(null);
  const [kind, setKind] = useState("fill"); const [field, setField] = useState(""); const [q, setQ] = useState("");
  useEffect(() => { supabase.rpc("tpo_sheet_diff").then(({ data, error }) => { if (error) setErr(error.message); else setRows(data); }); supabase.rpc("tpo_sheet_loaded_at").then(({ data }) => setAt(data)); }, []);
  const counts = useMemo(() => { const c = {}; (rows || []).forEach((r) => { c[r.kind] = (c[r.kind] || 0) + 1; }); return c; }, [rows]);
  const parties = useMemo(() => { const m = {}; (rows || []).filter((r) => r.kind === "fill" || r.kind === "deactivate").forEach((r) => { m[r.party_id] = 1; }); return Object.keys(m).length; }, [rows]);
  const fields = useMemo(() => [...new Set((rows || []).filter((r) => !kind || r.kind === kind).map((r) => r.field))], [rows, kind]);
  const shown = useMemo(() => (rows || []).filter((r) => (!kind || r.kind === kind) && (!field || r.field === field) && (!q || `${r.party_name} ${r.sheet_name} ${r.sheet_value} ${r.hub_value}`.toLowerCase().includes(q.toLowerCase()))).sort((a, b) => (a.party_name || a.sheet_value || "").localeCompare(b.party_name || b.sheet_value || "") || a.field.localeCompare(b.field)), [rows, kind, field, q]);
  const csv = () => { const head = ["Party", "Item", "What would happen", "Hub value now", "Sheet value", "Other values in sheet", "Name in sheet"]; const lines = [head, ...shown.map((r) => [r.party_name || "", FIELD[r.field] || r.field, (KIND[r.kind] || [r.kind])[0], r.hub_value, r.sheet_value, r.others, r.sheet_name])]; const blob = new Blob(["\ufeff" + lines.map((l) => l.map(csvCell).join(",")).join("\r\n")], { type: "text/csv" }); const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `party-sheet-differences-${kind || "all"}.csv`; a.click(); };
  if (err) return <p className="small-muted">Could not load the differences: {err}</p>;
  if (!rows) return <p className="small-muted">Comparing the sheet with the Hub…</p>;
  const order = ["fill", "conflict", "deactivate", "export", "bad", "new", "unmatched", "same"];
  return <div>
    <p className="small-muted" style={{ marginTop: 0 }}>The sheet was copied on {at ? new Date(at).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "—"}. This is a preview only: <b>nothing has been written to any party</b>. Blanks would be filled from the sheet; where the sheet and the Hub disagree, the Hub value stays and the difference is listed here. Names you have not confirmed yet in the Match list are used as my proposal.</p>
    <div className="nx-chips" style={{ marginBottom: 8 }}>
      {order.filter((k) => counts[k]).map((k) => <button key={k} className={kind === k ? "on" : ""} onClick={() => { setKind(k); setField(""); }}>{KIND[k][0]} ({counts[k]})</button>)}
      <select className="inp" style={{ maxWidth: 180 }} value={field} onChange={(e) => setField(e.target.value)}><option value="">All items</option>{fields.map((f) => <option key={f} value={f}>{FIELD[f] || f}</option>)}</select>
      <input className="inp" style={{ maxWidth: 200 }} placeholder="Search a party" value={q} onChange={(e) => setQ(e.target.value)} />
      <button onClick={csv}>⬇ Download for Excel</button>
    </div>
    <p className="small-muted" style={{ margin: "0 0 6px" }}>{shown.length} lines{kind === "fill" ? ` · ${parties} parties would get something filled in` : ""}.</p>
    <div style={{ overflowX: "auto" }}><table className="tbl"><thead><tr><th>Party</th><th>Item</th><th>Hub now</th><th>Sheet</th><th>Note</th></tr></thead><tbody>
      {shown.slice(0, 600).map((r, i) => <tr key={i}>
        <td style={{ maxWidth: 240 }}><b>{(r.party_name || r.sheet_value || "").replace(/\s*\n\s*/g, " / ")}</b>{r.sheet_name && r.party_name && r.sheet_name !== r.party_name ? <div className="small-muted" style={{ fontSize: 12 }}>sheet: {r.sheet_name.replace(/\s*\n\s*/g, " / ")}</div> : null}</td>
        <td>{FIELD[r.field] || r.field}</td>
        <td style={{ maxWidth: 220, fontSize: 13, whiteSpace: "pre-wrap" }}>{r.hub_value || <span className="small-muted">blank</span>}</td>
        <td style={{ maxWidth: 260, fontSize: 13, whiteSpace: "pre-wrap" }}>{r.field === "party" ? "" : r.sheet_value}{r.others ? <div className="small-muted" style={{ fontSize: 12 }}>also: {r.others}</div> : null}</td>
        <td><Chip c={(KIND[r.kind] || [0, "info"])[1]}>{(KIND[r.kind] || [r.kind])[0]}</Chip>{r.field === "party" && r.others ? <div className="small-muted" style={{ fontSize: 12 }}>{r.others}</div> : null}</td>
      </tr>)}
      {!shown.length && <tr><td colSpan={5} className="small-muted" style={{ padding: 16 }}>Nothing here.</td></tr>}
    </tbody></table></div>
    {shown.length > 600 && <p className="small-muted">Showing the first 600 lines; narrow the filter or download for Excel to see all.</p>}
  </div>;
}

function ApplyTab({ reload }) {
  const [plan, setPlan] = useState(null); const [err, setErr] = useState(""); const [on, setOn] = useState({}); const [fill, setFill] = useState(true); const [busy, setBusy] = useState(false); const [out, setOut] = useState(null);
  const load = async () => {
    const { data, error } = await supabase.rpc("tpo_party_apply_plan");
    if (error) { setErr(error.message); return; }
    setPlan(data); const o = {};
    [...data.merges, ...data.removes, ...data.news].forEach((x) => { o[x.key] = true; });
    setOn(o);
  };
  useEffect(() => { load(); }, []);
  if (err) return <p className="small-muted">Only the owners and people they have allowed can use this screen. ({err})</p>;
  if (!plan) return <p className="small-muted">Preparing the preview…</p>;
  const keys = Object.keys(on).filter((k) => on[k]);
  const cnt = (p) => keys.filter((k) => k.startsWith(p)).length;
  const fillParties = new Set(plan.fills.map((f) => f.party_id)).size;
  const tickAll = (list, v) => setOn((o) => { const n = { ...o }; list.forEach((x) => { n[x.key] = v; }); return n; });
  const run = async () => {
    if (!window.confirm(`Apply now?\n\n${cnt("merge:")} duplicates combined, ${cnt("remove:")} switched off, ${cnt("new:")} new parties, ${fill ? fillParties + " parties get blank details filled" : "no details filled"}, ${cnt("deactivate:")} switched off as Inactive.\n\nNothing is deleted and the last run can be undone.`)) return;
    setBusy(true); const { data, error } = await supabase.rpc("tpo_party_apply", { p_keys: keys, p_fill: fill }); setBusy(false);
    if (error) { toast(error.message); return; }
    setOut(data); toast("Applied"); load(); reload && reload();
  };
  const undo = async () => {
    if (!window.confirm("Undo the last run? Combined orders and rates go back to their old parties and details return to what they were.")) return;
    setBusy(true); const { data, error } = await supabase.rpc("tpo_party_apply_undo", { p_run: plan.last_run.id }); setBusy(false);
    if (error) { toast(error.message); return; }
    setOut({ undone: data }); toast("Undone"); load(); reload && reload();
  };
  const Sec = ({ title, list, note }) => <div className="card" style={{ marginBottom: 10 }}>
    <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}><b>{title} ({list.length})</b>{list.length > 0 && <><button onClick={() => tickAll(list, true)}>Tick all</button><button onClick={() => tickAll(list, false)}>Untick all</button></>}</div>
    {note && <p className="small-muted" style={{ margin: "4px 0" }}>{note}</p>}
    {list.length === 0 ? <p className="small-muted">Nothing.</p> : list.map((x) => <label key={x.key} style={{ display: "block", padding: "3px 0", fontSize: 14 }}>
      <input type="checkbox" checked={!!on[x.key]} onChange={(e) => setOn({ ...on, [x.key]: e.target.checked })} /> {x.from_name ? <><b>{x.from_name}</b> → into <b>{x.into_name}</b> <span className="small-muted">({x.orders} orders, {x.rates} rates, {x.quotes} quotes move)</span></> : <b>{x.name}</b>}
      {x.exists ? <Chip c="warn">a party with this name exists: will be skipped</Chip> : null}
      {x.orders !== undefined && !x.from_name ? <span className="small-muted"> ({x.orders} orders, {x.rates ?? 0} rates stay on it)</span> : null}
      {x.warn ? <Chip c="warn">{x.warn}</Chip> : null}</label>)}
  </div>;
  const lr = plan.last_run;
  return <div>
    <p className="small-muted" style={{ marginTop: 0 }}>Preview of what your answers would do. <b>Nothing is deleted.</b> Combining moves orders, rates, quotes and contacts to the party you keep and switches the other one off. Where the sheet and the Hub disagree (location, state…), the Hub value stays. Every run can be undone.</p>
    {lr && <div className="card" style={{ marginBottom: 10 }}>Last run: {new Date(lr.at).toLocaleString("en-IN")} by {lr.by}{lr.undone ? " (undone)" : ""} — {lr.summary?.merged} combined, {lr.summary?.removed} switched off, {lr.summary?.new_parties} new, {lr.summary?.details_filled} details filled, {lr.summary?.switched_off} inactive. {!lr.undone && <button disabled={busy} onClick={undo}>↩ Undo this run</button>}</div>}
    <Sec title="Combine duplicates" list={plan.merges} />
    <Sec title="Switch off (removed rows)" list={plan.removes} />
    <Sec title="Add new parties from the sheet" list={plan.news} note="Only the name is added; the details are filled from the sheet in the next step." />
    <div className="card" style={{ marginBottom: 10 }}><label><input type="checkbox" checked={fill} onChange={(e) => setFill(e.target.checked)} /> <b>Fill blank details from the sheet</b> — {plan.fills.length} items for {fillParties} parties (phone, email, contact person, address, GST…). Only blanks are filled; nothing is overwritten.</label></div>
    <Sec title="Switch off parties the sheet marks Inactive" list={plan.deactivate} note="Not ticked to start with. Orders and rates stay on them; they just stop appearing in lists." />
    <button className="btn" disabled={busy || !keys.length && !fill} onClick={run}>{busy ? "Working…" : "Apply the ticked changes"}</button>
    {out && <pre className="small-muted" style={{ whiteSpace: "pre-wrap" }}>{JSON.stringify(out, null, 1)}</pre>}
  </div>;
}

export default function PartyMasterReview({ who: whoProp, team = false }) {
  const [me, setMe] = useState(""); useEffect(() => { supabase.rpc("hub_my_name").then(({ data }) => { if (typeof data === "string") setMe(data); }); }, []);
  const who = whoProp || me || "team";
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
      {[["match", `Match list (${done}/${match.length} confirmed)`], ["dupes", `Duplicates (${new Set(dupes.map((d) => d.group_name)).size} groups)`], ...(team ? [["apply", "Apply"]] : [["diff", "Differences from the sheet"], ["apply", "Apply"]])].map(([k, l]) => <button key={k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{l}</button>)}
    </div>
    {tab === "match" ? <MatchList rows={match} parties={parties} reload={load} who={who} /> : tab === "dupes" ? <Dupes rows={dupes} parties={parties} reload={load} who={who} /> : tab === "apply" ? <ApplyTab reload={load} /> : <Differences />}
  </div>;
}
