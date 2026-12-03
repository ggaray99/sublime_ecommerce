// Order lifecycle (odd/tasks/launch-readiness.md, T5): preparing, ready for
// pickup, dispatch and tracking corrections, cancelling paid orders with an
// explicit restock, and manual refund records. Real orders in PGlite.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { orderActionsFor, orderTimelineEntries, refundAmountInput } from "../src/components/admin/orders/detail-helpers.ts";
import { customerLogistics } from "../src/server/orders/customer-view.ts";
import { parseRefund } from "../src/server/orders/lifecycle-fields.ts";
import { runOrderCommand } from "../src/server/orders/order-commands.ts";
import { confirmManualPayment } from "../src/server/orders/manual-payment.ts";
import { orderSearchToQuery, parseOrderSearch } from "../src/server/orders/order-search.ts";
import { createOrderRepository } from "../src/server/orders/repository.ts";
import { orderDeliveryState, refundState } from "../src/server/orders/status-view.ts";
import { createAnomalyRepository, RESOLUTION_NOTE_MAX } from "../src/server/payments/anomalies.ts";
import { paymentPageNotice } from "../src/server/payments/return-view.ts";
import { createPaymentRepository, reconcilePayment } from "../src/server/payments/webhook.ts";

const files = (folder) =>
  readdirSync(join("db", folder))
    .filter((name) => name.endsWith(".sql"))
    .sort()
    .map((name) => readFileSync(join("db", folder, name), "utf8"));

const ADMIN = "owner@example.com";
const ADDRESS = { recipient: "Ana", street: "San Martín", streetNumber: "100", apartment: "", city: "Mendoza", province: "Mendoza", postalCode: "5500", notes: "" };
const TRACKING = { carrier: "Andreani", code: "AB1", url: "" };

