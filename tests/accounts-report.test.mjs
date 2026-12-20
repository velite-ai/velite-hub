import test from "node:test";
import assert from "node:assert/strict";
import { dayRange, trackerChanges, openItems, buildAnswers, NEXT } from "../src/lib/accountsReport.js";

test("Indian day range", () => {
  const [a, b] = dayRange("2026-12-17");
  assert.equal(a, "2026-12-16T18:30:00.000Z"); assert.equal(b, "2026-12-17T18:30:00.000Z");
});
test("tracker taps cycle through the statuses", () => {
  assert.equal(NEXT[""], "not_started"); assert.equal(NEXT.not_started, "in_progress"); assert.equal(NEXT.in_progress, "done"); assert.equal(NEXT.done, "");
});
test("changes and open items", () => {
  const before = { "GSTR-3B|VI": "in_progress" }, after = { "GSTR-3B|VI": "done", "TDS|VH": "not_started", "TDS|VP": "in_progress" };
  assert.deepEqual(trackerChanges(before, after), ["GSTR-3B VI: In progress → Done", "TDS VH: – → Not started", "TDS VP: – → In progress"]);
  assert.deepEqual(openItems(after).map((x) => x.text), ["TDS (VH, VP)"]);
});
test("answers keep the usual shape and skip empty parts", () => {
  const a = buildAnswers({ banks: ["HDFC VH"], counts: { pi: "2", invoice: "" }, names: { pi: ["A", "B"] }, before: {}, tracker: {}, stuck: "Nothing", stuckNote: "", tomorrow: [], other: "" });
  assert.deepEqual(a.map((x) => x.label), ["Bank updated", "Work made today", "What is stuck"]);
  assert.equal(a[1].value, "Proforma invoices: 2 (A, B)");
});
