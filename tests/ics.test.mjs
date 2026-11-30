// Run with: node tests/ics.test.mjs
import assert from "node:assert/strict";
import { parseIcs, expandEvents, icsDate } from "../src/lib/ics.js";

const ics = [
  "BEGIN:VCALENDAR", "VERSION:2.0", "X-WR-CALNAME:Family wealth",
  "BEGIN:VEVENT", "UID:fd1", "DTSTART;VALUE=DATE:20261215", "SUMMARY:FD maturity\\, SBI", "DESCRIPTION:Line one\\nLine two",
  "BEGIN:VALARM", "TRIGGER:-P1D", "SUMMARY:ALARM SHOULD BE IGNORED", "END:VALARM", "END:VEVENT",
  "BEGIN:VEVENT", "UID:emi", "DTSTART;VALUE=DATE:20261205", "RRULE:FREQ=MONTHLY;COUNT=3", "SUMMARY:Home loan EMI", "END:VEVENT",
  "BEGIN:VEVENT", "UID:ins", "DTSTART;VALUE=DATE:20260320", "RRULE:FREQ=YEARLY", "SUMMARY:Insurance premium", "END:VEVENT",
  "BEGIN:VEVENT", "UID:tax", "DTSTART:20261214T200000Z", "SUMMARY:Advance tax", "END:VEVENT",   // 01:30 IST on the 15th
  "BEGIN:VEVENT", "UID:long", "DTSTART;VALUE=DATE:20261101", "SUMMARY:A very long title that is folded", " across two lines", "END:VEVENT",
  "BEGIN:VEVENT", "UID:skip", "DTSTART;VALUE=DATE:20261001", "RRULE:FREQ=MONTHLY;COUNT=4", "EXDATE;VALUE=DATE:20261101", "SUMMARY:Skip Nov", "END:VEVENT",
  "END:VCALENDAR",
].join("\r\n");

const ev = parseIcs(ics);
assert.equal(ev.length, 6);
assert.equal(ev.find((e) => e.uid === "fd1").title, "FD maturity, SBI");
assert.equal(ev.find((e) => e.uid === "fd1").desc, "Line one\nLine two");
assert.equal(ev.find((e) => e.uid === "long").title, "A very long title that is foldedacross two lines");
assert.equal(icsDate("20261214T200000Z"), "2026-12-15");
assert.equal(icsDate("20261214T093000"), "2026-12-14");
assert.equal(icsDate("nonsense"), null);

const dec = expandEvents(ev, "2026-12-01", "2026-12-31");
assert.deepEqual(dec.map((e) => `${e.date} ${e.title}`), ["2026-12-01 Skip Nov", "2026-12-05 Home loan EMI", "2026-12-15 Advance tax", "2026-12-15 FD maturity, SBI"]);
assert.equal(expandEvents(ev, "2027-03-01", "2027-03-31").some((e) => e.title === "Insurance premium" && e.date === "2027-03-20"), true);   // yearly repeat
assert.equal(expandEvents(ev, "2027-03-01", "2027-03-31").some((e) => e.title === "Home loan EMI"), false);                                   // COUNT=3: Dec, Jan, Feb only
assert.equal(expandEvents(ev, "2026-11-01", "2026-11-30").some((e) => e.title === "Skip Nov" && e.date === "2026-11-01"), false);             // EXDATE
assert.equal(expandEvents(ev, "2026-10-01", "2026-10-31").filter((e) => e.title === "ALARM SHOULD BE IGNORED").length, 0);
console.log("ics tests passed");
