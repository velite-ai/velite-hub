import test from "node:test"; import assert from "node:assert/strict";
import { summarise, rowVariance, downtimeByReason, hm } from "../src/lib/prodReport.js";
const rows = [
  { floor: "ground", status: "done", planned_kg: 100, output_kg: 96, downtime_min: 30 },
  { floor: "ground", status: "in_progress", planned_kg: 50, downtime_min: 0 },
  { floor: "first", status: "cancelled", planned_kg: 80 },
  { floor: "first", status: "planned", planned_kg: 40, downtime_min: 0 },
];
test("summary", () => { const s = summarise(rows); assert.equal(s.ground.batches, 2); assert.equal(s.ground.done, 1); assert.equal(s.ground.yieldPct, 96); assert.equal(s.first.cancelled, 1); assert.equal(s.all.plannedKg, 190); assert.equal(s.all.downtime, 30); assert.equal(s.all.donePct, 33); });
test("variance", () => { assert.equal(rowVariance(rows[0]), -4); assert.equal(rowVariance(rows[1]), null); });
test("reasons", () => { assert.deepEqual(downtimeByReason([{ reason: "power_cut", minutes: 10 }, { reason: "breakdown", minutes: 40 }, { reason: "power_cut", minutes: 5 }]), [["breakdown", 40], ["power_cut", 15]]); });
test("hm", () => { assert.equal(hm(45), "45 min"); assert.equal(hm(135), "2 h 15 min"); });
