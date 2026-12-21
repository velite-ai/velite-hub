import test from "node:test";
import assert from "node:assert/strict";
import { nextPhaseId, groupLines, checkPhases, carryForward, phaseOf, assign } from "../src/lib/prodPhases.js";

const phases = [{ id: "A", name: "Water", sr: [1, 2] }, { id: "B", name: "Oil", sr: [3] }];

test("next phase letter", () => {
  assert.equal(nextPhaseId([]), "A");
  assert.equal(nextPhaseId(phases), "C");
  assert.equal(nextPhaseId([{ id: "A" }, { id: "C" }]), "B");
});

test("lines are grouped in phase order, the rest under Other", () => {
  const lines = [{ sr: 1, phase: "A" }, { sr: 2, phase: "B" }, { sr: 3 }, { sr: 4, phase: "Z" }];
  const g = groupLines(lines, [{ id: "B", name: "Oil" }, { id: "A", name: "Water" }, { id: "C", name: "Empty" }]);
  assert.deepEqual(g.map((x) => x.id), ["B", "A", "C", ""]);
  assert.deepEqual(g[3].lines.map((l) => l.sr), [3, 4]);
  assert.equal(groupLines(lines, []).length, 1);
  assert.equal(groupLines(lines, [{ id: "A", name: "W" }]).at(-1).name, "Other");
  const all = groupLines([{ sr: 1, phase: "A" }], [{ id: "A", name: "W" }]);
  assert.equal(all.length, 1);
});

test("phase check: names, duplicates, unknown and doubled ingredients, unassigned list", () => {
  const lines = [{ sr: 1 }, { sr: 2 }, { sr: 3 }, { sr: 4 }];
  assert.deepEqual(checkPhases(phases, lines), { errors: [], unassigned: [4] });
  assert.ok(checkPhases([{ id: "A", name: "", sr: [] }], lines).errors[0].includes("name"));
  assert.ok(checkPhases([{ id: "A", name: "x" }, { id: "A", name: "y" }], lines).errors.some((e) => e.includes("twice")));
  assert.ok(checkPhases([{ id: "A", name: "x", sr: [9] }], lines).errors[0].includes("not in this version"));
  assert.ok(checkPhases([{ id: "A", name: "x", sr: [1] }, { id: "B", name: "y", sr: [1] }], lines).errors.some((e) => e.includes("two phases")));
  assert.ok(checkPhases(Array.from({ length: 13 }, (_, i) => ({ id: "P" + i, name: "n" })), lines).errors[0].includes("12"));
});

test("phases carry over to a new version by ingredient name", () => {
  const prevLines = [{ sr: 1, ingredient: "Water (DM)" }, { sr: 2, ingredient: "Glycerin" }, { sr: 3, ingredient: "Cetyl alcohol" }];
  const newLines = [{ sr: 1, ingredient: "Cetyl Alcohol" }, { sr: 2, ingredient: "water dm" }, { sr: 3, ingredient: "New actives" }];
  const out = carryForward([{ id: "A", name: "Water", sr: [1, 2] }, { id: "B", name: "Oil", sr: [3] }], prevLines, newLines);
  assert.deepEqual(out[0].sr, [2]);
  assert.deepEqual(out[1].sr, [1]);
});

test("moving an ingredient keeps it in one phase only", () => {
  assert.equal(phaseOf(phases, 3), "B");
  assert.equal(phaseOf(phases, 9), "");
  const moved = assign(phases, 3, "A");
  assert.deepEqual(moved[0].sr, [1, 2, 3]);
  assert.deepEqual(moved[1].sr, []);
  assert.deepEqual(assign(moved, 1, "")[0].sr, [2, 3]);
});
