import { useEffect, useMemo, useState } from "react";
import { supabase } from "../supabase";
import { useData, run, toast } from "../lib/data";
import { Field, Empty, useConfirm } from "../components/ui";
import { todayISO } from "../lib/dates";

// Holidays 2027: everyone sees the list and can react with emojis only (no comments). Each person may propose one holiday; owners can make a proposal official or remove it.
const EMOJIS = ["👍", "❤️", "🎉", "😍", "😂", "🙏", "😢", "👎"];
const YEAR = 2027;
const dt = (iso) => new Date(`${iso}T00:00:00Z`);
const weekday = (iso) => dt(iso).toLocaleDateString("en-IN", { weekday: "long", timeZone: "UTC" });
const dayNum = (iso) => dt(iso).toLocaleDateString("en-IN", { day: "numeric", timeZone: "UTC" });
const monShort = (iso) => dt(iso).toLocaleDateString("en-IN", { month: "short", timeZone: "UTC" });
const fullDate = (iso) => dt(iso).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const daysTo = (iso) => Math.round((dt(iso) - dt(todayISO())) / 86400000);
const when = (iso) => { const n = daysTo(iso); return n === 0 ? "Today" : n === 1 ? "Tomorrow" : n > 1 ? `in ${n} days` : "passed"; };

function Reactions({ h, reactions, me, names, toggle }) {
  const mine = new Set(reactions.filter((r) => r.user_id === me.id).map((r) => r.emoji));
  return <div className="hol-react">
    {EMOJIS.map((e) => { const who = reactions.filter((r) => r.emoji === e).map((r) => names[r.user_id] || "Someone"); const on = mine.has(e);
      return <button key={e} className={`hol-emo${on ? " on" : ""}`} onClick={() => toggle(h.id, e, on)} title={who.length ? `${e} ${who.join(", ")}` : `React with ${e}`}>
        <span className="hol-e">{e}</span>{who.length > 0 && <b>{who.length}</b>}</button>; })}
  </div>;
}

