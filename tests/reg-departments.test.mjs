import assert from "node:assert/strict";
import { departmentsOf, sectionsByDepartment, departmentCounts, isRecent } from "../src/lib/regDepartments.js";

assert.deepEqual(departmentsOf({ tags: ["Manufacturing licence"] }), ["regulatory"]);
assert.deepEqual(departmentsOf({ tags: ["Packaging / EPR", "BIS standards", "PCD 12 - Plastics"] }), ["quality", "packaging"]);
assert.deepEqual(departmentsOf({ tags: ["Personal care / cosmetics standard"] }), ["quality", "rnd"]);
assert.deepEqual(departmentsOf({ tags: [], source_id: "dgft_notifications" }), ["export"]);
assert.deepEqual(departmentsOf({ tags: [], source_id: "cdsco_notices" }), ["other"]);
assert.deepEqual(departmentsOf({ tags: ["Drug pricing (NPPA / DPCO)"], departments: ["regulatory", "pricing"] }), ["regulatory", "pricing"]);
assert.deepEqual(departmentsOf({ tags: ["Cosmetics"], departments: ["bogus"] }), ["regulatory"]);

const today = "2026-11-30";
assert.equal(isRecent({ published_on: "2026-11-20" }, today), true);
assert.equal(isRecent({ published_on: "2026-09-01" }, today), false);
assert.equal(isRecent({ published_on: "2026-09-01", comment_by: "2026-12-10" }, today), true);
assert.equal(isRecent({ published_on: "2026-09-01", comment_by: "2026-11-01" }, today), false);

const rows = [
  { id: 1, tags: ["Export / import"], published_on: "2026-11-29", relevance: "medium" },
  { id: 2, tags: ["Export schemes / trade policy"], published_on: "2026-08-01", relevance: "high" },
  { id: 3, tags: ["Manufacturing licence"], published_on: "2026-11-27", relevance: "medium" },
  { id: 4, tags: ["BIS standards"], published_on: "2026-10-01", comment_by: "2026-12-05", relevance: "high" },
  { id: 5, tags: [], source_id: "cdsco_notices", published_on: "2026-11-01", relevance: "low" },
];
const s = sectionsByDepartment(rows, today);
assert.deepEqual(s.map((x) => x.id), ["regulatory", "quality", "export", "other"]);
const ex = s.find((x) => x.id === "export");
assert.equal(ex.count, 2); assert.equal(ex.high, 1); assert.deepEqual(ex.recent.map((r) => r.id), [1]); assert.deepEqual(ex.older.map((r) => r.id), [2]);
assert.equal(s.find((x) => x.id === "quality").nextDeadline, "2026-12-05");
assert.deepEqual(departmentCounts(rows), { export: 2, regulatory: 1, quality: 1, other: 1 });
console.log("reg-departments tests passed");
