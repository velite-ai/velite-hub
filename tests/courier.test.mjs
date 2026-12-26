import test from "node:test"; import assert from "node:assert/strict"; import { jsPDF } from "jspdf";
import * as C from "../src/lib/courier.js"; import { drawLabels, labelList } from "../src/lib/courierLabel.js";
test("the type follows from who it goes to", () => { assert.equal(C.typeFor("franchisee"), "fr_sample"); assert.equal(C.typeFor("third_party", true), "tp_goods"); assert.equal(C.typeFor("vendor", true), "vendor"); assert.equal(C.typeFor(null), "other"); });
test("courier company from the docket, and the tracking page", () => {
  assert.equal(C.guessVendor("500720977052"), "Trackon"); assert.equal(C.guessVendor("D4001087562"), "DTDC"); assert.equal(C.guessVendor("CP304380537IN"), "India Post"); assert.equal(C.guessVendor("324794988"), null);
  assert.equal(C.trackOf("Delhivery", "324794988").direct, true); assert.equal(C.trackOf("DTDC SURFACE", "D4001087562").direct, false); assert.equal(C.trackOf("Trackon", ""), null); assert.equal(C.trackOf("Some van", "12"), null); });
test("weights: kg, gram and the sheet's way of writing", () => {
  assert.equal(C.toKg("440", "g"), 0.44); assert.equal(C.toKg("4.5", "kg"), 4.5); assert.equal(C.toKg("", "kg"), null); assert.equal(C.toKg("0", "kg"), null); assert.equal(C.kgText(0.44), "440 g"); assert.equal(C.kgText(17.44), "17.44 kg");
  assert.equal(C.sheetWeight("0.44GM"), 0.44); assert.equal(C.sheetWeight("16.84GM "), 16.84); assert.equal(C.sheetWeight("250GM"), 0.25); assert.equal(C.sheetWeight("7KG (6.32 KG)"), 7); assert.equal(C.sheetWeight("SAMPLE /0.12"), 0.12); assert.equal(C.sheetWeight("V2993"), null); assert.equal(C.sheetWeight("PICKUP DATE 16.10.2026"), null); });
test("warnings never include finished matters", () => {
  const r = { id: 1, to_name: "A", to_address: "X 141 001", sent_on: "2026-12-01", docket_no: "500 1", weight_kg: 1, origin: "hub" }; assert.deepEqual(C.warningsOf(r), []); assert.deepEqual(C.warningsOf(r, [r, { id: 2, docket_no: "5001" }]), ["Docket is on another courier too"]);
  assert.deepEqual(C.warningsOf({ ...r, docket_no: null, origin: "console" }), ["Docket not entered in the Console"]); assert.deepEqual(C.warningsOf({ to_name: "B", origin: "hub" }), ["Address missing"]); assert.deepEqual(C.warningsOf({ to_address: "Moga", origin: "hub" }), ["PIN code missing"]); });
test("names written differently are one party", () => { const L = [{ k: C.nameKey("NEO NEEDS"), kind: "franchisee" }, { k: C.nameKey("DERMAPRIME PVT. LTD."), kind: "third_party" }]; assert.equal(C.matchName("M/s NEO NEEDS ", L).kind, "franchisee"); assert.equal(C.matchName("DERMAPRIME PVT LTD (NELLORE)", L).kind, "third_party"); assert.equal(C.matchName("Someone new", L), null); });
test("spelling mistakes, and names only in the party masters", () => { const L = C.partyNames(["AARAV MEDICAL AGENCY"], ["GALICE LABORATORIES/ GREFITH LIFE SCIENCES PVT. LTD."]).map((x) => ({ ...x, k: C.nameKey(x.name) })); assert.equal(L.length, 3); assert.equal(C.matchName("AARAV MEDCAL AGENCY", L).kind, "franchisee"); assert.equal(C.matchName("Grefith Life Science", L).kind, "third_party"); assert.equal(C.sheetWeight("44.0G", false), 0.044); });
test("the old sheet: goods, samples, dates, repeated numbers and rows not sent yet", () => {
  const rows = [["21", "", "", "COURIER TRACKER"], [], ["S.NO", "Date", "Name", "Address", "Description of Courier", "No. of Units", "Assigned by", "Courier Service Name", "Courier ID", "Couier Date", "Remarks"],
    ["S-1", "11/12/2026", "M/s NEO NEEDS", "BENGALORE", "2CASE +BILL", "2CASE", "P", "TRACKON COURIER ", "500720976764", "11/12/2026", "19KG "], ["S-1", 46367, "PUNE POLYTECH", "PUNE", "EMPTY TUBE", "ENVELOPE", "V", "DTDC SUFACE", "G1\n22", "", "0.10GM"], ["S-9", "23/12/2026", "Ravi", "Bangalore"], ["9", "11/12/2025", "OLD", "X", "Y"]];
  const o = C.parseTracker(rows, [{ id: "a1", name: "Neo Needs", kind: "franchisee" }]); assert.equal(o.length, 3); assert.equal(o[0].type, "fr_goods"); assert.equal(o[0].boxes, 2); assert.equal(o[0].weight_kg, 19); assert.equal(o[0].sent_on, "2026-12-11"); assert.equal(o[0].address_id, "a1"); assert.equal(o[0].sender, "Velite India");
  assert.equal(o[1].type, "vendor"); assert.equal(o[1].docket, "G1"); assert.equal(o[1].packing, "Envelope"); assert.equal(o[1].ref, "S:S-1/2026-12#2"); assert.equal(o[1].service, "Surface"); assert.equal(o[1].on, "2026-12-11"); assert.equal(o[2].sent_on, null); assert.equal(o[2].docket, null); assert.equal(C.parseTracker([["a"]]), null); });
