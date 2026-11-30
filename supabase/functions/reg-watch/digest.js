// Regulatory watch: the email digest. Pure functions: text in, text out.
const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const fmt = (iso) => { if (!iso) return "—"; const [y, m, d] = iso.slice(0, 10).split("-"); return `${d}-${["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][+m - 1]}-${y}`; };
const KIND = { draft: "Draft", gazette: "Gazette", circular: "Circular", notice: "Notice", other: "Notice", notification: "Notification", trade: "Trade notice" };

// items: new notices (title, url, published_on, doc_kind, relevance, tags, firms); deadlines: Compliance items made from notices (label, due_date, firm_id, status);
// failed: sources that could not be read. Returns null when there is nothing to say.
export function buildDigest({ newItems = [], deadlines = [], failed = [], mode = "daily", hubUrl = "https://hub.velite.in/#compliance", today }) {
  if (!newItems.length && !deadlines.length && !failed.length) return null;
  const high = newItems.filter((i) => i.relevance === "high").length;
  const subject = `Velite Regulatory watch: ${newItems.length ? `${newItems.length} new notice${newItems.length === 1 ? "" : "s"}${high ? ` (${high} high relevance)` : ""}` : "deadlines and source alerts"}${mode === "weekly" ? " · weekly" : ""}`;
  const late = deadlines.filter((d) => d.due_date < today);
  const rows = newItems.slice(0, 25).map((i) => `<tr><td style="padding:6px 8px;border-bottom:1px solid #eee;white-space:nowrap;vertical-align:top">${fmt(i.published_on)}</td>
<td style="padding:6px 8px;border-bottom:1px solid #eee"><b>${i.url ? `<a href="${esc(i.url)}" style="color:#1e3a8a">${esc(i.title)}</a>` : esc(i.title)}</b><br><span style="color:#667085;font-size:12px">${esc(KIND[i.doc_kind] || "Notice")} · ${esc(i.relevance)} relevance${(i.tags || []).length ? " · " + esc((i.tags || []).join(", ")) : ""}${(i.firms || []).length ? " · for " + esc((i.firms || []).join(", ")) : ""}</span></td></tr>`).join("");
  const dl = deadlines.map((d) => `<li>${esc(d.label)} — <b>${esc(d.firm_id)}</b>, due ${fmt(d.due_date)}${d.due_date < today ? ' <b style="color:#b91c1c">(overdue)</b>' : ""}</li>`).join("");
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#111;max-width:760px">
<h2 style="color:#1e3a8a;margin:0 0 4px">Regulatory watch</h2>
<div style="color:#667085;margin-bottom:12px">Notices read from official sites and sorted by keywords. A person must review each one before it counts as relevant or mandatory. Not legal advice.</div>
${newItems.length ? `<h3 style="margin:14px 0 6px">New notices to review (${newItems.length})</h3><table style="border-collapse:collapse;width:100%">${rows}</table>${newItems.length > 25 ? `<div style="color:#667085;margin-top:4px">+ ${newItems.length - 25} more in the Hub.</div>` : ""}` : ""}
${deadlines.length ? `<h3 style="margin:14px 0 6px">Compliance items from notices${late.length ? ` (${late.length} overdue)` : ""}</h3><ul style="margin:0;padding-left:18px">${dl}</ul>` : ""}
${failed.length ? `<h3 style="margin:14px 0 6px;color:#b45309">Sources that could not be read</h3><ul style="margin:0;padding-left:18px">${failed.map((s) => `<li>${esc(s.name)}: ${esc(s.error || "failed")}</li>`).join("")}</ul>` : ""}
<p style="margin-top:16px"><a href="${esc(hubUrl)}" style="background:#1e3a8a;color:#fff;padding:8px 14px;border-radius:6px;text-decoration:none">Open the Regulatory watch</a></p></div>`;
  const text = [`Regulatory watch (${mode})`, "",
    ...(newItems.length ? [`New notices to review (${newItems.length}):`, ...newItems.slice(0, 25).map((i) => `- ${fmt(i.published_on)} ${i.title}${i.url ? `\n  ${i.url}` : ""}`), ""] : []),
    ...(deadlines.length ? ["Compliance items from notices:", ...deadlines.map((d) => `- ${d.label} (${d.firm_id}) due ${fmt(d.due_date)}${d.due_date < today ? " OVERDUE" : ""}`), ""] : []),
    ...(failed.length ? ["Sources that could not be read:", ...failed.map((s) => `- ${s.name}: ${s.error || "failed"}`), ""] : []), `Open: ${hubUrl}`].join("\n");
  return { subject, html, text, count: newItems.length };
}

// Is a digest due now? Weekly = Mondays (India time). Never twice within 20 hours.
export function digestDue({ mode, lastAt, now = new Date() }) {
  if (mode !== "daily" && mode !== "weekly") return false;
  if (lastAt && now.getTime() - new Date(lastAt).getTime() < 20 * 3600000) return false;
  if (mode === "weekly") { const ist = new Date(now.getTime() + 330 * 60000); return ist.getUTCDay() === 1; }
  return true;
}
