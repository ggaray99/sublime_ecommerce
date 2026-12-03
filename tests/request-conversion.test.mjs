// One-time conversion of an accepted custom request into a formal order
// (odd/tasks/launch-readiness.md, S4): what it keeps, the single ledger of its
// payments, no stock or reservation, no second charge, and the order lifecycle.
// PostgreSQL (PGlite).
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { orderActionsFor, paymentBadge, paymentExplanation } from "../src/components/admin/orders/detail-helpers.ts";
import { argentinaToday, createCustomRequestRepository, pendingMinor, requestStage } from "../src/server/custom-requests/repository.ts";
import { parseConversionForm } from "../src/server/custom-requests/validation.ts";
import { customerLogistics } from "../src/server/orders/customer-view.ts";
import { exportOrdersCsv } from "../src/server/orders/export.ts";
import { confirmManualPayment } from "../src/server/orders/manual-payment.ts";
import { runOrderCommand } from "../src/server/orders/order-commands.ts";
import { parseOrderSearch } from "../src/server/orders/order-search.ts";
import { createOrderRepository, orderTotalMinor } from "../src/server/orders/repository.ts";
import { canPayOnline, startMercadoPagoCheckout } from "../src/server/payments/checkout.ts";
import { createAnomalyRepository } from "../src/server/payments/anomalies.ts";
import { createPaymentRepository, reconcilePayment } from "../src/server/payments/webhook.ts";

const files = (folder) =>
  readdirSync(join("db", folder))
    .filter((name) => name.endsWith(".sql"))
    .sort()
    .map((name) => readFileSync(join("db", folder, name), "utf8"));

const ADMIN = "owner@example.com";
const ADDRESS = { recipient: "Ana", street: "San Martín", streetNumber: "100", apartment: "", city: "Mendoza", province: "Mendoza", postalCode: "5500", notes: "" };
const TRACKING = { carrier: "Andreani", code: "AB1", url: "" };
const code = (expected) => (error) => error.code === expected;

