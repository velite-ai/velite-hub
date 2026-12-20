// Daily report for the accounts person: pure rules (tested in tests/accounts-report.test.mjs).
export const COMPANIES = ["VH", "VI", "VP", "VSPL"];
export const BANKS = ["HDFC VH", "HDFC VI", "HDFC VP"];
export const ITEMS = ["GSTR-3B", "GSTR-9", "TDS", "Advance tax", "Rent invoices", "Salary entries", "Reconciliation"];
export const STATUS = { "": "–", not_started: "Not started", in_progress: "In progress", done: "Done" };
export const NEXT = { "": "not_started", not_started: "in_progress", in_progress: "done", done: "" }; // one tap moves to the next status
export const STUCK = ["Nothing", "Waiting for CA or data", "Waiting for party payment", "Waiting for a credit note", "Waiting for someone in the office", "Other"];
export const COUNTS = [
  { key: "pi", label: "Proforma invoices", auto: true },
  { key: "quote", label: "Quotations", auto: true },
  { key: "invoice", label: "Invoices", auto: true },
  { key: "voucher", label: "Payment vouchers", auto: false },
  { key: "marg", label: "Entries in MARG", auto: false },
];

// the Indian day as a UTC range, for created_at / updated_at filters
export function dayRange(iso) {
  const start = new Date(`${iso}T00:00:00+05:30`), end = new Date(start.getTime() + 86400000);
  return [start.toISOString(), end.toISOString()];
}
export const cellKey = (item, company) => `${item}|${company}`;

// what changed today in the tracker, in words: "GSTR-3B VI: In progress → Done"
export function trackerChanges(before, after) {
  const out = [];
  for (const item of ITEMS) for (const c of COMPANIES) {
    const k = cellKey(item, c), a = before[k] || "", b = after[k] || "";
    if (a !== b) out.push(`${item} ${c}: ${STATUS[a]} → ${STATUS[b]}`);
  }
  return out;
}
// items still to do (not done) = the starting list for tomorrow
export function openItems(tracker) {
  const out = [];
  for (const item of ITEMS) {
    const cs = COMPANIES.filter((c) => (tracker[cellKey(item, c)] || "") && tracker[cellKey(item, c)] !== "done");
    if (cs.length) out.push({ key: item, text: `${item} (${cs.join(", ")})` });
  }
  return out;
}
// one list of answers in the same shape every other report uses, so owners read it like any report
export function buildAnswers(s) {
  const a = [], put = (id, label, value, data) => { const v = String(value ?? "").trim(); if (v) a.push({ id, kind: "text", label, value: v, ...(data !== undefined ? { data } : {}) }); };
  put("acc_bank", "Bank updated", s.banks.join(", "), s.banks);
  const counts = COUNTS.map((c) => { const n = String(s.counts[c.key] ?? "").trim(); return n === "" ? null : `${c.label}: ${n}${s.names[c.key]?.length ? ` (${s.names[c.key].join(", ")})` : ""}`; }).filter(Boolean);
  put("acc_counts", "Work made today", counts.join("\n"), { counts: s.counts });
  put("acc_tracker", "Compliance, changed today", trackerChanges(s.before, s.tracker).join("\n"));
  const stuck = [s.stuck && s.stuck !== "Nothing" ? s.stuck : s.stuck, s.stuckNote].filter((x) => x && String(x).trim()).join(": ");
  put("acc_stuck", "What is stuck", stuck, { stuck: s.stuck, stuckNote: s.stuckNote });
  put("acc_tomorrow", "Tomorrow", s.tomorrow.join("\n"), { tomorrow: s.tomorrow });
  put("acc_other", "Anything else", s.other);
  return a;
}
