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

import { exactMatches } from "../src/lib/partyLinks.js";
test("bulk: only exact, unambiguous, unlinked matches", () => {
  const parties = [
    { kind: "third_party", key: "a", values: { name: "ABC PHARMA", city: "Ludhiana", gstin: "" } },
    { kind: "third_party", key: "b", values: { name: "Twin Traders", city: "Pune" } },
    { kind: "third_party", key: "b2", values: { name: "TWIN TRADERS", city: "Pune" } },
    { kind: "third_party", key: "c", values: { name: "Solo Agency", city: "" } },
    { kind: "third_party", key: "d", values: { name: "Dup Target", city: "Agra" } },
    { kind: "franchisee", key: "F1", values: { name: "Zed Medical", gstin: "03ABCDE1234F1Z5" } },
  ];
  const recs = [
    { ref: "1", name: "ABC Pharma Pvt Ltd", city: "LUDHIANA" },       // same name and city: yes
    { ref: "2", name: "Twin Traders", city: "Pune" },                 // two equal parties: no
    { ref: "3", name: "Solo Agency" },                                // same name only: no
    { ref: "4", name: "Anything", gstin: "03ABCDE1234F1Z5" },         // same GSTIN: yes
    { ref: "5", name: "Dup Target", city: "Agra" },                   // two records for one party: no
    { ref: "6", name: "DUP TARGET", city: "agra" },
  ];
  const m = exactMatches(recs, parties);
  assert.deepEqual(m.map((x) => x.rec.ref + ">" + x.party.key).sort(), ["1>a", "4>F1"]);
  assert.deepEqual(exactMatches(recs, parties, new Set(["third_party:a"])).map((x) => x.rec.ref), ["4"]);
});
