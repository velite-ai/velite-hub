// Party replies: WhatsApp lets us write freely to a party only for 24 hours after the party's last message. Pure functions.
export const WINDOW_MS = 24 * 3600 * 1000 - 5 * 60 * 1000; // five minutes less, to be safe
export const MAX_REPLY = 4000;
export function replyUntil(rows) {
  const last = rows.filter((m) => m.direction === "in").reduce((t, m) => Math.max(t, Date.parse(m.created_at) || 0), 0);
  return last ? new Date(last + WINDOW_MS) : null;
}
export const canReply = (rows, now = Date.now()) => { const u = replyUntil(rows); return !!u && u.getTime() > now; };
// opens the user's own WhatsApp with the text already typed
export const ownWhatsApp = (phone, text) => `https://wa.me/91${String(phone).replace(/\D/g, "").slice(-10)}${text.trim() ? `?text=${encodeURIComponent(text.trim())}` : ""}`;
