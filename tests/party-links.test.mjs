import test from "node:test"; import assert from "node:assert/strict";
import { normName, score, suggestRecords, suggestParties, mismatches, findRecords } from "../src/lib/partyLinks.js";

test("names compare without punctuation and Pvt Ltd endings", () => {
  assert.equal(normName("A.B. Pharma Pvt. Ltd."), normName("AB PHARMA PRIVATE LIMITED"));
  assert.equal(normName("Shree & Sons"), normName("SHREE AND SONS"));
});
test("GSTIN is the strongest match, then name, then similar name", () => {
  assert.equal(score({ name: "X", gstin: "03ABCDE1234F1Z5" }, { name: "Totally Different", gstin: "03abcde1234f1z5" }).score, 100);
  assert.equal(score({ name: "Aarav Medical Agency", city: "Gwalior" }, { name: "AARAV MEDICAL AGENCY", city: "gwalior" }).score, 90);
  assert.equal(score({ name: "Aarav Medical Agency" }, { name: "AARAV MEDICAL AGENCY" }).score, 80);
  assert.equal(score({ name: "Aarav Medical" }, { name: "Aarav Medical Agency Gwalior" }).why, "Similar name");
  assert.equal(score({ name: "Apple Agencies" }, { name: "Banana Traders" }), null);
});
test("short names are never matched as 'similar'", () => {
  assert.equal(score({ name: "AK" }, { name: "AK Pharma Distributors" }), null);
});
test("suggestions skip records already linked and are best-first", () => {
  const rows = [{ ref: "1", name: "ABC PHARMA", city: "Ludhiana" }, { ref: "2", name: "ABC Pharma Distributors" }, { ref: "3", name: "Other" }];
  const s = suggestRecords({ name: "ABC Pharma", city: "Ludhiana" }, rows);
  assert.deepEqual(s.map((x) => x.row.ref), ["1", "2"]);
  assert.deepEqual(suggestRecords({ name: "ABC Pharma", city: "Ludhiana" }, rows, new Set(["1"])).map((x) => x.row.ref), ["2"]);
});
test("a record's best master party", () => {
  const parties = [{ kind: "third_party", key: "a", values: { name: "ABC PHARMA", gstin: "" } }, { kind: "franchisee", key: "F1", values: { name: "Zed", gstin: "03ABCDE1234F1Z5" } }];
  assert.equal(suggestParties({ name: "Something", gstin: "03ABCDE1234F1Z5" }, parties)[0].party.key, "F1");
  assert.equal(suggestParties({ name: "abc pharma pvt ltd" }, parties)[0].party.key, "a");
});
test("mismatches only compare what both sides have", () => {
  assert.deepEqual(mismatches({ gstin: "", phone: "98765 43210", city: "Ludhiana" }, { gstin: "03ABCDE1234F1Z5", phone: "+91 9876543210", city: "LUDHIANA" }), []);
  const m = mismatches({ gstin: "03ABCDE1234F1Z5", phone: "9876543210", city: "Ludhiana", email: "a@b.in" }, { gstin: "03ABCDE1234F2Z5", phone: "9999999999", city: "Jalandhar", email: "A@B.IN" });
  assert.deepEqual(m.map((x) => x.field), ["GSTIN", "Phone", "City"]);
});
test("search needs two characters", () => {
  const rows = [{ name: "ABC", city: "X" }, { name: "Alpha", city: "Y" }];
  assert.deepEqual(findRecords(rows, "a"), []); assert.equal(findRecords(rows, "alp").length, 1);
});
