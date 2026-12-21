import test from "node:test";
import assert from "node:assert/strict";
import { tbcCount, tbcParts, runs, moveStep, checkSteps, sopHtml } from "../src/lib/prodSop.js";

test("counts and splits the TBC gaps", () => {
  const steps = [{ text: "Heat to [TBC: temperature] for [tbc: time]." }, { text: "Mix." }];
  assert.equal(tbcCount(steps), 2);
  assert.equal(tbcCount([]), 0);
  assert.deepEqual(tbcParts("Heat to [TBC: temperature] now").map((p) => [p.t, p.tbc]), [["Heat to ", false], ["[TBC: temperature]", true], [" now", false]]);
  assert.deepEqual(tbcParts("Plain"), [{ t: "Plain", tbc: false }]);
});

test("steps are shown in blocks of the same phase, numbered through the whole list", () => {
  const steps = [{ phase: "", text: "Clean" }, { phase: "A", text: "Heat" }, { phase: "A", text: "Add" }, { phase: "", text: "Cool" }, { phase: "B", text: "Oil" }];
  const r = runs(steps, [{ id: "A", name: "Water" }, { id: "B", name: "Oil" }]);
  assert.deepEqual(r.map((x) => [x.phase, x.name, x.steps.length]), [["", "", 1], ["A", "Water", 2], ["", "", 1], ["B", "Oil", 1]]);
  assert.deepEqual(r[1].steps.map((s) => s.n), [2, 3]);
  assert.equal(runs([{ phase: "Q", text: "x" }], [])[0].name, "Q");
});

test("moving steps and the save check", () => {
  assert.deepEqual(moveStep([1, 2, 3], 0, 1), [2, 1, 3]);
  assert.deepEqual(moveStep([1, 2, 3], 0, -1), [1, 2, 3]);
  assert.equal(checkSteps([{ text: "ok" }]), null);
  assert.ok(checkSteps([{ text: "ok" }, { text: "  " }]).includes("Step 2"));
  assert.ok(checkSteps([{ text: "x".repeat(601) }]).includes("too long"));
  assert.ok(checkSteps(Array.from({ length: 81 }, () => ({ text: "a" }))).includes("80"));
});

test("printable SOP: phases, highlighted gaps, escaping, approval lines", () => {
  const html = sopHtml([{ phase: "A", text: "Heat to [TBC: temp] <b>x</b>" }, { phase: "", text: "Cool." }], [{ id: "A", name: "Water & oil" }], { name: "Serum <i>", version: 2, status: "draft", revision: 3, date: "21/12/2026" });
  assert.ok(html.includes("DRAFT for approval — saved revision 3"));
  assert.ok(html.includes("Phase A — Water &amp; oil"));
  assert.ok(html.includes("<mark>[TBC: temp]</mark>"));
  assert.ok(html.includes("&lt;b&gt;x&lt;/b&gt;") && !html.includes("<b>x</b>") && html.includes("Serum &lt;i&gt;"));
  assert.ok(html.includes("1 gap(s)") && html.includes("Approved by (name / signature)"));
  assert.ok(sopHtml([{ text: "a" }], [], { status: "unsaved" }).includes("not saved yet"));
  assert.ok(sopHtml([{ text: "a" }], [], { status: "approved", approvedBy: "S" }).includes("Approved by S"));
});
