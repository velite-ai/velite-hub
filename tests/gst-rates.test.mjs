import test from "node:test"; import assert from "node:assert/strict";
import { gstKey, hsnOk, lineGst, hsnRate, gstDoubts, gstWarnings } from "../src/lib/gstRates.js";
const list = [{ key: "RVH17", approval_no: "RVH-17", hsn: "33049990", gst: 18 }, { key: "RVH30", approval_no: "RVH-30", sug_hsn: "33051090", sug_gst: 5 }, { key: "RVH31", approval_no: "RVH-31", sug_hsn: "33051090", sug_gst: 18 }, { key: "VP7", approval_no: "VP7" }];
test("a product is found by approval number however it is typed, else by name without pack size", () => { assert.equal(gstKey("rvh - 17", "x"), "RVH17"); assert.equal(gstKey("", "Foam Wash 100 ml"), "N:foamwash"); });
test("confirmed rate wins, then Zoho, and an unknown product stays empty (never 5% by itself)", () => {
  assert.deepEqual(lineGst(list, { approval_no: "RVH-17" }), { hsn: "33049990", gst: 18, src: "confirmed" });
  assert.equal(lineGst(list, { approval_no: "RVH-30" }).src, "suggested"); assert.deepEqual(lineGst(list, { approval_no: "VP7" }), { hsn: "", gst: "", src: "none" }); assert.equal(lineGst([], { approval_no: "RVH-1" }).gst, ""); });
test("rate of an HSN: only when all agree", () => { assert.equal(hsnRate(list, "33049990"), 18); assert.equal(hsnRate(list, "33051090"), null); assert.equal(hsnRate(list, "3304"), null); });
test("doubts and warnings", () => {
  assert.equal(hsnOk("3033049930049029"), false); assert.ok(gstDoubts({ approval_no: "RVH-1" }, { hsn: "30049029", gst: 5 })[0].includes("medicine HSN"));
  assert.equal(gstDoubts({ approval_no: "VP7" }, { hsn: "30049029", gst: 5 }).length, 0);
  const L = [{ approval_no: "RVH-17", product_name: "SUN" }]; assert.equal(gstWarnings(list, L, [{ hsn: "33049990", gst: 18 }]).length, 0); assert.match(gstWarnings(list, L, [{ hsn: "33049990", gst: 5 }])[0], /confirmed 18%/); });
