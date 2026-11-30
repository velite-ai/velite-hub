// Run with: node tests/bis-parse.test.mjs
import assert from "node:assert/strict";
import { bisDate, splitCommittee, parseBisDetails, parseCommitteeLine } from "../worker/bis/parse.mjs";

assert.equal(bisDate("29 Jan, 2027"), "2027-01-29"); assert.equal(bisDate("3 Jan, 2027"), "2027-01-03"); assert.equal(bisDate("junk"), null);
assert.equal(splitCommittee("CHD 35 -Air Quality Methods for Measurement", "CHD 35 - Air Quality"), "Methods for Measurement");

// text as shown on bis.gov.in (read 30 Nov 2026)
const page = `Skip to main content WC Drafts Details Home Documents (09) CHD 35 (35865) WC Revision Committee Name: CHD 35 -Air Quality Methods for Measurement of Air Pollution Part 15 Mass Concentration of Particulate Matter Section 1 Aerosol light scattering method Last date of comment: 29 Jan, 2027 ICS No.: 19.120 View Details Download CHD 35 (35866) WC Revision Committee Name: CHD 35 -Air Quality Methods For Measurement Of Air Pollution Part 20 Carbon disulphide (First Revision) Last date of comment: 29 Jan, 2027 ICS No.: 13.040.40 View Details Download CHD 35 (35698) WC New Committee Name: CHD 35 -Air Quality Indoor air Part 16 Detection and enumeration of moulds — Sampling by filtration Last date of comment: 24 Dec, 2026 ICS No.: 13.040.20 View Details Download Load More Bureau of Indian Standards Address: 9 Bahadur Shah Zafar Marg`;
const docs = parseBisDetails(page, "CHD 35 - Air Quality", "CHEMICAL DEPARTMENT (CHD)");
assert.equal(docs.length, 3);
assert.deepEqual([docs[0].doc_no, docs[0].kind, docs[0].comment_by, docs[0].ics], ["CHD 35 (35865) WC", "Revision", "2027-01-29", "19.120"]);
assert.ok(docs[0].title.startsWith("Methods for Measurement of Air Pollution Part 15")); assert.ok(!docs[0].title.includes("Committee Name"));
assert.equal(docs[2].kind, "New"); assert.equal(docs[2].comment_by, "2026-12-24"); assert.ok(docs[2].title.includes("moulds — Sampling by filtration"));
const soap = parseBisDetails(`Documents (01) CHD 25 (35739) WC Amendment Committee Name: CHD 25 -Soaps, Detergents And Surface Active Agents Liquid Toilet Cleaner Hydrochloric Acid Based Specification Second Revision Amendment -1 Last date of comment: 03 Jan, 2027 ICS No.: 71.100.40 View Details Download Bureau of Indian Standards Address:`, "CHD 25 - Soaps, Detergents And Surface Active Agents", "CHEMICAL DEPARTMENT (CHD)");
assert.equal(soap.length, 1); assert.equal(soap[0].kind, "Amendment"); assert.equal(soap[0].comment_by, "2027-01-03"); assert.equal(soap[0].title, "Liquid Toilet Cleaner Hydrochloric Acid Based Specification Second Revision Amendment -1");
assert.deepEqual(parseBisDetails("nothing here", "X", "Y"), []);
assert.deepEqual(parseCommitteeLine("CHD 25 - Soaps, Detergents", " 1 "), { name: "CHD 25 - Soaps, Detergents", count: 1 }); assert.equal(parseCommitteeLine("X", "abc"), null);
console.log("bis-parse tests passed");
