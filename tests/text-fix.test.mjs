import assert from "node:assert/strict";
import { fixText } from "../supabase/functions/reg-watch/text.js";
const mojibake = (s, n = 1) => { let t = s; for (let k = 0; k < n; k++) t = Buffer.from(t, "utf8").toString("latin1"); return t; };
assert.equal(fixText("Plain title, nothing odd (G.S.R. 985(E))"), "Plain title, nothing odd (G.S.R. 985(E))");
assert.equal(fixText("Fuses ( Mainly ) â€” Examples"), "Fuses ( Mainly ) — Examples");            // Windows-1252 style
assert.equal(fixText("2026.10.28 G.S.R. 954(E)_Draftâ\u0080\u008b Amendment of Rule 43A"), "2026.10.28 G.S.R. 954(E)_Draft Amendment of Rule 43A"); // hidden zero-width space
assert.equal(fixText("Notification of Government Analysts, Kasauli.â\u0080\u008b"), "Notification of Government Analysts, Kasauli.");
assert.equal(fixText("theft of LantusÂ® SoloStarÂ® (râ\u0080\u0091DNA origin)"), "theft of Lantus® SoloStar® (r‑DNA origin)");
assert.equal(fixText("Rule 121 Ã¢\u0082\u0080\u0093 Test for Pyrogen".replace("\u0082\u0080\u0093", "Â\u0080Â\u0093")), "Rule 121 – Test for Pyrogen"); // encoded twice
assert.equal(fixText(mojibake("Rule 121 – Test", 2)), "Rule 121 – Test");
assert.equal(fixText("Correct dash — and ® stay"), "Correct dash — and ® stay");                // already fine
assert.equal(fixText("Mixed ® fine and â€” broken"), "Mixed ® fine and — broken");
assert.equal(fixText("  spaced   out "), "spaced out");
console.log("text-fix tests passed");
