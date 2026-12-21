import test from "node:test";
import assert from "node:assert/strict";
import { parseAiSteps, MAX_STEPS, MAX_TEXT } from "../supabase/functions/prod-sop/parse.mjs";

test("reads plain JSON and fenced JSON", () => {
  const a = parseAiSteps('{"steps":[{"phase":"A","text":"Heat the water."},{"phase":"","text":"Clean the vessel."}]}', ["A", "B"]);
  assert.equal(a.error, null);
  assert.deepEqual(a.steps, [{ phase: "A", text: "Heat the water." }, { phase: "", text: "Clean the vessel." }]);
  const b = parseAiSteps('Here you go:\n```json\n{"steps":[{"phase":"B","text":"Cool to [TBC: temperature]."}]}\n```', ["A", "B"]);
  assert.equal(b.steps[0].phase, "B");
});

test("unknown phases become general steps; empty and junk steps are dropped", () => {
  const r = parseAiSteps('{"steps":[{"phase":"Z","text":"x"},{"phase":"A","text":"   "},{"text":"No phase key"},{"phase":"A"},null,5]}', ["A"]);
  assert.deepEqual(r.steps, [{ phase: "", text: "x" }, { phase: "", text: "No phase key" }]);
});

test("limits the number and length of steps and squeezes spaces", () => {
  const many = JSON.stringify({ steps: Array.from({ length: MAX_STEPS + 10 }, (_, i) => ({ phase: "", text: "step " + i })) });
  assert.equal(parseAiSteps(many, []).steps.length, MAX_STEPS);
  const long = parseAiSteps(JSON.stringify({ steps: [{ phase: "", text: "a   b\n" + "x".repeat(900) }] }), []);
  assert.equal(long.steps[0].text.length, MAX_TEXT);
  assert.ok(long.steps[0].text.startsWith("a b x"));
});

test("bad answers give a plain error and no steps", () => {
  for (const bad of ["", "sorry, I cannot", "{not json}", '{"steps":"no"}', '{"steps":[]}', '{"steps":[{"text":""}]}']) {
    const r = parseAiSteps(bad, []);
    assert.equal(r.steps.length, 0, bad);
    assert.ok(r.error, bad);
  }
});
