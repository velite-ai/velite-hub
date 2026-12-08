// Run with: node tests/tp-analytics.test.mjs
import assert from "node:assert/strict";
import { categorySummary, packingShortage, shortageDrilldown, ordersWithShortage, retentionGrouping, ingredientGrouping, dormantParties, dormantProducts, cutoffFor } from "../src/lib/tpAnalytics.js";

const today = "2026-12-08";
const O = (id, x = {}) => ({ id, company_name: "PAPILLON", brand_name: "SEBO CREAM", order_qty: "1,000", order_value: 1000, order_status: "New", batch_status: "No Status", packing_overall_status: "Available", classification: "Cream", actual_order_date: "2026-11-20", ...x });
const orders = [O("a", { expected_dispatch_date: "2026-12-01", packing_overall_status: "Partial" }), O("b", { classification: "Serum", retention_approval_number: "RVH-1", key_ingredients: "Niacinamide, Retinol" }),
  O("c", { batch_status: "Order Closed", packing_overall_status: "Not Available" }), O("d", { deleted_at: "2026-12-01" }), O("e", { classification: "", retention_approval_number: "RVH-1", key_ingredients: "Retinol", order_qty: "500", order_value: 500 })];
const cs = categorySummary(orders, {}, today);
assert.deepEqual(cs.map((c) => [c.classification, c.total_orders, c.open_orders, c.delayed_orders, c.packing_shortage_orders]), [["Cream", 2, 1, 1, 1], ["Serum", 1, 1, 0, 0]]);   // removed and unclassified are left out; finished orders are not "open"
assert.equal(cs[0].total_order_value, 2000);
const mats = [{ order_id: "a", item_type: "Labels", required_qty: 1000, available_qty: 400 }, { order_id: "b", item_type: "Labels", required_qty: 500, available_qty: 500 }, { order_id: "c", item_type: "Labels", required_qty: 800, available_qty: 0 }];
const ps = packingShortage(orders, mats, {});
assert.deepEqual(ps.map((p) => [p.brand_name, p.item_type, p.total_required, p.total_available, p.total_short, p.impacted_orders_count]), [["SEBO CREAM", "Labels", 1500, 900, 600, 1]]);   // the finished order c is ignored
assert.deepEqual(shortageDrilldown(orders, mats, "SEBO CREAM", "Labels", {}).map((x) => [x.order.id, x.short_qty]), [["a", 600]]);
const ows = ordersWithShortage(orders, mats, {}); assert.deepEqual(ows.map((o) => [o.id, o.shortage_items.length]), [["a", 1]]);
const rg = retentionGrouping(orders, {}); assert.deepEqual(rg.map((r) => [r.retention_number, r.order_count, r.total_qty, r.total_value]), [["RVH-1", 2, 1500, 1500]]);
const ig = ingredientGrouping(orders, {}); assert.deepEqual(ig.map((i) => [i.ingredient, i.order_count]), [["Retinol", 2], ["Niacinamide", 1]]);
assert.equal(cutoffFor("2026-12-08", 3), "2026-09-08"); assert.equal(cutoffFor("2026-05-31", 3), "2026-03-03");

const parties = [{ id: "p1", name: "PAPILLON", is_active: true }, { id: "p2", name: "OLD PARTY", is_active: true }, { id: "p3", name: "OFF", is_active: false }];
const dp = dormantParties(parties, [...orders, O("z", { company_name: "OLD PARTY", actual_order_date: "2026-01-10" })], 3, today);
assert.deepEqual(dp.list.map((p) => [p.name, p.last_order_date]), [["OLD PARTY", "2026-01-10"]]); assert.equal(dp.total, 2);
const products = [{ id: "r1", brand_name: "SEBO CREAM", pack_size: "50G" }, { id: "r2", brand_name: "OTHER SERUM", pack_size: "30ML" }];
const comm = [{ id: "m1", party_id: "p1", product_id: "r1", is_active: true, rate_per_unit_ex_gst: 50 }, { id: "m2", party_id: "p1", product_id: "r2", is_active: true, rate_per_unit_ex_gst: 90 }, { id: "m3", party_id: "p2", product_id: "r1", is_active: false }];
const dpr = dormantProducts(comm, parties, products, orders, 3, today);
assert.deepEqual(dpr.list.map((x) => [x.party_name, x.product_name]), [["PAPILLON", "OTHER SERUM - 30ML"]]); assert.equal(dpr.total, 2);   // SEBO CREAM was ordered by name, so only the serum is dormant
console.log("third-party analytics tests passed");
