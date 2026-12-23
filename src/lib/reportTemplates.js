// Per-person daily report templates: pure rules (tested in tests/report-templates.test.mjs).
// A template is { sections: [ {id,type,label,...} ] }. Types: ticks, counts, lines, pick, tomorrow, line.
// The saved report keeps the usual answers shape ({id,kind,label,value}); `data` holds what is needed to refill the form.
export const TOMORROW = ["Same routine as today", "Something different"];
export const MAX_LINES = 15;

export const emptyLine = () => ({ product: "", qty: "", unit: "", opt: "" });
export const cleanLines = (rows) => (rows || []).filter((r) => (r.product || "").trim() || String(r.qty ?? "").trim());

// the unit shown in the form is the unit that is saved: the one chosen, else the usual one for the kind chosen (raw material: kg), else the first in the list
export const unitOf = (sec, r) => r.unit || sec.optUnit?.[r.opt] || sec.unit || sec.units?.[0] || "";
export function lineText(sec, r) {
  const unit = unitOf(sec, r), qty = String(r.qty ?? "").trim();
  return [(r.product || "").trim(), r.opt ? `[${r.opt}]` : "", qty ? `${qty}${unit ? " " + unit : ""}` : ""].filter(Boolean).join(" ");
}

// lines under their kind: "Packing material received:" and then its lines (sections with byOpt)
export function groupedText(sec, rows) {
  const kinds = [...sec.opt.options.filter((o) => rows.some((r) => r.opt === o)), ...(rows.some((r) => !r.opt) ? [""] : [])];
  return kinds.map((k) => [`${k || "Kind not chosen"}:`, ...rows.filter((r) => (r.opt || "") === k).map((r, i) => `${i + 1}. ${lineText(sec, { ...r, opt: "", unit: unitOf(sec, r) })}`)].join("\n")).join("\n");
}
// what is missing on a line that has been started (shown as a reminder only: the report still saves)
export function lineHint(sec, r) {
  if (!sec.remind || !cleanLines([r]).length) return "";
  const miss = [sec.opt && !r.opt && "kind", !(r.product || "").trim() && "name", sec.qty !== false && !String(r.qty ?? "").trim() && "quantity"].filter(Boolean);
  return miss.length ? `Not filled: ${miss.join(", ")}` : "";
}
// names to offer while typing: raw materials for a raw material line, everything else for packing material
export function suggestItems(items, opt, text, max = 40) {
  const q = String(text || "").trim().toLowerCase(); if (q.length < 2) return [];
  const raw = /^raw/i.test(opt || ""), pack = /^packing/i.test(opt || ""); const hit = [];
  for (const it of items || []) { if (raw && !/raw|others/i.test(it.type)) continue; if (pack && /raw/i.test(it.type)) continue; const at = it.name.toLowerCase().indexOf(q); if (at >= 0) hit.push([at ? 1 : 0, it.name]); }
  return hit.sort((a, b) => a[0] - b[0]).slice(0, max).map((x) => x[1]);
}

// state: { ticks:{id:[..]}, counts:{key:"n"}, names:{key:[..]}, lines:{id:[..]}, pick:{id:{value,note}}, tomorrow:{value,note}, line:{id:text} }
export function buildAnswers(spec, s) {
  const out = [], put = (id, label, value, data) => { const v = String(value ?? "").trim(); if (v) out.push({ id, kind: "text", label, value: v, data }); };
  for (const sec of spec.sections || []) {
    if (sec.type === "ticks") { const on = (s.ticks?.[sec.id] || []).filter((o) => sec.options.includes(o)); put(sec.id, sec.label, on.join(", "), on); }
    else if (sec.type === "counts") {
      const mine = {}, lines = [];
      for (const it of sec.items) { const n = String(s.counts?.[it.key] ?? "").trim(); if (n === "") continue; mine[it.key] = n; const names = s.names?.[it.key] || []; lines.push(`${it.label}: ${n}${names.length ? ` (${names.join(", ")})` : ""}`); }
      put(sec.id, sec.label, lines.join("\n"), mine);
    } else if (sec.type === "lines") { const rows = cleanLines(s.lines?.[sec.id]); put(sec.id, sec.label, sec.byOpt && sec.opt ? groupedText(sec, rows) : rows.map((r) => lineText(sec, r)).join("\n"), rows); }
    else if (sec.type === "pick") { const p = s.pick?.[sec.id] || {}; put(sec.id, sec.label, [p.value, p.note].filter((x) => x && String(x).trim()).join(": "), p); }
    else if (sec.type === "tomorrow") { const t = s.tomorrow || {}; put(sec.id, sec.label || "Tomorrow", [t.value, t.note].filter((x) => x && String(x).trim()).join(": "), t); }
    else if (sec.type === "line") put(sec.id, sec.label, s.line?.[sec.id], undefined);
  }
  return out;
}
// refill the form from a saved report
export function stateFromAnswers(spec, answers) {
  const d = {}; (answers || []).forEach((a) => { d[a.id] = a; });
  const s = { ticks: {}, counts: {}, names: {}, lines: {}, pick: {}, tomorrow: null, line: {} };
  for (const sec of spec.sections || []) {
    const a = d[sec.id]; if (!a) continue;
    if (sec.type === "ticks") s.ticks[sec.id] = a.data || [];
    else if (sec.type === "counts") Object.assign(s.counts, a.data || {});
    else if (sec.type === "lines") s.lines[sec.id] = a.data || [];
    else if (sec.type === "pick") s.pick[sec.id] = a.data || {};
    else if (sec.type === "tomorrow") s.tomorrow = a.data || null;
    else if (sec.type === "line") s.line[sec.id] = a.value || "";
  }
  return s;
}
export function validateSpec(spec) {
  const ids = new Set(); const types = ["ticks", "counts", "lines", "pick", "tomorrow", "line"];
  if (!spec || !Array.isArray(spec.sections) || !spec.sections.length) return "A template needs sections.";
  for (const s of spec.sections) {
    if (!types.includes(s.type)) return `Unknown section type ${s.type}`;
    if (!s.id || ids.has(s.id)) return `Section id missing or repeated: ${s.id}`; ids.add(s.id);
    if ((s.type === "ticks" || s.type === "pick") && !(s.options || []).length) return `${s.id} needs options`;
    if (s.type === "counts" && !(s.items || []).length) return `${s.id} needs items`;
  }
  return null;
}
