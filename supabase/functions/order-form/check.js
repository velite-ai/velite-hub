// Checks the party's answers. Used by the page (src/pages/OrderFormParty.jsx) and again by the edge function, so both agree.
// form: what tpo_ask_open returned. Only questions that are still asked are looked at; an empty answer is allowed (the party can come back), a wrong one is not.
const GSTIN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const one = (v, max) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const money = (v) => String(v ?? "").replace(/^\s*(₹|rs\.?)\s*/i, "").replace(/\/-\s*$/, "").replace(/[,\s]/g, "");
const isMoney = (s) => /^\d{1,9}(\.\d{1,2})?$/.test(s) && Number(s) > 0;

export function checkAnswers(form, given = {}, today = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10)) {
  const errors = {}, answers = { orders: {} }; let count = 0;
  for (const o of form.orders || []) {
    const g = given.orders?.[o.id] || {}, a = {}, asks = (k) => (o.ask || []).includes(k), bad = (k, m) => { errors[`${o.id}.${k}`] = m; };
    if (asks("confirm")) {
      if (g.confirm === "yes") a.confirm = "yes";
      else if (g.confirm === "no") { a.confirm = "no"; a.wrong = one(g.wrong, 500); if (!a.wrong) bad("wrong", "Please write what is not correct."); }
      else bad("confirm", "Please choose Correct or Not correct.");
    }
    if (asks("mrp")) {
      if (g.no_mrp) a.mrp = "WITHOUT MRP";
      else if (one(g.mrp, 40)) { const m = money(g.mrp); if (/^without mrp$/i.test(one(g.mrp, 40))) a.mrp = "WITHOUT MRP"; else if (isMoney(m)) a.mrp = m; else bad("mrp", "Please write the MRP in numbers, like 499."); }
    }
    if (asks("trademark") && g.trademark) {
      if (!["registered", "applied", "none"].includes(g.trademark)) bad("trademark", "Please choose one.");
      else { a.trademark = g.trademark; if (g.trademark !== "none") { a.tm_no = one(g.tm_no, 40); if (a.tm_no && !/^[A-Za-z0-9 /-]+$/.test(a.tm_no)) bad("tm_no", "Please check the number."); } }
    }
    if (asks("advance") && g.paid) {
      if (g.paid === "no") a.advance = { paid: "no" };
      else {
        const amount = money(g.amount), date = String(g.date || "");
        if (!isMoney(amount)) bad("amount", "Please write the amount in numbers.");
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) bad("date", "Please give the payment date.");
        else if (date > today) bad("date", "The payment date cannot be in the future.");
        a.advance = { paid: "yes", amount, date, utr: one(g.utr, 60), file: one(g.file, 200) };
      }
    }
    if (asks("po")) a.po = one(g.po, 60);
    if (Object.values(a).some(Boolean)) { answers.orders[o.id] = a; count++; }
  }
  const c = (k) => (form.common || []).includes(k);
  if (c("delivery")) answers.delivery = one(given.delivery, 600);
  if (c("care")) answers.care = one(given.care, 300);
  if (c("gst")) { answers.gst = one(given.gst, 30).toUpperCase().replace(/\s/g, ""); if (answers.gst && !GSTIN.test(answers.gst)) errors.gst = "GSTIN has 15 characters, like 03ABCDE1234F1Z5."; }
  if (c("affidavit")) answers.affidavit = one(given.affidavit, 200);
  if (["delivery", "care", "gst", "affidavit"].some((k) => answers[k])) count++;
  if (!count && !Object.keys(errors).length) errors.none = "Please fill in at least one answer.";
  return { answers, errors };
}

// does the form need the affidavit now? A brand that is not registered (by our record, or by the answer just chosen) and has no paper yet
export const wantsAffidavit = (form, given = {}) => (form.common || []).includes("affidavit") && (form.orders || []).some((o) => {
  if (!o.needs_affidavit) return false;
  const t = given.orders?.[o.id]?.trademark; return (o.ask || []).includes("trademark") ? t === "applied" || t === "none" : true;
});

// the real kind of a file, from its first bytes
export function fileKind(b) {
  if (b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46) return ["pdf", "application/pdf"];
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return ["jpg", "image/jpeg"];
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return ["png", "image/png"];
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return ["webp", "image/webp"];
  return null;
}