const plusDays = (days) => {
  const date = new Date(`${argentinaToday()}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

describe("request to order conversion (PGlite)", () => {
  let db;
  let sql;
  let requests;
  let orders;
  let payments;
  let seq = 0;

  before(async () => {
    db = new PGlite();
    for (const text of [...files("migrations"), ...files("seed")]) await db.exec(text);
    sql = { query: async (text, params) => (await db.query(text, params)).rows };
    requests = createCustomRequestRepository(sql);
    orders = createOrderRepository(sql);
    payments = createPaymentRepository(sql);
  });
  after(() => db.close());

  const count = async (text, params = []) => (await sql.query(`SELECT count(*)::int AS n FROM ${text}`, params))[0].n;
  const stock = () =>
    sql.query(
      `SELECT (SELECT coalesce(sum(on_hand), 0) FROM inventory)::int AS on_hand, (SELECT coalesce(sum(reserved), 0) FROM inventory)::int AS reserved,
              (SELECT count(*) FROM inventory_movements)::int AS moves, (SELECT count(*) FROM stock_reservations)::int AS holds`,
    );

  const pay = (id, amountMinor, kind = "deposit") =>
    requests.recordPayment(ADMIN, id, { kind, amountMinor, method: "transfer", reference: "op", note: "", idempotencyKey: `conv-pay-${++seq}` });

  /** An accepted request for $1.000 with a $400 deposit, `paid` of it already recorded. */
  const accepted = async (paid = 40000) => {
    const request = await requests.create({
      idempotencyKey: `conv-key-${++seq}`,
      customerId: null,
      contactName: "Ana Pérez",
      contactEmail: "ana@example.com",
      productType: "Stickers troquelados",
      quantity: 500,
      idea: "Una idea con suficiente detalle para el encargo.",
      reference: "",
      productSlug: null,
      file: { pathname: `requests/conv-${seq}.png`, originalName: "arte.png", contentType: "image/png", sizeBytes: 10 },
    });
    await requests.sendQuote(ADMIN, request.id, { quoteMinor: 100000, depositMinor: 40000, message: "Incluye diseño", validUntil: plusDays(7), etaDays: 10 });
    await requests.decide(request.id, "accept", "cliente", 1);
    if (paid) await pay(request.id, paid);
    return request.id;
  };

  const pickup = (overrides = {}) => ({ quoteVersion: 1, delivery: { method: "pickup" }, shippingMinor: 0, ...overrides });
  const shipping = (shippingMinor = 15000) => ({ quoteVersion: 1, delivery: { method: "shipping", address: ADDRESS }, shippingMinor });
  const convert = async (paid, input = pickup()) => {
    const requestId = await accepted(paid);
    const { orderId } = await requests.convertToOrder(ADMIN, requestId, input);
    return { requestId, orderId };
  };

  it("keeps customer, contact, description, quote version, payments, files and history", async () => {
    const requestId = await accepted(40000);
    const before = await stock();
    const result = await requests.convertToOrder(ADMIN, requestId, shipping(15000));
    assert.equal(result.changed, true);

    const order = await orders.getOrder(result.orderId);
    const request = await requests.get(requestId);
    assert.equal(order.customRequestId, requestId);
    assert.equal(order.customQuoteVersion, 1);
    assert.equal(order.customerId, request.customerId);
    assert.equal(order.contactName, "Ana Pérez");
    assert.equal(order.contactEmail, "ana@example.com");
    assert.deepEqual(order.delivery, { method: "shipping", address: ADDRESS });
    assert.equal(order.shippingMinor, 15000);
    assert.equal(order.subtotalMinor, 85000);
    assert.equal(orderTotalMinor(order), 100000, "the total is the accepted quote, shipping included");
    assert.equal(order.status, "pending_payment");
    assert.equal(order.paidMinor, 40000);
    assert.equal(order.items.length, 1);
    assert.equal(order.items[0].quantity, 1);
    assert.equal(order.items[0].lineTotalMinor, 85000);
    assert.equal(order.items[0].sku, `ENC-${request.number}`);
    assert.match(order.items[0].name, /Stickers troquelados \(500 unidades aprox\.\)/);
    assert.match(order.events[0].note, new RegExp(`ENC-${request.number}`));

    assert.ok(request.convertedAt);
    assert.equal(request.status, "accepted");
    assert.equal(request.order.id, order.id);
    assert.equal(request.order.number, order.number);
    assert.equal(request.order.accessToken, order.accessToken);
    assert.equal(request.files.length, 1);
    assert.equal(request.payments.length, 1);
    assert.equal(request.idea, "Una idea con suficiente detalle para el encargo.");
    assert.match(request.events.at(-1).note, new RegExp(`SUB-${order.number}`));

    const [notice] = await sql.query("SELECT payload FROM notification_outbox WHERE kind = 'request.converted' AND payload ->> 'requestId' = $1", [requestId]);
    assert.deepEqual(notice.payload, { requestId, number: request.number, quoteVersion: 1, orderId: order.id, orderNumber: order.number });
    assert.deepEqual(await stock(), before, "no stock, movement or reservation");
    assert.equal(await count("order_items WHERE order_id = $1 AND variant_id IS NULL", [order.id]), 1);

    const list = await requests.search({ query: `ENC-${request.number}`, page: 1 });
    assert.deepEqual(list.items[0].order, { id: order.id, number: order.number });
  });

  it("creates a paid order when the quote is already paid in full", async () => {
    const { orderId } = await convert(100000);
    const order = await orders.getOrder(orderId);
    assert.equal(order.status, "paid");
    assert.equal(order.paidMinor, 100000);
    assert.equal(order.events.at(-1).toStatus, "paid");
  });

  it("converts once: a repeat or a double submit never creates a second order", async () => {
    const requestId = await accepted();
    const [first, second] = await Promise.all([requests.convertToOrder(ADMIN, requestId, pickup()), requests.convertToOrder(ADMIN, requestId, pickup())]);
    const third = await requests.convertToOrder(ADMIN, requestId, shipping());
    assert.equal([first, second].filter((result) => result.changed).length, 1);
    assert.equal(first.orderId, second.orderId);
    assert.deepEqual(third, { changed: false, orderId: first.orderId, orderNumber: first.orderNumber });
    assert.equal(await count("orders WHERE custom_request_id = $1", [requestId]), 1);
    assert.equal(await count("custom_request_events WHERE request_id = $1 AND note LIKE 'Convertido%'", [requestId]), 1);
    // The database refuses a second order for the request by itself.
    await assert.rejects(
      sql.query(
        `INSERT INTO orders (access_token, contact_name, contact_email, delivery, subtotal_minor, idempotency_key, expires_at, custom_request_id, custom_quote_version)
         VALUES (repeat('a', 32), 'Ana', 'ana@example.com', '{"method":"pickup"}', 1, 'other-key-1', now(), $1, 1)`,
        [requestId],
      ),
      /duplicate key/,
    );
  });

  it("works from production and finished; refuses other states, stale quotes and impossible shipping", async () => {
    const producing = await accepted();
    await requests.startProduction(ADMIN, producing, "");
    await requests.markFinished(ADMIN, producing, "");
    assert.equal((await requests.convertToOrder(ADMIN, producing, pickup())).changed, true);

    const stale = await accepted();
    await assert.rejects(requests.convertToOrder(ADMIN, stale, pickup({ quoteVersion: 2 })), code("stale_quote"));
    await assert.rejects(requests.convertToOrder(ADMIN, stale, shipping(100000)), code("invalid_input"));
    await assert.rejects(requests.convertToOrder(ADMIN, stale, pickup({ shippingMinor: 100 })), code("invalid_input"));
    await requests.cancel(ADMIN, stale, "no va");
    await assert.rejects(requests.convertToOrder(ADMIN, stale, pickup()), code("invalid_transition"));

    const delivered = await accepted(100000);
    await requests.startProduction(ADMIN, delivered, "");
    await requests.markFinished(ADMIN, delivered, "");
    await requests.markDelivered(ADMIN, delivered, "");
    await assert.rejects(requests.convertToOrder(ADMIN, delivered, pickup()), code("invalid_transition"));
    assert.equal(await count("orders WHERE custom_request_id = ANY($1::uuid[])", [[stale, delivered]]), 0);
  });

  it("keeps one ledger: balance payments are recorded on the request and complete the order", async () => {
    const { requestId, orderId } = await convert(40000);
    await pay(requestId, 10000, "balance");
    let order = await orders.getOrder(orderId);
    assert.equal(order.status, "pending_payment");
    assert.equal(order.paidMinor, 50000);
    await assert.rejects(orders.markPreparing(ADMIN, orderId, ""), code("invalid_transition"));
    await assert.rejects(orders.markFulfilled(ADMIN, orderId, ""), code("invalid_transition"));

    const last = { kind: "balance", amountMinor: 50000, method: "cash", reference: "", note: "", idempotencyKey: "conv-last" };
    assert.deepEqual(await requests.recordPayment(ADMIN, requestId, last), { duplicate: false });
    assert.deepEqual(await requests.recordPayment(ADMIN, requestId, last), { duplicate: true });
    order = await orders.getOrder(orderId);
    assert.equal(order.status, "paid");
    assert.equal(order.paidMinor, 100000);
    assert.equal(order.events.filter((event) => event.toStatus === "paid").length, 1);
    await assert.rejects(pay(requestId, 1, "balance"), code("over_total"));
  });

  it("a payment read before the conversion still completes the new order", async () => {
    const requestId = await accepted(40000);
    let orderId;
    // The conversion commits between the payment's read and its write.
    const racing = createCustomRequestRepository({
      query: async (text, params) => {
        if (!orderId && text.includes("INSERT INTO custom_request_payments")) ({ orderId } = await requests.convertToOrder(ADMIN, requestId, pickup()));
        return sql.query(text, params);
      },
    });
    await racing.recordPayment(ADMIN, requestId, { kind: "balance", amountMinor: 60000, method: "cash", reference: "", note: "", idempotencyKey: "race-pay" });
    const order = await orders.getOrder(orderId);
    assert.equal(order.status, "paid");
    assert.equal((await requests.get(requestId)).paidMinor, 100000);
  });

  it("a conversion read before a payment is refused, never created with old money", async () => {
    const requestId = await accepted(40000);
    let paid = false;
    const racing = createCustomRequestRepository({
      query: async (text, params) => {
        if (!paid && text.includes("INSERT INTO orders")) {
          paid = true;
          await pay(requestId, 60000, "balance");
        }
        return sql.query(text, params);
      },
    });
    await assert.rejects(racing.convertToOrder(ADMIN, requestId, pickup()), code("invalid_transition"));
    assert.equal(await count("orders WHERE custom_request_id = $1", [requestId]), 0);
    assert.equal((await requests.get(requestId)).convertedAt, null);
  });

  it("never charges again: no online checkout, manual confirmation or applied webhook", async () => {
    const { orderId } = await convert(40000);
    const order = await orders.getOrder(orderId);
    const later = { ...order, expiresAt: new Date(Date.now() + 3_600_000) };
    assert.equal(canPayOnline(later), false);
    const started = await startMercadoPagoCheckout(
      {
        accessToken: async () => "token",
        client: { createCheckoutOrder: async () => assert.fail("no checkout for a converted order") },
        hasPaid: async () => false,
        recordStarted: async () => {},
      },
      later,
      { returnUrl: "https://tienda.example/pedido" },
    );
    assert.deepEqual(started, { ok: false, reason: "not_payable" });

    await assert.rejects(
      confirmManualPayment(orders, ADMIN, orderId, { paymentMethod: "cash", justification: "visto" }),
      code("invalid_transition"),
    );
    await assert.rejects(orders.confirmPayment("mercadopago", orderId), code("invalid_transition"));

    const notice = { id: "ORDCONV1", externalReference: orderId, status: "processed", statusDetail: "", paidAmountMinor: 100000, currency: "ARS" };
    const deps = { getOrder: async () => notice, orders, payments };
    assert.equal(await reconcilePayment(deps, notice.id), "conflict");
    assert.equal(await reconcilePayment(deps, notice.id), "conflict");
    const after = await orders.getOrder(orderId);
    assert.equal(after.status, "pending_payment");
    assert.equal(after.paidMinor, 140000, "the unexpected money is kept apart, to be refunded");
    const anomalies = await createAnomalyRepository(sql).listForOrder(orderId);
    assert.deepEqual(anomalies.map((anomaly) => anomaly.kind), ["double_charge"]);
    assert.equal((await payments.awaitingCheck(100)).includes(notice.id), false);
  });

  it("shows a partly paid conversion as partly paid, never as paid", async () => {
    const partial = await orders.getOrder((await convert(40000)).orderId);
    assert.equal(paymentBadge(partial).label, "Pago parcial");
    assert.match(paymentExplanation(partial), /encargo/);
    assert.doesNotMatch(paymentExplanation(partial), /queda reservado/);
    const unpaid = await orders.getOrder((await convert(0)).orderId);
    assert.equal(paymentBadge(unpaid).label, "Pago pendiente");
    const full = await orders.getOrder((await convert(100000)).orderId);
    assert.equal(paymentBadge(full).label, "Pagado");
    assert.match(paymentExplanation(full), /encargo/);
    // Catalog orders keep their wording.
    assert.equal(paymentBadge({ status: "pending_payment", customRequestId: null, paidMinor: 0 }).label, "Pago pendiente");
    assert.match(paymentExplanation({ status: "pending_payment", customRequestId: null }), /El stock queda reservado/);
  });

  it("never expires, and releases no stock", async () => {
    const { orderId } = await convert(0);
    const before = await stock();
    await sql.query("UPDATE orders SET expires_at = now() - interval '30 days' WHERE id = $1", [orderId]);
    await orders.releaseExpired();
    assert.equal((await orders.getOrder(orderId)).status, "pending_payment");
    assert.deepEqual(await stock(), before);
  });

  it("follows the order lifecycle and mirrors the delivery on the request", async () => {
    const { requestId, orderId } = await convert(100000, shipping());
    await orders.markPreparing(ADMIN, orderId, "");
    await orders.markShipped(ADMIN, orderId, TRACKING, "");
    await orders.markFulfilled(ADMIN, orderId, "");
    const request = await requests.get(requestId);
    assert.equal(request.status, "delivered");
    assert.equal(request.events.at(-1).toStatus, "delivered");
    assert.match(request.events.at(-1).note, /SUB-/);
    assert.equal((await orders.getOrder(orderId)).status, "fulfilled");
  });

  it("keeps production tracking on the request but not delivery or cancellation", async () => {
    const { requestId } = await convert(40000);
    await assert.rejects(requests.cancel(ADMIN, requestId, "no va"), code("converted"));
    await requests.startProduction(ADMIN, requestId, "");
    await requests.markFinished(ADMIN, requestId, "");
    assert.equal(requestStage(await requests.get(requestId)), "ready");
    await assert.rejects(requests.markDelivered(ADMIN, requestId, ""), code("converted"));
    await assert.rejects(requests.sendQuote(ADMIN, requestId, { quoteMinor: 1, depositMinor: null, message: "", validUntil: plusDays(1), etaDays: null }), code("invalid_transition"));
    const request = await requests.get(requestId);
    assert.equal(request.status, "in_production");
    assert.equal(pendingMinor(request), 60000);
  });

  it("cancels an unpaid converted order: refunds capped at the money received, the request closes, no stock", async () => {
    const { requestId, orderId } = await convert(40000);
    const before = await stock();
    await orders.cancelOrder(ADMIN, orderId, "se arrepintió");
    const order = await orders.getOrder(orderId);
    assert.equal(order.status, "cancelled");
    assert.equal(order.paidMinor, 40000);
    assert.equal((await requests.get(requestId)).status, "cancelled");
    assert.deepEqual(await stock(), before);
    assert.match(customerLogistics(order).detail, /devolución/);
    assert.equal((await orders.searchOrders(parseOrderSearch({ reembolso: "pendiente", q: String(order.number) }))).total, 1);

    const refund = (amountMinor, key) => orders.recordRefund(ADMIN, orderId, { amountMinor, method: "transfer", reference: "", note: "devolución", idempotencyKey: key });
    await assert.rejects(refund(40001, "conv-refund-1"), code("refund_exceeds_paid"));
    assert.deepEqual(await refund(40000, "conv-refund-2"), { changed: true, remainingMinor: 0 });
    await assert.rejects(pay(requestId, 100, "balance"), code("invalid_transition"));
    await assert.rejects(orders.restockCancelledOrder(ADMIN, orderId, {}), code("invalid_transition"));
  });

  it("cancels a paid converted order without ever offering or applying a restock", async () => {
    const { requestId, orderId } = await convert(100000);
    const before = await stock();
    await assert.rejects(orders.cancelPaidOrder(ADMIN, orderId, { reason: "x", restock: true }), code("invalid_input"));
    const refused = await runOrderCommand(orders, ADMIN, "cancel_paid", { orderId, note: "x", restock: "restock" });
    assert.match(refused.error, /stock/);
    const done = await runOrderCommand(orders, ADMIN, "cancel_paid", { orderId, note: "no lo quiere" });
    assert.match(done.ok, /No había stock que reponer/);
    const order = await orders.getOrder(orderId);
    assert.equal(order.status, "cancelled");
    assert.equal(order.restockedAt, null);
    assert.equal(order.paidMinor, 100000);
    assert.equal((await requests.get(requestId)).status, "cancelled");
    assert.deepEqual(await stock(), before);
    assert.deepEqual(orderActionsFor("cancelled", "pickup", order), []);
    const restock = await runOrderCommand(orders, ADMIN, "restock", { orderId });
    assert.match(restock.error, /stock/);
    // A normal cancelled paid order still offers it.
    assert.deepEqual(orderActionsFor("cancelled", "pickup", { cancelledFrom: "paid" }).map((action) => action.intent), ["restock"]);
  });

  it("appears in the order export without a catalog product", async () => {
    const { orderId } = await convert(40000);
    const csv = await exportOrdersCsv(sql, [orderId], { pending_payment: "Pendiente de pago" });
    assert.match(csv, /1 × Encargo ENC-\d+/);
    assert.match(csv, /Presupuesto de encargo/);
  });
});

describe("conversion form", () => {
  const base = { quoteVersion: "2", deliveryMethod: "pickup", confirm: "on" };
  const address = { recipient: "Ana", street: "San Martín", streetNumber: "100", city: "Mendoza", province: "Mendoza", postalCode: "5500", addressNotes: "timbre" };

  it("reads a pickup", () => {
    assert.deepEqual(parseConversionForm(base), { ok: true, value: { quoteVersion: 2, delivery: { method: "pickup" }, shippingMinor: 0 } });
  });

  it("reads a shipment with the shipping part of the quote, which is never assumed", () => {
    const parsed = parseConversionForm({ ...base, ...address, deliveryMethod: "shipping", shippingCost: "1.500" });
    assert.equal(parsed.ok, true);
    assert.equal(parsed.value.shippingMinor, 150000);
    assert.equal(parsed.value.delivery.address.notes, "timbre");
    assert.equal(parseConversionForm({ ...base, ...address, deliveryMethod: "shipping", shippingCost: "0" }).value.shippingMinor, 0);
    assert.ok(parseConversionForm({ ...base, ...address, deliveryMethod: "shipping" }).errors.shippingCost);
  });

  it("refuses a missing method, address, confirmation, or a shipping cost on a pickup", () => {
    assert.ok(parseConversionForm({ ...base, deliveryMethod: "" }).errors.deliveryMethod);
    assert.ok(parseConversionForm({ ...base, deliveryMethod: "shipping", shippingCost: "0" }).errors.street);
    assert.ok(parseConversionForm({ ...base, confirm: "" }).errors.confirm);
    assert.ok(parseConversionForm({ ...base, shippingCost: "100" }).errors.shippingCost);
    assert.ok(parseConversionForm({ ...base, quoteVersion: "" }).errors.form);
  });
});
