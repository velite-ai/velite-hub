import test from "node:test";
import assert from "node:assert/strict";
import { buildAnswers, stateFromAnswers, validateSpec, emptyLine } from "../src/lib/reportTemplates.js";

const spec = { sections: [
  { id: "checks", type: "ticks", label: "Daily checks", options: ["Balances", "pH meter"] },
  { id: "counts", type: "counts", label: "Work done", items: [{ key: "hplc", label: "HPLC runs" }, { key: "tasks", label: "Tasks", auto: "tasks_done" }] },
  { id: "made", type: "lines", label: "Made today", unit: "kg" },
  { id: "stuck", type: "pick", label: "Stuck?", options: ["Nothing", "Other"] },
  { id: "tomorrow", type: "tomorrow" }, { id: "other", type: "line", label: "Anything else?" } ] };
const state = { ticks: { checks: ["Balances", "Gone"] }, counts: { hplc: "3", tasks: "" }, names: { tasks: ["a"] }, lines: { made: [{ product: "Dewfill", qty: "150", unit: "", opt: "" }, emptyLine()] }, pick: { stuck: { value: "Other", note: "Column" } }, tomorrow: { value: "Same routine as today", note: "" }, line: { other: "" } };

test("spec is valid and bad ones are refused", () => {
  assert.equal(validateSpec(spec), null);
  assert.match(validateSpec({ sections: [{ id: "a", type: "ticks", options: [] }] }), /options/);
  assert.match(validateSpec({ sections: [{ id: "a", type: "line" }, { id: "a", type: "line" }] }), /repeated/);
});
test("answers are short and skip empty parts", () => {
  const a = buildAnswers(spec, state);
  assert.deepEqual(a.map((x) => x.value), ["Balances", "HPLC runs: 3", "Dewfill 150 kg", "Other: Column", "Same routine as today"]);
});
test("the form refills from a saved report", () => {
  const back = stateFromAnswers(spec, buildAnswers(spec, state));
  assert.deepEqual(back.ticks.checks, ["Balances"]); assert.equal(back.counts.hplc, "3"); assert.equal(back.lines.made.length, 1); assert.equal(back.pick.stuck.note, "Column");
});
import { packLinesFromDay } from "../src/lib/packReportLines.js";
test("packing day to report lines", () => {
  const l = packLinesFromDay({ done: [{ product: "Face Gel", pack: "50 g", filled: 1000, packed: 800 }, { product: "Soap", pack: "75 g", filled: 0, packed: 300 }], inproc: [{ product: "Cream", pack: "30 g", target: 2000, filled: 900, packed: 400 }] });
  assert.deepEqual(l.pack_filled, [{ product: "Face Gel 50 g", qty: "1000", unit: "pcs", opt: "" }]);
  assert.equal(l.pack_packed.length, 2); assert.equal(l.pack_inproc[0].opt, "packed 400 of 2000");
  assert.deepEqual(packLinesFromDay(null).pack_filled, []);
});
