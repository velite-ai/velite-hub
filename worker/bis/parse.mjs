// BIS draft standards (wide circulation drafts open for comments): turning the text of a committee page into records. Pure functions.

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "");

// "29 Jan, 2027" -> "2027-01-29"
export function bisDate(s) {
  const m = /^(\d{1,2})\s+([A-Za-z]{3})[a-z]*,?\s+(\d{4})$/.exec(String(s || "").trim());
  if (!m || !MONTHS[m[2].toLowerCase()]) return null;
  return `${m[3]}-${String(MONTHS[m[2].toLowerCase()]).padStart(2, "0")}-${m[1].padStart(2, "0")}`;
}

// The card text starts with the committee name; the title follows it. Cut after the committee name (spacing and dashes differ between the list and the card).
export function splitCommittee(text, committeeName) {
  const want = norm(committeeName); let acc = "";
  for (let i = 0; i < text.length; i++) { acc += norm(text[i]); if (acc === want) return text.slice(i + 1).trim(); if (acc.length > want.length) break; }
  return text.trim();
}

// text: the visible text of a committee page (after "Documents (nn)"); committeeName / department come from the list the worker clicked.
export function parseBisDetails(pageText, committeeName, department) {
  const t = String(pageText || "").replace(/\s+/g, " ");
  const start = t.search(/Documents\s*\(\d+\)/); if (start < 0) return [];
  let body = t.slice(start).replace(/^Documents\s*\(\d+\)\s*/, "");
  const end = body.search(/\bLoad More\b|Bureau of Indian Standards Address/); if (end >= 0) body = body.slice(0, end);
  const out = [];
  for (const seg of body.split(/View Details\s+Download/)) {
    const m = /(\S.*?\(\d+\)\s*WC)\s*([A-Za-z ]*?)\s*Committee Name:\s*(.*?)\s*Last date of comment:\s*(\d{1,2}\s+[A-Za-z]+,?\s+\d{4})\s*ICS No\.?:\s*([\d.]*)/.exec(seg.trim());
    if (!m) continue;
    const title = splitCommittee(m[3], committeeName).replace(/\s+/g, " ");
    if (!title) continue;
    out.push({ doc_no: m[1].replace(/\s+/g, " ").trim(), kind: (m[2] || "").trim() || null, committee: committeeName, department, title, comment_by: bisDate(m[4]), ics: m[5] || null });
  }
  return out;
}

// Committees and their draft counts from the list page: [{name, count}]
export function parseCommitteeLine(name, countText) {
  const count = parseInt(String(countText).replace(/[^\d]/g, ""), 10);
  return Number.isFinite(count) && name ? { name: String(name).replace(/\s+/g, " ").trim(), count } : null;
}
