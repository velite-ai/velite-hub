import test from "node:test"; import assert from "node:assert/strict";
import { dayStats, warnings, history, istDate, addDays, isGoing, isBalance, isConsoleLinked, needsLr, matchTransporter } from "../src/lib/dispatch.js";
const D = "2026-12-18";
const E = (o) => ({ source: "tp", party_name: "A", cases: 1, plan_date: null, dispatched_on: null, cancelled_at: null, ...o });
test("going, gone, to go and balance", () => {
  const rows = [E({ cases: 10, plan_date: D }), E({ cases: 4, plan_date: D, dispatched_on: D }), E({ cases: 7 }), E({ cases: 3, source: "fr", plan_date: D, party_name: "B" }), E({ cases: 9, plan_date: "2026-12-19" })];
  const s = dayStats(rows, D);
  assert.equal(s.all.going, 17); assert.equal(s.all.bills, 3); assert.equal(s.all.gone, 4); assert.equal(s.all.toGo, 13);
  assert.equal(s.all.balance, 16); // 7 not ticked + 9 ticked for tomorrow
  assert.equal(s.all.ready, 29); // everything not yet dispatched
  assert.equal(s.fr.going, 3); assert.equal(s.tp.going, 14);
});
test("a tick from an earlier day carries forward until dispatched", () => {
  const e = E({ cases: 5, plan_date: "2026-12-16" });
  assert.equal(isGoing(e, D), true); assert.equal(isBalance(e, D), false);
  assert.equal(isGoing({ ...e, dispatched_on: "2026-12-17" }, D), false);
});
test("cancelled rows never count; one row is one bill; parties are distinct", () => {
  const rows = [E({ cases: 2, plan_date: D, party_name: "Diamond  Lifescience" }), E({ cases: 3, plan_date: D, party_name: "DIAMOND LIFESCIENCE" }), E({ cases: 50, plan_date: D, cancelled_at: "x" })];
  const s = dayStats(rows, D).all; assert.equal(s.going, 5); assert.equal(s.bills, 2); assert.equal(s.parties, 1);
});
test("warnings", () => {
  assert.deepEqual(warnings({ pi_shared: true, amount: 100, received: 100, instruction: "BY HAND" }), []);
  const w = warnings({ pi_shared: false, amount: 100, received: 40 }).map((x) => x.key); assert.deepEqual(w, ["pi", "pay", "how"]);
  assert.deepEqual(warnings({ pi_shared: true, instruction: "X" }), []); // no amount: no payment warning
});
test("history groups dispatched rows by day", () => {
  const rows = [E({ cases: 4, dispatched_on: D }), E({ cases: 6, source: "fr", party_name: "Z", dispatched_on: D }), E({ cases: 2, dispatched_on: "2026-12-17" }), E({ cases: 9 })];
  const h = history(rows, "2026-12-01", D); assert.equal(h.length, 2); assert.equal(h[0].boxes, 10); assert.equal(h[0].bills, 2); assert.equal(h[0].fr, 6);
});
test("India date", () => { assert.equal(istDate(new Date("2026-12-17T20:00:00Z")), "2026-12-18"); assert.equal(addDays("2026-12-31", 1), "2027-01-01"); });

test("carrier names are matched to one list", () => {
  const L = ["VRL LOGISTICS", "TRACKON SURFACE COURIER", "TRACKON AIR COURIER", "BY HAND"];
  assert.deepEqual(matchTransporter("  vrl   logistics ", L), { kind: "match", name: "VRL LOGISTICS" });
  assert.deepEqual(matchTransporter("VRL", L), { kind: "match", name: "VRL LOGISTICS" });
  assert.equal(matchTransporter("trackon", L).kind, "ambiguous");
  assert.deepEqual(matchTransporter("tci express", L), { kind: "new", name: "TCI EXPRESS" });
  assert.equal(matchTransporter("   ", L).kind, "none");
  assert.deepEqual(matchTransporter("by hand", L), { kind: "match", name: "BY HAND" });
});
test("console-linked bills and a missing LR", () => {
  assert.equal(isConsoleLinked({ source: "fr", fr_order_id: "VO-1" }), true);
  assert.equal(isConsoleLinked({ source: "fr", fr_order_id: null }), false);
  assert.equal(isConsoleLinked({ source: "tp", fr_order_id: "x" }), false);
  assert.equal(needsLr({ dispatched_on: D, transporter: "TCI", lr_no: null }), true);
  assert.equal(needsLr({ dispatched_on: D, transporter: "TCI", lr_no: "123" }), false);
  assert.equal(needsLr({ dispatched_on: D, transporter: "BY HAND", lr_no: null }), false);
  assert.equal(needsLr({ dispatched_on: D, transporter: null, lr_no: null }), false);
  assert.equal(needsLr({ dispatched_on: null, transporter: "TCI", lr_no: null }), false);
});