describe("order lifecycle (PGlite)", () => {
  let db;
  let sql;
  let orders;
  let payments;
  let counter = 0;

  before(async () => {
    db = new PGlite();
    for (const text of [...files("migrations"), ...files("seed")]) await db.exec(text);
    sql = { query: async (text, params) => (await db.query(text, params)).rows };
    orders = createOrderRepository(sql);
    payments = createPaymentRepository(sql);
  });
  after(() => db.close());
  beforeEach(async () => {
    await db.exec("UPDATE inventory SET on_hand = 20, reserved = 0 FROM product_variants v WHERE v.id = inventory.variant_id AND v.sku = 'SUB-P08'");
    await db.exec("DELETE FROM payments");
  });

  const place = (method = "pickup", quantity = 2, extra = {}) =>
    orders.placeOrder({
      contactName: "Ana Pérez",
      contactEmail: "ana@example.com",
      contactPhone: "",
      delivery: method === "pickup" ? { method } : { method, address: ADDRESS },
      notes: "",
      shipping: { method, costMinor: 0, label: "Envío", ruleId: null, free: false, etaMinDays: null, etaMaxDays: null },
      idempotencyKey: `lifecycle-${++counter}-key`,
      customerId: null,
      lines: [{ sku: "SUB-P08", productId: "p08", name: "Pack", quantity, unitPriceMinor: 500000 }],
      ...extra,
    });
  const paid = async (method = "pickup", quantity = 2, extra = {}) => {
    const order = await place(method, quantity, extra);
    await orders.confirmPayment(ADMIN, order.id, "Transferencia.");
    return order;
  };
  const shipped = async () => {
    const order = await paid("shipping");
    await orders.markShipped(ADMIN, order.id, TRACKING, "");
    return order;
  };
  const expire = async (id) => {
    await db.query("UPDATE stock_reservations SET expires_at = now() - interval '1 minute' WHERE order_id = $1", [id]);
    await orders.releaseExpired();
  };
  const stock = async () =>
    (await db.query("SELECT i.on_hand, i.reserved FROM inventory i JOIN product_variants v ON v.id = i.variant_id WHERE v.sku = 'SUB-P08'")).rows[0];
  const events = async (id) => (await orders.getOrder(id)).events;
  const kinds = async (id) => (await events(id)).map((event) => `${event.kind}:${event.toStatus}`);
  const refund = (id, amountMinor, key = `refund-${++counter}-key`, extra = {}) =>
    orders.recordRefund(ADMIN, id, { amountMinor, method: "transfer", reference: "OP-1", note: "Producto fallado", idempotencyKey: key, ...extra });
  const code = (expected) => (error) => error.code === expected;
  const runOrderManualMercadoPago = (id) => confirmManualPayment(orders, ADMIN, id, { paymentMethod: "mercadopago", justification: "Lo vi en la cuenta" });
  const mpPayment = (orderId, overrides = {}) => ({
    id: `ORDTSTLIFE${String(++counter).padStart(6, "0")}`,
    status: "processed",
    statusDetail: "accredited",
    externalReference: orderId,
    paidAmountMinor: 1000000,
    currency: "ARS",
    ...overrides,
  });
  const run = (payment) => reconcilePayment({ getOrder: async () => payment, orders, payments }, payment.id);
  const anomalyKinds = async (id) => (await db.query("SELECT kind FROM payment_anomalies WHERE order_id = $1 ORDER BY id", [id])).rows.map((row) => row.kind);

  describe("money received is counted once", () => {
    it("does not count twice the late payment of an order cancelled under review", async () => {
      const order = await place();
      await expire(order.id);
      await db.exec("UPDATE inventory SET on_hand = 0, reserved = 0 FROM product_variants v WHERE v.id = inventory.variant_id AND v.sku = 'SUB-P08'");
      const payment = mpPayment(order.id);
      assert.equal(await run(payment), "needs_review");
      await orders.cancelOrder(ADMIN, order.id, "Sin stock");
      await run(payment);
      assert.deepEqual(await anomalyKinds(order.id), ["paid_without_stock", "paid_cancelled"]);
      assert.equal((await orders.getOrder(order.id)).paidMinor, 1000000);
      await assert.rejects(refund(order.id, 2000000));
      await run(mpPayment(order.id));
      assert.equal((await orders.getOrder(order.id)).paidMinor, 2000000, "another payment is new money");
    });

    it("counts once a manual Mercado Pago confirmation whose notice arrives after the cancel", async () => {
      const order = await place();
      await runOrderManualMercadoPago(order.id);
      await orders.cancelPaidOrder(ADMIN, order.id, { reason: "Arrepentimiento", restock: false, goodsBack: false });
      await run(mpPayment(order.id));
      assert.equal((await orders.getOrder(order.id)).paidMinor, 1000000);
    });
  });

  describe("preparing and ready for pickup", () => {
    it("marks a paid order as preparing once, keeping its status and stock", async () => {
      const order = await paid();
      const before = await stock();
      assert.deepEqual(await orders.markPreparing(ADMIN, order.id, ""), { changed: true });
      assert.deepEqual(await orders.markPreparing(ADMIN, order.id, ""), { changed: false });
      const detail = await orders.getOrder(order.id);
      assert.equal(detail.status, "paid");
      assert.ok(detail.preparingAt instanceof Date);
      assert.deepEqual(await kinds(order.id), ["status:pending_payment", "status:paid", "preparing:paid"]);
      assert.deepEqual(await stock(), before);
      assert.equal(orderDeliveryState("paid", "pickup", detail), "preparing");
    });

    it("refuses preparing an order that is not paid", async () => {
      const order = await place();
      await assert.rejects(orders.markPreparing(ADMIN, order.id, ""), code("invalid_transition"));
      assert.deepEqual(await kinds(order.id), ["status:pending_payment"]);
    });

    it("marks pickup orders ready once, and only pickup orders", async () => {
      const order = await paid();
      assert.deepEqual(await orders.markReadyForPickup(ADMIN, order.id, ""), { changed: true });
      assert.deepEqual(await orders.markReadyForPickup(ADMIN, order.id, ""), { changed: false });
      const detail = await orders.getOrder(order.id);
      assert.equal(orderDeliveryState("paid", "pickup", detail), "ready");
      assert.equal((await kinds(order.id)).filter((kind) => kind === "ready_for_pickup:paid").length, 1);
      await assert.rejects(orders.markPreparing(ADMIN, order.id, ""), code("invalid_transition"));

      const sent = await paid("shipping");
      await assert.rejects(orders.markReadyForPickup(ADMIN, sent.id, ""), code("invalid_transition"));
      await orders.markFulfilled(ADMIN, order.id, "");
      assert.equal((await orders.getOrder(order.id)).status, "fulfilled");
    });
  });

  describe("dispatch and tracking", () => {
    it("dispatches an order in preparation", async () => {
      const order = await paid("shipping");
      await orders.markPreparing(ADMIN, order.id, "");
      await orders.markShipped(ADMIN, order.id, TRACKING, "");
      const detail = await orders.getOrder(order.id);
      assert.equal(detail.status, "shipped");
      assert.deepEqual(detail.tracking, TRACKING);
    });

    it("corrects tracking after dispatch, keeping before and after, once per change", async () => {
      const order = await shipped();
      const fixed = { carrier: "Correo Argentino", code: "CA9", url: "https://example.com/t/CA9" };
      assert.deepEqual(await orders.updateTracking(ADMIN, order.id, fixed, "Código mal cargado"), { changed: true });
      assert.deepEqual(await orders.updateTracking(ADMIN, order.id, fixed, "Código mal cargado"), { changed: false });
      assert.deepEqual((await orders.getOrder(order.id)).tracking, fixed);
      const [row, ...rest] = (await db.query("SELECT actor, note, data FROM order_events WHERE order_id = $1 AND kind = 'tracking_updated'", [order.id])).rows;
      assert.equal(rest.length, 0);
      assert.equal(row.actor, ADMIN);
      assert.match(row.note, /Andreani AB1.*Correo Argentino CA9.*Código mal cargado/);
      assert.deepEqual(row.data, { before: TRACKING, after: fixed });
      await orders.markFulfilled(ADMIN, order.id, "");
      assert.deepEqual(await orders.updateTracking(ADMIN, order.id, TRACKING, ""), { changed: true }, "also after delivery");
    });

    it("refuses tracking on orders never dispatched", async () => {
      const order = await paid("shipping");
      await assert.rejects(orders.updateTracking(ADMIN, order.id, TRACKING, ""), code("invalid_transition"));
      assert.equal((await orders.getOrder(order.id)).tracking, null);
    });

    it("validates the tracking form and never invents a link", async () => {
      const order = await paid("shipping");
      const bad = await runOrderCommand(orders, ADMIN, "ship", { orderId: order.id, carrier: "", trackingUrl: "http://x.com/abc" });
      assert.deepEqual(Object.keys(bad.fields).sort(), ["carrier", "trackingUrl"]);
      const withCredentials = await runOrderCommand(orders, ADMIN, "ship", { orderId: order.id, carrier: "Moto", trackingUrl: "https://user:pw@example.com/x" });
      assert.ok(withCredentials.fields.trackingUrl);
      const sent = await runOrderCommand(orders, ADMIN, "ship", { orderId: order.id, carrier: " Moto ", trackingCode: "", trackingUrl: "" });
      assert.ok(sent.ok);
      assert.deepEqual((await orders.getOrder(order.id)).tracking, { carrier: "Moto", code: "", url: "" });
      const same = await runOrderCommand(orders, ADMIN, "tracking", { orderId: order.id, carrier: "Moto", note: "x" });
      assert.match(same.ok, /No hubo cambios/);
    });
  });

  describe("cancelling a paid order", () => {
    it("requires a reason and an explicit restock choice", async () => {
      const order = await paid();
      await assert.rejects(orders.cancelPaidOrder(ADMIN, order.id, { reason: "  ", restock: true }), code("invalid_input"));
      const missing = await runOrderCommand(orders, ADMIN, "cancel_paid", { orderId: order.id, note: "" });
      assert.deepEqual(Object.keys(missing.fields).sort(), ["note", "restock"]);
      const long = await runOrderCommand(orders, ADMIN, "cancel_paid", { orderId: order.id, note: "x".repeat(301), restock: "none" });
      assert.ok(long.fields.note);
      assert.equal((await orders.getOrder(order.id)).status, "paid");
      assert.deepEqual(await stock(), { on_hand: 18, reserved: 0 });
    });

    it("restocks at most once when chosen, and says no money moves", async () => {
      const order = await paid();
      assert.deepEqual(await orders.cancelPaidOrder(ADMIN, order.id, { reason: "Desistió", restock: true }), { changed: true, restockedUnits: 2 });
      assert.deepEqual(await stock(), { on_hand: 20, reserved: 0 });
      assert.deepEqual(await orders.cancelPaidOrder(ADMIN, order.id, { reason: "Desistió", restock: true }), { changed: false, restockedUnits: 0 });
      assert.deepEqual(await orders.restockCancelledOrder(ADMIN, order.id, {}), { changed: false, restockedUnits: 0 });
      assert.deepEqual(await stock(), { on_hand: 20, reserved: 0 });
      const detail = await orders.getOrder(order.id);
      assert.equal(detail.status, "cancelled");
      assert.equal(detail.cancelledFrom, "paid");
      assert.ok(detail.restockedAt);
      assert.equal(detail.refundedMinor, 0);
      assert.match(detail.events.at(-1).note, /Stock repuesto.*No se devolvió dinero automáticamente.*Desistió/);
      const moves = (await db.query("SELECT m.delta_on_hand, m.delta_reserved FROM inventory_movements m JOIN stock_reservations r ON r.id = m.reservation_id WHERE r.order_id = $1 AND m.reason = 'restock'", [order.id])).rows;
      assert.deepEqual(moves, [{ delta_on_hand: 2, delta_reserved: 0 }]);
    });

    it("keeps the stock when chosen, allows one later restock, and refuses a silent change of choice", async () => {
      const order = await paid();
      assert.deepEqual(await orders.cancelPaidOrder(ADMIN, order.id, { reason: "Dañado", restock: false }), { changed: true, restockedUnits: 0 });
      assert.deepEqual(await stock(), { on_hand: 18, reserved: 0 });
      await assert.rejects(orders.cancelPaidOrder(ADMIN, order.id, { reason: "Dañado", restock: true }), code("invalid_transition"));
      const results = await Promise.all([orders.restockCancelledOrder(ADMIN, order.id, {}), orders.restockCancelledOrder(ADMIN, order.id, {})]);
      assert.deepEqual(results.map((result) => result.restockedUnits).sort(), [0, 2]);
      assert.deepEqual(await stock(), { on_hand: 20, reserved: 0 });
      assert.equal((await kinds(order.id)).filter((kind) => kind === "restocked:cancelled").length, 1);
    });

    it("never restocks a shipped order unless the goods are confirmed back", async () => {
      const order = await shipped();
      await assert.rejects(orders.cancelPaidOrder(ADMIN, order.id, { reason: "Perdido", restock: true }), code("invalid_input"));
      assert.equal((await orders.getOrder(order.id)).status, "shipped");
      const asked = await runOrderCommand(orders, ADMIN, "cancel_paid", { orderId: order.id, note: "Perdido", restock: "restock" });
      assert.ok(asked.fields.goodsReturned);
      await orders.cancelPaidOrder(ADMIN, order.id, { reason: "Perdido", restock: false });
      assert.deepEqual(await stock(), { on_hand: 18, reserved: 0 });
      await assert.rejects(orders.restockCancelledOrder(ADMIN, order.id, {}), code("invalid_input"));
      assert.deepEqual(await orders.restockCancelledOrder(ADMIN, order.id, { goodsReturned: true }), { changed: true, restockedUnits: 2 });
      assert.deepEqual(await stock(), { on_hand: 20, reserved: 0 });
    });

    it("restocks what a late payment sold", async () => {
      const order = await place();
      await expire(order.id);
      await orders.confirmPayment(ADMIN, order.id, "Pago tardío.");
      assert.deepEqual(await stock(), { on_hand: 18, reserved: 0 });
      assert.equal((await orders.cancelPaidOrder(ADMIN, order.id, { reason: "Desistió", restock: true })).restockedUnits, 2);
      assert.deepEqual(await stock(), { on_hand: 20, reserved: 0 });
    });

    it("never restocks an order that sold nothing (unpaid or in review)", async () => {
      const order = await place();
      await expire(order.id);
      await db.exec("UPDATE inventory SET on_hand = 0 FROM product_variants v WHERE v.id = inventory.variant_id AND v.sku = 'SUB-P08'");
      assert.equal(await orders.confirmPayment(ADMIN, order.id, ""), "needs_review");
      await assert.rejects(orders.cancelPaidOrder(ADMIN, order.id, { reason: "x", restock: true }), code("invalid_transition"));
      await orders.cancelOrder(ADMIN, order.id, "Sin stock");
      await assert.rejects(orders.restockCancelledOrder(ADMIN, order.id, { goodsReturned: true }), code("invalid_transition"));
      assert.deepEqual(await stock(), { on_hand: 0, reserved: 0 });
      assert.equal((await orders.getOrder(order.id)).paidMinor, 1000000, "the money was received");
    });

    it("refuses delivered and unpaid orders", async () => {
      const done = await paid();
      await orders.markFulfilled(ADMIN, done.id, "");
      await assert.rejects(orders.cancelPaidOrder(ADMIN, done.id, { reason: "x", restock: false }), code("invalid_transition"));
      const open = await place();
      await assert.rejects(orders.cancelPaidOrder(ADMIN, open.id, { reason: "x", restock: false }), code("invalid_transition"));
    });

    it("gives the coupon use back, like any cancel (docs/admin-orders-rules.md, 1)", async () => {
      const [{ id }] = (await db.query(`INSERT INTO promotions (name, kind, params, coupon_code, max_uses) VALUES ('Uno', 'fixed', '{"amountMinor":100}', 'LIFE1', 1) RETURNING id`)).rows;
      const order = await paid("pickup", 1, { discountMinor: 100, promotions: [{ promotionId: id, name: "Uno", kind: "fixed", amountMinor: 100, coupon: "LIFE1" }], couponCode: "LIFE1" });
      await orders.cancelPaidOrder(ADMIN, order.id, { reason: "Desistió", restock: true });
      assert.equal((await db.query("SELECT uses_count FROM promotions WHERE id = $1", [id])).rows[0].uses_count, 0);
    });

    it("keeps a repeated Mercado Pago notice of the confirming payment a duplicate, and flags a chargeback", async () => {
      const order = await place();
      const payment = mpPayment(order.id);
      assert.equal(await run(payment), "paid");
      await orders.cancelPaidOrder("owner@example.com", order.id, { reason: "Desistió", restock: true });
      assert.equal(await run(payment), "duplicate");
      assert.deepEqual(await anomalyKinds(order.id), []);
      assert.deepEqual(await stock(), { on_hand: 20, reserved: 0 });
      assert.equal(await run(mpPayment(order.id)), "conflict");
      assert.deepEqual(await anomalyKinds(order.id), ["paid_cancelled"], "a second payment is still money that needs a person");
      assert.equal(await run({ ...payment, status: "charged_back" }), "conflict");
      assert.deepEqual(await anomalyKinds(order.id), ["paid_cancelled", "charged_back"]);
    });
  });

  describe("refund records", () => {
    it("records partial and full refunds without exceeding what was paid", async () => {
      const order = await paid();
      assert.equal((await orders.getOrder(order.id)).paidMinor, 1000000);
      assert.deepEqual(await refund(order.id, 400000), { changed: true, remainingMinor: 600000 });
      await assert.rejects(refund(order.id, 600001), code("refund_exceeds_paid"));
      assert.deepEqual(await refund(order.id, 600000), { changed: true, remainingMinor: 0 });
      await assert.rejects(refund(order.id, 1), code("refund_exceeds_paid"));
      const detail = await orders.getOrder(order.id);
      assert.equal(detail.status, "paid", "a refund record changes no status");
      assert.equal(detail.refundedMinor, 1000000);
      assert.deepEqual(
        detail.refunds.map(({ amountMinor, method, reference, note, actor }) => ({ amountMinor, method, reference, note, actor })),
        [400000, 600000].map((amountMinor) => ({ amountMinor, method: "transfer", reference: "OP-1", note: "Producto fallado", actor: ADMIN })),
      );
      assert.equal((await kinds(order.id)).filter((kind) => kind === "refund_recorded:paid").length, 2);
      assert.match(detail.events.at(-1).note, /\$\s6\.000.*Transferencia bancaria.*OP-1.*no mueve dinero/);
      assert.deepEqual(await stock(), { on_hand: 18, reserved: 0 });
    });

    it("records a double submit once, and refuses reusing its key for something else", async () => {
      const order = await paid();
      const results = await Promise.all([refund(order.id, 300000, "same-key-0001"), refund(order.id, 300000, "same-key-0001")]);
      assert.deepEqual(results.map((result) => result.changed).sort(), [false, true]);
      assert.equal((await orders.getOrder(order.id)).refundedMinor, 300000);
      await assert.rejects(refund(order.id, 200000, "same-key-0001"), code("duplicate"));
      const full = await paid();
      await refund(full.id, 1000000, "full-key-0001");
      assert.deepEqual(await refund(full.id, 1000000, "full-key-0001"), { changed: false, remainingMinor: 0 });
    });

    it("never exceeds the ceiling with two different submits at once", async () => {
      const order = await paid();
      const results = await Promise.allSettled([refund(order.id, 600000), refund(order.id, 600000)]);
      assert.deepEqual(results.map((result) => result.status).sort(), ["fulfilled", "rejected"]);
      assert.equal((await orders.getOrder(order.id)).refundedMinor, 600000);
    });

    it("refuses refunds of orders that never received money", async () => {
      const order = await place();
      assert.equal((await orders.getOrder(order.id)).paidMinor, 0);
      await assert.rejects(refund(order.id, 1), code("refund_exceeds_paid"));
      await orders.cancelOrder(ADMIN, order.id, "x");
      await assert.rejects(refund(order.id, 1), code("refund_exceeds_paid"));
    });

    it("counts surplus Mercado Pago money once per payment", async () => {
      const order = await place();
      await orders.cancelOrder(ADMIN, order.id, "x");
      const late = mpPayment(order.id, { paidAmountMinor: 1000000 });
      await run(late);
      await run(late);
      assert.equal((await orders.getOrder(order.id)).paidMinor, 1000000);
      assert.equal((await refund(order.id, 1000000)).remainingMinor, 0);

      const twice = await place();
      await run(mpPayment(twice.id));
      await run(mpPayment(twice.id));
      assert.equal((await orders.getOrder(twice.id)).paidMinor, 2000000);
    });

    it("counts once a Mercado Pago payment a person had confirmed as made outside the checkout", async () => {
      const order = await place();
      await runOrderManualMercadoPago(order.id);
      await run(mpPayment(order.id));
      assert.deepEqual(await anomalyKinds(order.id), ["double_charge"]);
      assert.equal((await orders.getOrder(order.id)).paidMinor, 1000000);
      await run(mpPayment(order.id));
      assert.equal((await orders.getOrder(order.id)).paidMinor, 2000000, "a further payment is new money");
    });

    it("validates the refund form", async () => {
      assert.deepEqual(Object.keys(parseRefund({}).fields).sort(), ["amount", "idempotencyKey", "method", "note"]);
      const base = { method: "cash", note: "ok", idempotencyKey: "abcdefgh-1" };
      for (const amount of ["0", "-5", "1.500", "1,234", "abc"]) assert.ok(parseRefund({ ...base, amount }).fields.amount, amount);
      assert.equal(parseRefund({ ...base, amount: "1500,5" }).value.amountMinor, 150050);
      assert.equal(parseRefund({ ...base, amount: "1500" }).value.amountMinor, 150000);
      assert.equal(refundAmountInput(150050), "1500,50");
      assert.equal(refundAmountInput(150000), "1500");
      const order = await paid();
      const result = await runOrderCommand(orders, ADMIN, "refund", { ...base, orderId: order.id, amount: "99999999" });
      assert.match(result.fields.amount, /supera/);
      const done = await runOrderCommand(orders, ADMIN, "refund", { ...base, orderId: order.id, amount: "100" });
      assert.match(done.ok, /No se movió dinero/);
    });
  });

  describe("views", () => {
    it("filters the list by the new states", async () => {
      await db.exec("TRUNCATE orders CASCADE");
      const preparing = await paid("shipping");
      await orders.markPreparing(ADMIN, preparing.id, "");
      const ready = await paid("pickup");
      await orders.markReadyForPickup(ADMIN, ready.id, "");
      const owed = await paid("pickup");
      await orders.cancelPaidOrder(ADMIN, owed.id, { reason: "x", restock: true });
      const returned = await paid("pickup");
      await orders.cancelPaidOrder(ADMIN, returned.id, { reason: "x", restock: true });
      await refund(returned.id, 1000000);
      const unpaid = await place();
      await orders.cancelOrder(ADMIN, unpaid.id, "x");
      const find = async (params) => (await orders.searchOrders(parseOrderSearch(params))).items.map((order) => order.id).sort();
      assert.deepEqual(await find({ entrega: "en-preparacion" }), [preparing.id]);
      assert.deepEqual(await find({ entrega: "listo-para-retirar" }), [ready.id]);
      assert.deepEqual(await find({ entrega: "sin-enviar" }), [preparing.id], "preparing is still not shipped");
      assert.deepEqual(await find({ entrega: "para-retirar" }), [ready.id]);
      assert.deepEqual(await find({ reembolso: "pendiente" }), [owed.id]);
      assert.deepEqual(await find({ reembolso: "registrado" }), [returned.id]);
      assert.equal(orderSearchToQuery(parseOrderSearch({ reembolso: "pendiente" })), "?reembolso=pendiente");
      assert.equal(parseOrderSearch({ reembolso: "otro" }).refund, undefined);
    });

    it("derives the refund state", () => {
      assert.equal(refundState(1000, 0), "none");
      assert.equal(refundState(1000, 400), "partial");
      assert.equal(refundState(1000, 1000), "full");
    });

    it("offers the actions of each logistic step", () => {
      const intents = (...args) => orderActionsFor(...args).map((action) => action.intent);
      const at = new Date();
      assert.deepEqual(intents("paid", "pickup"), ["prepare", "ready", "fulfill", "cancel_paid"]);
      assert.deepEqual(intents("paid", "shipping"), ["prepare", "ship", "cancel_paid"]);
      assert.deepEqual(intents("paid", "pickup", { preparingAt: at }), ["ready", "fulfill", "cancel_paid"]);
      assert.deepEqual(intents("paid", "pickup", { readyAt: at }), ["fulfill", "cancel_paid"]);
      assert.deepEqual(intents("paid", "shipping", { preparingAt: at }), ["ship", "cancel_paid"]);
      assert.deepEqual(intents("shipped", "shipping"), ["fulfill", "tracking", "cancel_paid"]);
      assert.deepEqual(intents("fulfilled", "shipping"), ["tracking"]);
      assert.deepEqual(intents("cancelled", "pickup", { cancelledFrom: "paid" }), ["restock"]);
      assert.deepEqual(intents("cancelled", "pickup", { cancelledFrom: "paid", restockedAt: at }), []);
      assert.deepEqual(intents("cancelled", "pickup", { cancelledFrom: "needs_review" }), []);
    });

    it("names non-status events in the history", () => {
      const at = new Date();
      const [entry] = orderTimelineEntries([{ kind: "ready_for_pickup", fromStatus: "paid", toStatus: "paid", actor: ADMIN, note: "", createdAt: at }], "pickup", { paid: "Pago confirmado" });
      assert.deepEqual([entry.label, entry.previousLabel], ["Listo para retirar", null]);
    });

    it("tells the customer where the order is, without internal notes", async () => {
      const order = await paid();
      const view = async () => customerLogistics(await orders.getOrder(order.id));
      assert.equal((await view()).title, "Pago confirmado");
      await orders.markPreparing(ADMIN, order.id, "nota interna");
      assert.equal((await view()).title, "Estamos preparando tu pedido");
      await orders.markReadyForPickup(ADMIN, order.id, "");
      assert.equal((await view()).title, "Tu pedido está listo para retirar");
      await orders.cancelPaidOrder(ADMIN, order.id, { reason: "motivo interno", restock: false });
      let cancelled = await view();
      assert.equal(cancelled.title, "Pedido cancelado");
      assert.match(cancelled.detail, /devolución del dinero no es automática/);
      assert.doesNotMatch(cancelled.detail, /interno/);
      await refund(order.id, 1000000);
      assert.match((await view()).detail, /Registramos un reembolso de \$\s10\.000/);
      const sent = await shipped();
      assert.equal(customerLogistics(await orders.getOrder(sent.id)).title, "Tu pedido está en camino");
      assert.equal(customerLogistics(await orders.getOrder((await place()).id)), null);
    });
  });

  describe("payment advisories", () => {
    it("A5: drops the 'confirming' notice once the payment is applied", () => {
      const notice = { ok: false, text: "x" };
      assert.match(paymentPageNotice("confirming", "pending_payment", undefined).text, /Ya recibimos un pago/);
      assert.match(paymentPageNotice("confirming", "expired", undefined).text, /Ya recibimos un pago/);
      for (const status of ["paid", "shipped", "fulfilled", "cancelled"]) assert.equal(paymentPageNotice("confirming", status, undefined), undefined, status);
      assert.match(paymentPageNotice("unavailable", "pending_payment", notice).text, /No pudimos abrir/);
      assert.match(paymentPageNotice("not_payable", "paid", undefined).text, /no se puede pagar online/);
      assert.equal(paymentPageNotice("other", "pending_payment", notice), notice);
    });

    it("A6: counts a line break of the resolution note as one character", async () => {
      const order = await place();
      await run(mpPayment(order.id, { paidAmountMinor: 1 }));
      const anomalies = createAnomalyRepository(sql);
      const [{ id }] = await anomalies.listForOrder(order.id);
      const note = `${"a".repeat(RESOLUTION_NOTE_MAX - 2)}\r\nb`;
      await anomalies.resolve({ authUserId: "u1", email: ADMIN, role: "owner" }, order.id, id, note);
      const [resolved] = await anomalies.listForOrder(order.id);
      assert.equal(resolved.resolutionNote, note.replace("\r\n", "\n"));
    });
  });
});
