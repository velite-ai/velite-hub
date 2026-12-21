// SOP steps: [{ phase: "A" or "", text }]. Counting the open [TBC: …] gaps, grouping steps by phase for display, moving steps.

// How many "[TBC: …]" gaps the owner still has to fill in.
export const tbcCount = (steps) => (steps || []).reduce((n, s) => n + ((String(s.text || "").match(/\[TBC[^\]]*\]/gi) || []).length), 0);

// Split a text into plain and [TBC] parts, so the screen can colour the gaps.
export function tbcParts(text) {
  const out = []; let last = 0; const re = /\[TBC[^\]]*\]/gi; let m;
  const t = String(text || "");
  while ((m = re.exec(t))) { if (m.index > last) out.push({ t: t.slice(last, m.index), tbc: false }); out.push({ t: m[0], tbc: true }); last = m.index + m[0].length; }
  if (last < t.length) out.push({ t: t.slice(last), tbc: false });
  return out;
}

// Consecutive steps of the same phase form one block, in the order written: [{ phase, name, steps:[{...step, n}] }]. n is the step's number in the whole list (1-based).
export function runs(steps, phases) {
  const name = new Map((phases || []).map((p) => [p.id, p.name]));
  const out = [];
  (steps || []).forEach((s, i) => {
    const ph = s.phase || "";
    const last = out[out.length - 1];
    const item = { ...s, n: s.n ?? i + 1 };
    if (last && last.phase === ph) last.steps.push(item);
    else out.push({ phase: ph, name: ph ? name.get(ph) || ph : "", steps: [item] });
  });
  return out;
}

export function moveStep(steps, i, dir) {
  const a = [...steps]; const j = i + dir;
  if (j < 0 || j >= a.length) return a;
  [a[i], a[j]] = [a[j], a[i]];
  return a;
}

// Checks before saving: every step needs text (up to 600 characters), at most 80 steps.
export function checkSteps(steps) {
  if ((steps || []).length > 80) return "Use up to 80 steps";
  for (let i = 0; i < (steps || []).length; i++) {
    const t = String(steps[i].text || "").trim();
    if (!t) return `Step ${i + 1} is empty`;
    if (t.length > 600) return `Step ${i + 1} is too long (600 characters at most)`;
  }
  return null;
}

const escH = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// Printable SOP (owners): the steps as they are on the screen, grouped by phase, gaps [TBC] highlighted, and lines for approval.
// info = { name, version, status ("draft" | "approved" | "unsaved"), revision, approvedBy, by, date }. Every value is escaped.
export function sopHtml(steps, phases, info) {
  const i = info || {};
  const tag = i.status === "approved" ? `Approved${i.revision ? " — revision " + escH(i.revision) : ""}${i.approvedBy ? " by " + escH(i.approvedBy) : ""}` : `DRAFT for approval${i.revision ? " — saved revision " + escH(i.revision) : ""}${i.status === "unsaved" ? " (changes on screen not saved yet)" : ""}`;
  const body = runs(steps, phases).map((r) => `<h3>${r.phase ? "Phase " + escH(r.phase) + " — " + escH(r.name) : "General"}</h3><table>${r.steps.map((s) => `<tr><td class="n">${escH(s.n)}</td><td>${tbcParts(s.text).map((x) => (x.tbc ? `<mark>${escH(x.t)}</mark>` : escH(x.t))).join("")}</td></tr>`).join("")}</table>`).join("");
  const gaps = tbcCount(steps);
  return `<!doctype html><html><head><meta charset="utf-8"><title>SOP ${escH(i.name)} v${escH(i.version)}</title>
<style>body{font:13px Arial,sans-serif;margin:18mm 14mm;color:#111}h1{font-size:19px;margin:0 0 4px}h3{font-size:14px;margin:16px 0 4px;background:#eee;padding:4px 6px}table{border-collapse:collapse;width:100%}td{border-bottom:1px solid #ccc;padding:5px 6px;vertical-align:top}td.n{width:28px;font-weight:bold}mark{background:#fde68a;padding:0 2px}.small{color:#555}.sign{margin-top:36px;display:flex;gap:40px}.sign div{flex:1;border-top:1px solid #000;padding-top:4px}tr{break-inside:avoid}</style></head><body>
<h1>Standard Operating Procedure — ${escH(i.name)}</h1>
<div class="small">Formula version ${escH(i.version)} · ${tag}${i.by ? " · written by " + escH(i.by) : ""} · printed ${escH(i.date || "")}</div>
${gaps ? `<p><mark>${gaps} gap(s) marked [TBC] must be filled in before approval.</mark></p>` : ""}
${body || "<p>No steps.</p>"}
<div class="sign"><div>Approved by (name / signature)</div><div>Date</div></div></body></html>`;
}
