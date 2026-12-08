// Run with: node tests/npd.test.mjs
import assert from "node:assert/strict";
import { stageOfOld, isLive, idleDays, isStuck, formulaTotal, totalState, totalText, usageWarning, batchSheet, nextVersion, latestFormula, trialState, lastTouched } from "../src/lib/npd.js";

assert.equal(stageOfOld("idea_intake"), "idea"); assert.equal(stageOfOld("feasibility"), "idea"); assert.equal(stageOfOld("formulation"), "formulating"); assert.equal(stageOfOld("formula_development"), "formulating");
assert.equal(stageOfOld("validation"), "checks"); assert.equal(stageOfOld("packaging_development"), "checks"); assert.equal(stageOfOld("launch_readiness"), "launch"); assert.equal(stageOfOld("nonsense"), "idea");
assert.equal(isLive({ status: "active" }), true); assert.equal(isLive({ status: "closed" }), false); assert.equal(isLive({ status: "active", deleted_at: "2026-01-01" }), false);

const today = "2026-12-09";
assert.equal(lastTouched({ updated_at: "2026-09-01T10:00:00Z" }, ["2026-11-20T09:00:00Z", null]), "2026-11-20");
assert.equal(idleDays({ updated_at: "2026-09-10T00:00:00Z" }, [], today), 90);
assert.equal(isStuck({ status: "active", updated_at: "2026-09-10T00:00:00Z" }, [], today), true);
assert.equal(isStuck({ status: "active", updated_at: "2026-09-10T00:00:00Z" }, ["2026-12-01"], today), false);     // a recent trial counts as activity
assert.equal(isStuck({ status: "on_hold", updated_at: "2026-01-01T00:00:00Z" }, [], today), false); assert.equal(isStuck({ status: "closed", updated_at: "2026-01-01T00:00:00Z" }, [], today), false);

const lines = [{ percentage: 78 }, { percentage: "5" }, { percentage: 10 }, { percentage: 0.9 }, { percentage: 0.1 }, { percentage: 6 }];
assert.equal(formulaTotal(lines), 100); assert.equal(totalState(100), "ok"); assert.equal(totalText(100), "Total 100.00%");
assert.equal(totalState(formulaTotal([{ percentage: 100.25 }])), "high"); assert.equal(totalText(100.25), "Total 100.25%: 0.25% too much"); assert.equal(totalText(97), "Total 97.00%: 3.00% short");
assert.equal(formulaTotal([{ percentage: 33.33 }, { percentage: 33.33 }, { percentage: 33.34 }]), 100);                    // decimals do not drift
assert.match(usageWarning({ percentage: 12, ingredient_name: "Niacinamide" }, { usage_max: 10, inci_name: "Niacinamide" }), /above the usual maximum of 10%/);
assert.match(usageWarning({ percentage: 0.5 }, { usage_min: 2, inci_name: "X" }), /below the usual minimum/); assert.equal(usageWarning({ percentage: 5 }, { usage_min: 2, usage_max: 10 }), null); assert.equal(usageWarning({ percentage: 5 }, null), null);
assert.deepEqual(batchSheet([{ percentage: 78 }, { percentage: 0.1 }], 5).map((l) => l.grams), [3900, 5]);
assert.equal(nextVersion([]), 1); assert.equal(nextVersion([{ version_number: 1 }, { version_number: 3 }]), 4); assert.equal(latestFormula([{ version_number: 1, id: "a" }, { version_number: 3, id: "b" }]).id, "b"); assert.equal(latestFormula([]), null);
assert.equal(trialState({ trial_status: "open", decision: null }).key, "open"); assert.equal(trialState({ trial_status: "open", decision: "rejected" }).key, "rejected"); assert.equal(trialState({ decision: "pass" }).key, "pass"); assert.equal(trialState({ decision: "modify_formula" }).key, "change");
console.log("npd tests passed");

// eight old-app stages
{
  const m = await import("../src/lib/npd.js");
  const eq = (await import("node:assert")).strictEqual;
  eq(m.STAGES8.length, 8);
  eq(m.stageKey({ legacy_stage: "formulation", stage: "formulating" }), "formulation");
  eq(m.stageKey({ legacy_stage: null, stage: "checks" }), "validation");
  eq(JSON.stringify(m.stagePatch("launched")), JSON.stringify({ legacy_stage: "launched", stage: "launch" }));
  console.log("npd stages ok");
}
