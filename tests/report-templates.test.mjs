import test from "node:test";
import assert from "node:assert/strict";
import { buildAnswers, stateFromAnswers, validateSpec, emptyLine, lineHint, suggestItems, unitOf } from "../src/lib/reportTemplates.js";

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

const rec = {"id": "received", "type": "lines", "label": "Received", "hint": "(one line for each material)", "source": "items", "placeholder": "Material name (pick or type)", "opt": {"label": "What was received?", "options": ["Packing material received", "Raw material received & tallied"]}, "optFirst": true, "byOpt": true, "remind": true, "units": ["pcs", "kg", "gm", "ltr", "roll"], "optUnit": {"Raw material received & tallied": "kg"}, "max": 30};
const RM = rec.opt.options[1], PM = rec.opt.options[0];
test("received: lines under their kind, with the usual unit, and the form refills", () => {
  const rows = [{ opt: RM, product: "Xanthan gum", qty: "100", unit: "" }, { opt: PM, product: "Softar tube", qty: "10665", unit: "" }, { opt: RM, product: "Rutin", qty: "250", unit: "gm" }, { opt: "", product: "Tape", qty: "", unit: "" }, emptyLine()];
  const sp = { sections: [rec] }; assert.equal(validateSpec(sp), null);
  const a = buildAnswers(sp, { lines: { received: rows } });
  assert.equal(a[0].value, `${PM}:\n1. Softar tube 10665 pcs\n${RM}:\n1. Xanthan gum 100 kg\n2. Rutin 250 gm\nKind not chosen:\n1. Tape`);
  assert.equal(stateFromAnswers(sp, a).lines.received.length, 4);
});
test("received: a missing quantity is only a reminder", () => {
  assert.equal(lineHint(rec, { opt: PM, product: "Tape", qty: "" }), "Not filled: quantity");
  assert.equal(lineHint(rec, emptyLine()), ""); assert.equal(lineHint(rec, { opt: PM, product: "Tape", qty: "2" }), ""); assert.equal(lineHint({ type: "lines" }, { product: "x" }), "");
});
test("the unit shown is the unit saved", () => { assert.equal(unitOf({ units: ["kg", "ltr"] }, {}), "kg"); assert.equal(unitOf(rec, { opt: RM, unit: "pcs" }), "pcs"); });
test("names offered follow the kind", () => {
  const it = [{ name: "GUM TUBE", type: "Tubes" }, { name: "XANTHAN GUM", type: "Raw Materials" }, { name: "GUM ARABIC", type: "Others" }];
  assert.deepEqual(suggestItems(it, RM, "gum"), ["GUM ARABIC", "XANTHAN GUM"]); assert.deepEqual(suggestItems(it, PM, "gum"), ["GUM TUBE", "GUM ARABIC"]); assert.deepEqual(suggestItems(it, PM, "g"), []);
});
