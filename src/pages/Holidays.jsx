import { useEffect, useMemo, useState } from "react";
import { supabase } from "../supabase";
import { useData, toast } from "../lib/data";
import { Empty } from "../components/ui";
import { todayISO } from "../lib/dates";

// Holidays 2027: everyone sees the list and can react with emojis only (no comments). The list is final: proposals were closed on 25 Dec 2026 (supabase/hub_holidays_v2.sql).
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
  const { me, profiles } = useData();
  const [rows, setRows] = useState(null); const [reacts, setReacts] = useState([]); const [err, setErr] = useState("");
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
  const official = (rows || []).filter((h) => h.kind === "official");
  const next = official.find((h) => daysTo(h.holiday_date) >= 0);
  const sundays = official.filter((h) => dt(h.holiday_date).getUTCDay() === 0).length;

  const Card = ({ h }) => (
    <div className={`hol-card${daysTo(h.holiday_date) < 0 ? " past" : ""}`}>
      <div className="hol-date"><b>{dayNum(h.holiday_date)}</b><span>{monShort(h.holiday_date)}</span></div>
      <div className="hol-main">
        <div className="hol-name">{h.name}{dt(h.holiday_date).getUTCDay() === 0 && <span className="hol-sun">falls on a Sunday</span>}</div>
        <div className="small-muted">{weekday(h.holiday_date)} · {when(h.holiday_date)}{h.note ? ` · ${h.note}` : ""}</div>
        <Reactions h={h} reactions={reacts.filter((r) => r.holiday_id === h.id)} me={me} names={names} toggle={toggle} />
      </div>
    </div>);

  return (
    <div className="section qcp">
      <div className="mt-hero dr-hero"><div><div className="mt-hero-title">🎉 Holidays {YEAR}</div>
        <div className="mt-hero-sub">The final holiday list for {YEAR}. Tap an emoji to react.</div></div></div>
      {err && <p className="small-muted">Could not load the holidays: {err}</p>}
      {!rows && !err && <div className="loading">Loading…</div>}
      {rows && <>
        <div className="ipanel">
          <div className="ipanel-head"><div><h3>Holidays ({official.length})</h3>
            <p>{next ? `Next: ${next.name}, ${fullDate(next.holiday_date)} (${when(next.holiday_date)}).` : `All the ${YEAR} holidays have passed.`}{sundays > 0 ? ` ${sundays} of them fall on a Sunday.` : ""}</p></div></div>
          {official.length === 0 ? <Empty>No holidays added yet.</Empty> : official.map((h) => <Card key={h.id} h={h} />)}
        </div>
      </>}
    </div>
  );
}
