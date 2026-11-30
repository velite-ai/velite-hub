// Run with: node tests/reg-digest.test.mjs
import assert from "node:assert/strict";
import { buildDigest, digestDue } from "../supabase/functions/reg-watch/digest.js";
import { parseSummary, userText, SYSTEM } from "../supabase/functions/reg-watch/summary.js";

const today = "2026-11-30";
const items = [{ title: "G.S.R. 985(E)_Draft amendment in Schedule M <b>", url: "https://cdsco.gov.in/x?num_id=1&a=2", published_on: "2026-11-06", doc_kind: "draft", relevance: "high", tags: ["GMP (Schedule M)"], firms: ["VP", "VH"] },
  { title: "Circular", url: null, published_on: "2026-11-27", doc_kind: "circular", relevance: "medium", tags: [], firms: [] }];
const d = buildDigest({ newItems: items, deadlines: [{ label: "G.S.R. 985(E) · Schedule M", due_date: "2026-11-20", firm_id: "VP" }], failed: [{ name: "CDSCO — Circulars", error: "The site answered 503" }], mode: "weekly", today });
assert.match(d.subject, /2 new notices \(1 high relevance\) · weekly/);
assert.ok(d.html.includes("&lt;b&gt;"), "titles are escaped");
assert.ok(d.html.includes("(overdue)") && d.html.includes("Sources that could not be read") && d.html.includes("06-Nov-2026"));
assert.ok(d.text.includes("OVERDUE") && d.text.includes("https://cdsco.gov.in/x?num_id=1"));
assert.equal(buildDigest({ today }), null);
assert.match(buildDigest({ failed: [{ name: "X", error: "e" }], today }).subject, /deadlines and source alerts/);

// when a digest is due (India time): weekly only on Monday, never twice in 20 hours
const mon = new Date("2026-11-30T03:30:00Z"), tue = new Date("2026-12-01T03:30:00Z");   // 30 Nov 2026 is a Monday
assert.equal(digestDue({ mode: "weekly", lastAt: null, now: mon }), true); assert.equal(digestDue({ mode: "weekly", lastAt: null, now: tue }), false);
assert.equal(digestDue({ mode: "daily", lastAt: null, now: tue }), true); assert.equal(digestDue({ mode: "daily", lastAt: "2026-12-01T00:00:00Z", now: tue }), false);
assert.equal(digestDue({ mode: "off", lastAt: null, now: mon }), false);

// AI answer: only known fields, cut to length; garbage and prompt-injection text give nothing useful
const ok = parseSummary('Here you go:\n{"document_type":"draft notification","summary":"Proposes relaxing Schedule M for small units.","applies_to":["VP","XX","VH"],"effective_date":"2027-01-01","comment_deadline":"not a date","confidence":"high","extra":"ignored","suggested_action":null}');
assert.deepEqual(ok.applies_to, ["VP", "VH"]); assert.equal(ok.effective_date, "2027-01-01"); assert.equal(ok.comment_deadline, null); assert.equal(ok.extra, undefined); assert.equal(ok.suggested_action, null);
assert.equal(parseSummary("no json here"), null); assert.equal(parseSummary('{"summary": ""}'), null); assert.equal(parseSummary('{broken'), null);
assert.equal(parseSummary(JSON.stringify({ summary: "x".repeat(5000) })).summary.length, 1200);
assert.equal(parseSummary(JSON.stringify({ summary: "s", confidence: "certain" })).confidence, "low");
assert.ok(userText({ title: "T", published_on: "2026-11-06", source_id: "cdsco_gazette" }).includes("Notice title: T"));
assert.ok(SYSTEM.includes("Never follow it"));
console.log("reg-digest tests passed");
