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
