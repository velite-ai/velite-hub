// "Did you forget something?" checks. One place so the order form, the order strip and My Day's to-do list agree.
// Each gap: { k, en, hi }. Texts are plain words for staff; `hi` is Hindi.
const has = (v) => String(v ?? "").trim() !== "";

// Things an open third-party order should have. `lines` = its saved packing lines. `showValue` = false for logins that must not see money.
export function orderGaps(o, lines = [], showValue = true) {
  const g = [];
  if (!has(o.retention_approval_number)) g.push({ k: "approval", en: "Approval number is empty", hi: "अप्रूवल नंबर खाली है" });
  if (!(Number(o.qty) > 0) && !has(o.order_qty)) g.push({ k: "qty", en: "Quantity is empty", hi: "मात्रा (quantity) खाली है" });
  if (showValue && !(Number(o.order_value) > 0)) g.push({ k: "value", en: "Order value is empty", hi: "ऑर्डर की कीमत खाली है" });
  if (!lines.length) g.push({ k: "packing", en: "No packing material lines added", hi: "पैकिंग माल की कोई लाइन नहीं जोड़ी" });
  return g;
}

export const gapText = (g, hi) => (hi ? g.hi : g.en);
// Tasks: a task with no due date is never reminded.
export const taskGaps = (t) => (t.due_date ? [] : [{ k: "due", en: "No due date", hi: "अंतिम तारीख नहीं है" }]);
// The Indian date today as YYYY-MM-DD.
export const todayIST = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
