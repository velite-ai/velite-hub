import test from "node:test"; import assert from "node:assert/strict"; import { replyUntil, canReply, ownWhatsApp } from "../src/lib/waReply.js";
const now = Date.parse("2026-12-23T10:00:00Z"), m = (direction, created_at) => ({ direction, created_at });
test("a reply is possible for 24 hours after the party's last message, not after ours", () => {
  assert.equal(canReply([m("out", "2026-12-23T09:00:00Z")], now), false); assert.equal(replyUntil([]), null);
  assert.equal(canReply([m("in", "2026-12-22T11:00:00Z")], now), true); assert.equal(canReply([m("in", "2026-12-22T10:02:00Z")], now), false);
  assert.equal(canReply([m("in", "2026-12-20T09:00:00Z"), m("in", "2026-12-23T09:00:00Z")], now), true); });
test("own WhatsApp link", () => { assert.equal(ownWhatsApp("9876543210", " Hi & bye\n₹5 "), "https://wa.me/919876543210?text=Hi%20%26%20bye%0A%E2%82%B95"); assert.equal(ownWhatsApp("+91 98765 43210", ""), "https://wa.me/919876543210"); });