test("delivered date written in the remarks", () => { assert.equal(C.sheetDelivered("Delivered\n2:15 PM Wed, 11th Feb'26 GURGAON"), "2026-02-11"); assert.equal(C.sheetDelivered("In Transit 7:52 AM Wed, 18th Feb'26 AMBALA"), null); });
test("address list from Excel", () => { const o = C.parseAddresses([C.ADDR_HEAD, ["Third-party", "A", "", "Street\nTown", "Pune", "", 411001, 98, "", "A PVT", "yes"], ["", ""]]); assert.equal(o.length, 1); assert.equal(o[0].kind, "third_party"); assert.equal(o[0].pin, "411001"); assert.equal(o[0].needs_check, true); assert.equal(o[0].party, "A PVT"); });
test("labels: one per box, any size, long addresses fit", () => {
  const r = { no: 7, to_name: "M/s LONG NAME PHARMACEUTICALS PRIVATE LIMITED", to_address: Array(9).fill("Plot 12, Industrial Area Phase 2, Near the big temple").join("\n"), to_pin: "141110", to_phone: "98", boxes: 5, packing: "Case", sender: "Velite India" };
  assert.equal(labelList([r]).length, 5); assert.equal(labelList([r], false).length, 1); assert.equal(labelList([{ ...r, packing: "Envelope" }]).length, 1);
  assert.equal(drawLabels({ jsPDF }, [r], "a4x4").getNumberOfPages(), 2); assert.equal(drawLabels({ jsPDF }, [r], "roll").getNumberOfPages(), 5); });
test("message and totals", () => { const r = { type: "tp_sample", to_name: "R", vendor: "Trackon", docket_no: "5001", sent_on: "2026-12-01", contents: "Cream", sender: "Velite Healthcare", charge: 80 }; assert.match(C.shareText(r), /Docket no\.: 5001/); assert.equal(C.byType([r]).tp_sample.charge, 80); assert.equal(C.pick([r], { q: "5001" }).length, 1); assert.equal(C.pick([r], { type: "lab" }).length, 0); });
test("goods from the Console without a docket join their row in the old sheet, once", () => {
  const g = (id, to_name, sent_on, more) => ({ id, to_name, sent_on, vendor: "Trackon", origin: "console", docket_no: null, ...more }), r = (name, on, docket, more) => ({ name, on, sent_on: on, docket, vendor: "Trackon", type: "fr_goods", contents: "1CASE +BILL", ...more });
  const ids = (rows, goods) => C.joinGoods(rows, goods).map((x) => x.join_id || null);
  assert.deepEqual(ids([r("M/s VIKAS PHARMA", "2026-11-03", "1"), r("VIKAS PHARMA", "2026-11-04", "2")], [g("a", "VIKAS PHARMA", "2026-11-04")]), [null, "a"]);
  assert.deepEqual(ids([r("NEO NEEDS", "2026-09-19", "3")], [g("b", "NEO NEEDS", "2026-10-08")]), ["b"]); assert.deepEqual(ids([r("NEO NEEDS", "2026-09-19", "3")], [g("b", "NEO NEEDS", "2026-10-09")]), [null]);
  assert.deepEqual(ids([r("NEO NEEDS", "2026-11-04", "4")], [g("c", "NEO NEEDS", "2026-11-04", { vendor: "DTDC" })]), [null]); assert.deepEqual(ids([r("NEO NEEDS", "2026-11-04", "4")], [g("c", "NEO NEEDS", "2026-11-04", { sheet_ref: "S:1" })]), [null]);
  assert.deepEqual(ids([r("NEO NEEDS", "2026-11-04", "5", { type: "fr_sample" })], [g("d", "NEO NEEDS", "2026-11-04")]), [null]); assert.deepEqual(ids([r("NEO NEEDS", "2026-11-04", "77")], [g("e", "NEO NEEDS", "2026-11-04"), g("f", "X", "2026-11-04", { docket_no: "77" })]), [null]); });
