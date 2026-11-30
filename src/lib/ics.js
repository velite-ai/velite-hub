// Reads an iCalendar (.ics) feed into plain events. Pure functions, no dependencies.
// Handles line folding, escaped text, all-day and timed events, simple repeats (RRULE) and EXDATE. Alarms inside an event are ignored.

const unescapeText = (s) => String(s || "").replace(/\\n/gi, "\n").replace(/\\([,;\\])/g, "$1");
const pad = (n) => String(n).padStart(2, "0");
const iso = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
const daysIn = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const addDays = (isoDate, n) => { const [y, m, d] = isoDate.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };

// "20261215" -> 2026-12-15; "20261215T193000Z" -> India date (UTC+5:30); "20261215T093000" (local / TZID) -> as written
export function icsDate(v) {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(String(v || "").trim());
  if (!m) return null;
  let date = iso(+m[1], +m[2], +m[3]);
  if (m[7] === "Z") { const mins = +m[4] * 60 + +m[5] + 330; if (mins >= 1440) date = addDays(date, 1); }
  return date;
}

export function parseIcs(text) {
  const lines = String(text || "").replace(/\r\n/g, "\n").replace(/\n[ \t]/g, "").split("\n");
  const events = []; let cur = null; let depth = 0;
  for (const raw of lines) {
    const line = raw.trimEnd(); if (!line) continue;
    if (line === "BEGIN:VEVENT") { cur = { exdates: [] }; depth = 0; continue; }
    if (!cur) continue;
    if (line.startsWith("BEGIN:")) { depth++; continue; }               // VALARM etc.
    if (line === "END:VEVENT") { if (cur.start) events.push(cur); cur = null; continue; }
    if (line.startsWith("END:")) { depth--; continue; }
    if (depth > 0) continue;
    const i = line.indexOf(":"); if (i < 0) continue;
    const [name, ...params] = line.slice(0, i).split(";"); const val = line.slice(i + 1);
    switch (name.toUpperCase()) {
      case "DTSTART": cur.start = icsDate(val); cur.allDay = params.some((p) => /VALUE=DATE$/i.test(p)) || !/T/.test(val); break;
      case "SUMMARY": cur.title = unescapeText(val); break;
      case "DESCRIPTION": cur.desc = unescapeText(val); break;
      case "UID": cur.uid = val; break;
      case "RRULE": cur.rrule = Object.fromEntries(val.split(";").map((p) => p.split("="))); break;
      case "EXDATE": val.split(",").forEach((x) => { const d = icsDate(x); if (d) cur.exdates.push(d); }); break;
      default: break;
    }
  }
  return events;
}

// Events (with repeats worked out) that fall between from and to (YYYY-MM-DD, inclusive), sorted by date.
export function expandEvents(events, from, to) {
  const out = [];
  const push = (e, date) => { if (date >= from && date <= to && !e.exdates.includes(date)) out.push({ uid: e.uid, title: e.title || "(no title)", desc: e.desc || "", date, allDay: e.allDay }); };
  for (const e of events) {
    const r = e.rrule;
    if (!r || !r.FREQ) { push(e, e.start); continue; }
    const step = Math.max(1, parseInt(r.INTERVAL || "1", 10)); const count = r.COUNT ? parseInt(r.COUNT, 10) : Infinity; const until = r.UNTIL ? icsDate(r.UNTIL) : null;
    const [y0, m0, d0] = e.start.split("-").map(Number); let n = 0;
    for (let k = 0; k < 1000 && n < count; k++) {
      let date;
      if (r.FREQ === "DAILY") date = addDays(e.start, k * step);
      else if (r.FREQ === "WEEKLY") date = addDays(e.start, k * step * 7);
      else if (r.FREQ === "MONTHLY") { const t = m0 - 1 + k * step; const y = y0 + Math.floor(t / 12), m = (t % 12) + 1; const want = r.BYMONTHDAY ? parseInt(r.BYMONTHDAY, 10) : d0; if (want > daysIn(y, m)) { continue; } date = iso(y, m, want); }
      else if (r.FREQ === "YEARLY") { const y = y0 + k * step; if (m0 === 2 && d0 === 29 && daysIn(y, 2) < 29) continue; date = iso(y, m0, d0); }
      else { push(e, e.start); break; }
      if (until && date > until) break;
      n++;
      if (date > to) break;
      push(e, date);
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title));
}