export default function Holidays() {
  const { me, isOwner, profiles } = useData();
  const [rows, setRows] = useState(null); const [reacts, setReacts] = useState([]); const [err, setErr] = useState("");
  const [ask, dialog] = useConfirm();
  const [f, setF] = useState({ date: "", name: "", note: "" }); const [busy, setBusy] = useState(false);
  const names = useMemo(() => Object.fromEntries((profiles.rows || []).map((p) => [p.id, p.full_name])), [profiles.rows]);
  const load = async () => {
    const [a, b] = await Promise.all([supabase.from("hub_holidays").select("*").order("holiday_date"), supabase.from("hub_holiday_reactions").select("holiday_id,user_id,emoji")]);
    if (a.error || b.error) setErr((a.error || b.error).message); else { setRows(a.data); setReacts(b.data); }
  };
  useEffect(() => { load(); }, []); // eslint-disable-line

  const toggle = async (id, emoji, on) => { // show the change at once, then save it
    setReacts((x) => on ? x.filter((r) => !(r.holiday_id === id && r.user_id === me.id && r.emoji === emoji)) : [...x, { holiday_id: id, user_id: me.id, emoji }]);
    const q = on ? supabase.from("hub_holiday_reactions").delete().eq("holiday_id", id).eq("user_id", me.id).eq("emoji", emoji) : supabase.from("hub_holiday_reactions").insert({ holiday_id: id, emoji });
    const { error } = await q; if (error) { toast("Could not save your reaction: " + error.message, "err"); load(); }
  };
  const official = (rows || []).filter((h) => h.kind === "official"), proposed = (rows || []).filter((h) => h.kind === "proposed");
  const myProposal = proposed.find((h) => h.created_by === me.id);
  const next = official.find((h) => daysTo(h.holiday_date) >= 0);
  const sundays = official.filter((h) => dt(h.holiday_date).getUTCDay() === 0).length;

  const propose = async () => {
    const name = f.name.trim();
    if (!f.date || !name) { toast("Please choose the date and write the name of the holiday", "err"); return; }
    if (!f.date.startsWith(`${YEAR}-`)) { toast(`Please choose a date in ${YEAR}`, "err"); return; }
    setBusy(true);
    const r = await run(supabase.from("hub_holidays").insert({ holiday_date: f.date, name, note: f.note.trim() || null, kind: "proposed" }), "Thank you! Your holiday has been proposed.");
    setBusy(false); if (r.ok) { setF({ date: "", name: "", note: "" }); load(); }
  };
  const remove = async (h) => { if (!(await ask({ title: "Remove this holiday?", body: `${h.name} (${fullDate(h.holiday_date)}) and its reactions will be removed.`, okText: "Remove", danger: true }))) return; const r = await run(supabase.from("hub_holidays").delete().eq("id", h.id), "Removed"); if (r.ok) load(); };
  const makeOfficial = async (h) => { if (!(await ask({ title: "Add to the holiday list?", body: `${h.name} on ${fullDate(h.holiday_date)} will move into the official list. ${h.created_by_name || "The person"} can then propose another.`, okText: "Add to the list" }))) return; const r = await run(supabase.from("hub_holidays").update({ kind: "official" }).eq("id", h.id), "Added to the holiday list"); if (r.ok) load(); };

  const Card = ({ h, prop }) => (
    <div className={`hol-card${daysTo(h.holiday_date) < 0 ? " past" : ""}`}>
      <div className="hol-date"><b>{dayNum(h.holiday_date)}</b><span>{monShort(h.holiday_date)}</span></div>
      <div className="hol-main">
        <div className="hol-name">{h.name}{dt(h.holiday_date).getUTCDay() === 0 && <span className="hol-sun">falls on a Sunday</span>}</div>
        <div className="small-muted">{weekday(h.holiday_date)} · {when(h.holiday_date)}{prop && h.created_by_name ? ` · proposed by ${h.created_by_name}` : ""}{h.note ? ` · ${h.note}` : ""}</div>
        <Reactions h={h} reactions={reacts.filter((r) => r.holiday_id === h.id)} me={me} names={names} toggle={toggle} />
      </div>
      {prop && <div className="hol-act">
        {isOwner && <button className="btn-primary sm" onClick={() => makeOfficial(h)}>Add to list</button>}
        {(isOwner || h.created_by === me.id) && <button className="btn-ghost sm" onClick={() => remove(h)}>Remove</button>}
      </div>}
    </div>);

  return (
    <div className="section qcp">
      {dialog}
      <div className="mt-hero dr-hero"><div><div className="mt-hero-title">🎉 Holidays {YEAR}</div>
        <div className="mt-hero-sub">The holiday list for {YEAR}. Tap an emoji to react. You can also propose one holiday of your own.</div></div></div>
      {err && <p className="small-muted">Could not load the holidays: {err}</p>}
      {!rows && !err && <div className="loading">Loading…</div>}
      {rows && <>
        <div className="ipanel">
          <div className="ipanel-head"><div><h3>Official holidays ({official.length})</h3>
            <p>{next ? `Next: ${next.name}, ${fullDate(next.holiday_date)} (${when(next.holiday_date)}).` : `All the ${YEAR} holidays have passed.`}{sundays > 0 ? ` ${sundays} of them fall on a Sunday.` : ""}</p></div></div>
          {official.length === 0 ? <Empty>No holidays added yet.</Empty> : official.map((h) => <Card key={h.id} h={h} />)}
        </div>
        <div className="ipanel">
          <div className="ipanel-head"><div><h3>Proposed by colleagues ({proposed.length})</h3><p>Everyone can react to these too. Owners decide which ones join the list.</p></div></div>
          {proposed.length === 0 ? <Empty>Nobody has proposed a holiday yet.</Empty> : proposed.map((h) => <Card key={h.id} h={h} prop />)}
        </div>
        <div className="ipanel">
          <div className="ipanel-head"><div><h3>Propose a holiday</h3><p>{myProposal ? `You have proposed ${myProposal.name} (${fullDate(myProposal.holiday_date)}). Each person can propose one. To change it, remove it above and propose again.` : "Each person can propose one holiday."}</p></div></div>
          {!myProposal && <>
            <Field label="Date"><input className="form-inp" type="date" min={`${YEAR}-01-01`} max={`${YEAR}-12-31`} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
            <Field label="Name of the holiday"><input className="form-inp" maxLength={80} placeholder="For example: Lohri" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
            <Field label="Why? (optional)"><input className="form-inp" maxLength={200} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
            <button className="btn-primary" disabled={busy} onClick={propose}>{busy ? "Sending…" : "Propose this holiday"}</button>
          </>}
        </div>
      </>}
    </div>
  );
}