test("not delivered yet: more than 5 days, from December only, nothing already closed", () => {
  const r = (no, sent_on, x) => ({ no, to_name: "P" + no, sent_on, ...x }), rows = [r(1, "2026-12-20"), r(2, "2026-12-21"), r(3, "2026-11-30"), r(4, "2026-12-01"), r(5, "2026-12-05", { delivered_on: "2026-12-08" }), r(6, "2026-12-05", { returned_on: "2026-12-08" }), r(7, null), r(8, "2026-12-05", { cancelled_at: "x" })];
  assert.deepEqual(C.notDelivered(rows, "2026-12-26").map((x) => x.no), [4, 1]); assert.equal(C.daysSince("2026-12-30", "2027-01-02"), 3);
  assert.equal(C.doneBad([rows[0]], "2026-12-20", "2026-12-26"), null); assert.match(C.doneBad([rows[0]], "2026-12-27", "2026-12-26"), /future/); assert.match(C.doneBad([rows[3], rows[0]], "2026-12-10", "2026-12-26"), /P1 was sent after/); assert.match(C.doneBad([rows[0]], "", "2026-12-26"), /choose/);
});
test("handover list: one company, one day, with totals", () => {
  const r = (no, vendor, x) => ({ no, vendor, to_name: "P" + no, to_city: "Delhi", to_pin: "110001", sent_on: "2026-12-26", boxes: 2, packing: "Box", weight_kg: 1.1, docket_no: "D" + no, ...x });
  const h = C.handover([r(2, "DTDC"), r(1, "DTDC", { docket_no: null, boxes: null, weight_kg: 0.2 }), r(3, "Trackon"), r(4, "DTDC", { sent_on: "2026-12-25" }), r(5, "DTDC", { cancelled_at: "x" })], "2026-12-26");
  assert.deepEqual(Object.keys(h).sort(), ["DTDC", "Trackon"]); assert.deepEqual(C.handoverRows(h.DTDC), [[1, "", "P1", "Delhi - 110001", "1 Box", "200 g"], [2, "D2", "P2", "Delhi - 110001", "2 Box", "1.1 kg"]]); assert.deepEqual(C.handoverTotal(h.DTDC), ["", "", "Total: 2 couriers", "", "3 pcs", "1.3 kg"]);
});
test("addresses found elsewhere in the Hub: same party only, once, with the PIN", () => {
  const f = (name, address, x) => ({ src: "S", name, address, ...x }); const out = C.addressIdeas("M/s AAKRITI PHARMA", [f("AAKRITI SKIN WORLD", "9 Other Road, Agra 282001"), f("Aakriti Pharma Pvt Ltd", "12 MG Road, Agra - 282 001"), f("AAKRITI PHARMA", "12 MG ROAD AGRA 282001"), f("AAKRITI", "Agra")]);
  assert.equal(out[0].pin, "282001"); assert.equal(out[0].near, 2); assert.ok(!out.some((x) => x.address === "Agra")); assert.equal(out.filter((x) => /12 MG/i.test(x.address)).length, 1);
  assert.deepEqual(C.addressIdeas("RIYA MEDICAL", [f("RIYANSH TRADERS", "1 Long Street, Pune 411001")]), []); assert.equal(C.addressIdeas("X CO", [f("X CO", "Mobile 9888926869 road")]).length, 0);
});
test("label and envelope sizes: fixed and added by the team", async () => {
  const { allSizes, toMm, sizeBad } = await import("../src/lib/courierLabel.js");
  assert.equal(toMm("4", "inch"), 101.6); assert.equal(toMm("10.5", "cm"), 105); assert.equal(toMm("x", "mm"), null); assert.equal(toMm("", "mm"), null);
  assert.equal(sizeBad("Brown", 254, 114.3), null); assert.match(sizeBad("Brown", 4, 6), /between 40 and 450/); assert.match(sizeBad("", 100, 100), /name/); assert.match(sizeBad("Brown", null, 100), /numbers/);
  const r = { no: 7, sender: "Velite India", to_name: "VERY LONG NAME PHARMACEUTICALS AND HEALTHCARE PRIVATE LIMITED", to_contact: "Mr A", to_address: Array.from({ length: 7 }, (_, i) => `Line ${i} of a long address near the old market`).join("\n"), to_city: "Delhi", to_pin: "110001", to_phone: "9888926869", boxes: 2, packing: "Box" };
  for (const s of allSizes([{ id: "o1", name: "Tiny", kind: "label", w_mm: "75.0", h_mm: "50.0" }, { id: "o2", name: "Tall", kind: "envelope", w_mm: 110, h_mm: 220 }, { id: "o3", name: "Wide", kind: "label", w_mm: 150, h_mm: 100 }, { id: "o4", name: "Small env", kind: "envelope", w_mm: 160, h_mm: 90 }])) {
    const low = []; const P = function (o) { const d = new jsPDF(o), f = d.text; d.text = function (...a) { low.push([a[1], a[2]]); return f.apply(this, a); }; return d; };
    const d = drawLabels({ jsPDF: P }, [r], s), W = d.internal.pageSize.getWidth(), H = d.internal.pageSize.getHeight(); assert.ok(low.length > 8, s.name);
    if (s.w_mm) { assert.ok(Math.abs(W - s.w) < 1 && Math.abs(H - s.h) < 1, `${s.name} page ${W}x${H}`); assert.equal(d.getNumberOfPages(), 2); }
    assert.ok(low.every(([x, y]) => x >= 0 && x < W && y > 0 && y < H), `${s.name}: text off the page`);
  }
});
