// Payment integrity (odd/tasks/launch-readiness.md, T4): no lost confirmation, no
// hidden double charge, anomalies persisted until a person resolves them, and no
// second payment invited while one is being confirmed. Real orders in PGlite.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { confirmManualPayment, parseManualPayment } from "../src/server/orders/manual-payment.ts";
import { createOrderRepository } from "../src/server/orders/repository.ts";
import { createAnomalyRepository } from "../src/server/payments/anomalies.ts";
import { startMercadoPagoCheckout } from "../src/server/payments/checkout.ts";
import { paymentReturnView } from "../src/server/payments/return-view.ts";
import { reconcilePendingPayments } from "../src/server/payments/reconcile.ts";
import { createPaymentRepository, reconcilePayment } from "../src/server/payments/webhook.ts";

const files = (folder) =>
  readdirSync(join("db", folder))
    .filter((name) => name.endsWith(".sql"))
    .sort()
    .map((name) => readFileSync(join("db", folder, name), "utf8"));

describe("payment integrity (PGlite)", () => {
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
    // Each test starts with no checkout waiting for the periodic check.
    await db.exec("DELETE FROM payments");
  });

  const place = (quantity = 1) =>
    orders.placeOrder({
      contactName: "Ana Pérez",
      contactEmail: "ana@example.com",
      contactPhone: "",
      delivery: { method: "pickup" },
      notes: "",
      shipping: { method: "pickup", costMinor: 0, label: "Retiro", ruleId: null, free: false, etaMinDays: null, etaMaxDays: null },
      idempotencyKey: `integrity-${++counter}-key`,
      customerId: null,
      lines: [{ sku: "SUB-P08", productId: "p08", name: "Pack", quantity, unitPriceMinor: 890000 }],
    });
  const expire = async (orderId) => {
    await db.query("UPDATE stock_reservations SET expires_at = now() - interval '1 minute' WHERE order_id = $1", [orderId]);
    await orders.releaseExpired();
  };
  const paymentFor = (orderId, overrides = {}) => ({
    id: `ORDTSTINT${String(++counter).padStart(6, "0")}`,
    status: "processed",
    statusDetail: "accredited",
    externalReference: orderId,
    paidAmountMinor: 890000,
    currency: "ARS",
    ...overrides,
  });
  const run = (payment, repo = orders) => reconcilePayment({ getOrder: async () => payment, orders: repo, payments }, payment.id);
  const check = (payment, repo = orders) => reconcilePendingPayments({ getOrder: async () => payment, orders: repo, payments }, 50);
  const status = async (id) => (await orders.getOrder(id)).status;
  const stock = async () =>
    (await db.query("SELECT i.on_hand, i.reserved FROM inventory i JOIN product_variants v ON v.id = i.variant_id WHERE v.sku = 'SUB-P08'")).rows[0];
  const anomalies = async (orderId) =>
    (await db.query("SELECT kind, external_id, resolved_at FROM payment_anomalies WHERE order_id = $1 ORDER BY id", [orderId])).rows;
  const age = (paymentId, interval = "5 minutes", column = "updated_at") =>
    db.query(`UPDATE payments SET ${column} = now() - $2::interval WHERE external_id = $1`, [paymentId, interval]);
  const failingOnce = () => {
    let fail = true;
    return {
      ...orders,
      confirmPayment: async (...args) => {
        if (fail) {
          fail = false;
          throw new Error("database connection lost");
        }
        return orders.confirmPayment(...args);
      },
    };
  };
  /** Runs `meanwhile` just before the confirmation, as a concurrent request would. */
  const racing = (meanwhile) => ({
    ...orders,
    confirmPayment: async (...args) => {
      await meanwhile();
      return orders.confirmPayment(...args);
    },
  });

  describe("1. a confirmation that fails is retried by the periodic check", () => {
    it("confirms a paid payment whose order is still pending, selling the stock once", async () => {
      const order = await place(2);
      const payment = paymentFor(order.id, { paidAmountMinor: 2 * 890000 });
      const repo = failingOnce();
      await assert.rejects(run(payment, repo), /connection lost/);
      assert.equal(await status(order.id), "pending_payment");
      await age(payment.id);
      assert.deepEqual(await check(payment, repo), { checked: 1, confirmed: 1, failed: 0 });
      assert.equal(await status(order.id), "paid");
      assert.deepEqual(await stock(), { on_hand: 18, reserved: 0 });
      await age(payment.id);
      assert.deepEqual(await check(payment, repo), { checked: 0, confirmed: 0, failed: 0 });
    });

    it("keeps retrying a paid payment of an expired order, even after a day", async () => {
      const order = await place();
      const payment = paymentFor(order.id);
      await assert.rejects(run(payment, failingOnce()), /connection lost/);
      await expire(order.id);
      await age(payment.id);
      await age(payment.id, "3 days", "created_at");
      assert.deepEqual(await check(payment), { checked: 1, confirmed: 1, failed: 0 });
      assert.equal(await status(order.id), "paid");
    });

    it("never swallows a database failure while reading the order", async () => {
      const order = await place();
      const broken = {
        ...orders,
        getOrder: async () => {
          throw new Error("database connection lost");
        },
      };
      await assert.rejects(run(paymentFor(order.id), broken), /connection lost/);
    });

    it("flags later a double charge whose anomaly could not be saved", async () => {
      const order = await place();
      await orders.confirmPayment("owner@example.com", order.id, "Transferencia.");
      const payment = paymentFor(order.id);
      const unsaved = {
        ...payments,
        flag: async () => {
          throw new Error("database connection lost");
        },
      };
      await assert.rejects(reconcilePayment({ getOrder: async () => payment, orders, payments: unsaved }, payment.id), /connection lost/);
      await age(payment.id);
      assert.deepEqual(await check(payment), { checked: 1, confirmed: 0, failed: 0 });
      assert.deepEqual((await anomalies(order.id)).map((row) => row.kind), ["double_charge"]);
      await age(payment.id);
      assert.deepEqual(await check(payment), { checked: 0, confirmed: 0, failed: 0 });
    });

    it("keeps the paid state of a payment Mercado Pago no longer finds", async () => {
      const order = await place();
      const payment = paymentFor(order.id);
      await assert.rejects(run(payment, failingOnce()), /connection lost/);
      await payments.markChecked(payment.id, "not_found");
      assert.equal(await payments.hasPaid(order.id), true);
    });

    it("does not retry forever a paid payment that was refused as an anomaly", async () => {
      const order = await place();
      const payment = paymentFor(order.id, { paidAmountMinor: 100 });
      assert.equal(await run(payment), "mismatch");
      await age(payment.id);
      assert.deepEqual(await check(payment), { checked: 0, confirmed: 0, failed: 0 });
    });
  });

  describe("2. a second charge is never hidden as a duplicate", () => {
    it("flags an approved payment for an order that was confirmed by hand", async () => {
      const order = await place();
      await orders.confirmPayment("owner@example.com", order.id, "Transferencia.");
      const payment = paymentFor(order.id);
      assert.equal(await run(payment), "conflict");
      assert.deepEqual((await anomalies(order.id)).map((row) => [row.kind, row.external_id]), [["double_charge", payment.id]]);
    });

    it("reads the order again when it is cancelled while the payment is applied", async () => {
      const order = await place();
      const payment = paymentFor(order.id);
      await expire(order.id);
      assert.equal(await run(payment, racing(() => orders.cancelOrder("owner@example.com", order.id, "Desistió"))), "conflict");
      assert.deepEqual((await anomalies(order.id)).map((row) => row.kind), ["paid_cancelled"]);
    });

    it("reads the order again when another payment confirms it first", async () => {
      const order = await place();
      const first = paymentFor(order.id);
      const second = paymentFor(order.id);
      assert.equal(await run(second, racing(() => run(first))), "conflict");
      assert.deepEqual((await anomalies(order.id)).map((row) => [row.kind, row.external_id]), [["double_charge", second.id]]);
      assert.equal(await run(first), "duplicate", "the payment that confirmed the order is not an anomaly");
      assert.equal((await anomalies(order.id)).length, 1);
    });

    it("keeps a repeated notice of the same payment as a duplicate when it raced itself", async () => {
      const order = await place();
      const payment = paymentFor(order.id);
      assert.equal(await run(payment, racing(() => run(payment))), "duplicate");
      assert.deepEqual(await anomalies(order.id), []);
    });
  });

  describe("3. refunds and chargebacks of a paid order are anomalies", () => {
    for (const kind of ["refunded", "charged_back"]) {
      it(`flags ${kind} once, without touching the order or its stock`, async () => {
        const order = await place();
        const payment = paymentFor(order.id);
        await run(payment);
        const before = await stock();
        assert.equal(await run({ ...payment, status: kind }), "conflict");
        assert.equal(await run({ ...payment, status: kind }), "conflict");
        assert.equal(await status(order.id), "paid");
        assert.deepEqual(await stock(), before);
        assert.deepEqual((await anomalies(order.id)).map((row) => row.kind), [kind]);
      });
    }

    it("does not flag a refund of an order that was never paid", async () => {
      const order = await place();
      assert.equal(await run(paymentFor(order.id, { status: "refunded" })), "recorded");
      assert.deepEqual(await anomalies(order.id), []);
    });
  });

  describe("4. mismatches and conflicts are persisted", () => {
    it("stores one anomaly per payment across webhook retries", async () => {
      const order = await place();
      const wrong = paymentFor(order.id, { paidAmountMinor: 100 });
      await run(wrong);
      await run(wrong);
      assert.deepEqual((await anomalies(order.id)).map((row) => [row.kind, row.external_id]), [["amount_mismatch", wrong.id]]);
    });

    it("flags a payment without stock, once for the notice that caused it and its retries", async () => {
      const order = await place(20);
      await expire(order.id);
      await place(20);
      const payment = paymentFor(order.id, { paidAmountMinor: 20 * 890000 });
      assert.equal(await run(payment), "needs_review");
      assert.equal(await run(payment), "conflict");
      assert.deepEqual((await anomalies(order.id)).map((row) => row.kind), ["paid_without_stock"]);
    });
  });

  describe("4. resolving anomalies", () => {
    const admin = { authUserId: "auth-owner", email: "owner@example.com", role: "owner" };
    let anomalyRepo;
    before(() => {
      anomalyRepo = createAnomalyRepository(sql);
    });
    beforeEach(() => db.exec("DELETE FROM payment_anomalies"));

    it("lists and counts the open ones, and closes one only with a note, audited", async () => {
      const order = await place();
      await run(paymentFor(order.id, { paidAmountMinor: 100 }));
      await run(paymentFor(order.id));
      await run(paymentFor(order.id));
      const counts = await anomalyRepo.countOpen();
      assert.deepEqual([counts.total, counts.orders, counts.byKind.amount_mismatch, counts.byKind.double_charge, counts.byKind.refunded], [2, 1, 1, 1, 0]);
      const open = await anomalyRepo.listOpen();
      assert.deepEqual(open.map((entry) => [entry.kind, entry.orderNumber]), [["double_charge", order.number], ["amount_mismatch", order.number]]);

      const [target] = open;
      await assert.rejects(anomalyRepo.resolve(admin, order.id, target.id, "   "), /cómo se resolvió/);
      await assert.rejects(anomalyRepo.resolve(admin, order.id, target.id, "x".repeat(501)), /500/);
      await assert.rejects(anomalyRepo.resolve(admin, (await place()).id, target.id, "Devuelto."), /ya estaba resuelta o no existe/);
      await anomalyRepo.resolve(admin, order.id, target.id, " Devolví el segundo cobro. ");
      await assert.rejects(anomalyRepo.resolve(admin, order.id, target.id, "Otra vez."), /ya estaba resuelta/);

      const [resolved] = (await anomalyRepo.listForOrder(order.id)).filter((entry) => entry.resolvedAt);
      assert.deepEqual([resolved.id, resolved.resolvedBy, resolved.resolutionNote], [target.id, "owner@example.com", "Devolví el segundo cobro."]);
      assert.equal((await anomalyRepo.countOpen()).total, 1);
      const audit = (await db.query("SELECT actor_email, entity, entity_id, changes FROM audit_logs WHERE action = 'order.anomaly_resolved'")).rows;
      assert.equal(audit.length, 1);
      assert.deepEqual([audit[0].actor_email, audit[0].entity, audit[0].entity_id, audit[0].changes.note], ["owner@example.com", "order", `SUB-${order.number}`, "Devolví el segundo cobro."]);
    });

    it("a resolved anomaly stays resolved when the notice repeats", async () => {
      const order = await place();
      const wrong = paymentFor(order.id, { paidAmountMinor: 100 });
      await run(wrong);
      const [entry] = await anomalyRepo.listForOrder(order.id);
      await anomalyRepo.resolve(admin, order.id, entry.id, "Devuelto.");
      await run(wrong);
      assert.equal((await anomalyRepo.countOpen()).total, 0);
      assert.equal((await anomalyRepo.listForOrder(order.id)).length, 1);
    });
  });

  describe("5. no second payment while one is being confirmed", () => {
    const view = (input) => paymentReturnView({ orderStatus: "pending_payment", hasPaid: false, payable: true, ...input });

    it("offers to pay a pending order, and again after a rejected or abandoned payment", () => {
      for (const returnStatus of [undefined, "rejected", "null"]) assert.equal(view({ returnStatus }).showPay, true, String(returnStatus));
    });

    it("hides the pay button after returning from Mercado Pago with a payment under way, without calling the order paid", () => {
      for (const returnStatus of ["approved", "in_process", "pending"]) {
        const result = view({ returnStatus });
        assert.equal(result.showPay, false, returnStatus);
        assert.equal(result.confirming, true, returnStatus);
        assert.equal(result.notice.ok, true);
      }
    });

    it("hides it when the store already received a payment, whatever the URL says", () => {
      for (const returnStatus of [undefined, "rejected"]) {
        const result = view({ returnStatus, hasPaid: true });
        assert.equal(result.showPay, false);
        assert.equal(result.confirming, true);
        assert.match(result.notice.text, /No vuelvas a pagar/);
      }
    });

    it("says nothing about a return once the order moved on", () => {
      assert.deepEqual(view({ orderStatus: "paid", returnStatus: "approved", payable: false }), { showPay: false, confirming: false, notice: undefined });
    });

    it("never starts a checkout for an order with a payment already received", async () => {
      const order = await place();
      await assert.rejects(run(paymentFor(order.id), failingOnce()), /connection lost/);
      const calls = [];
      const result = await startMercadoPagoCheckout(
        {
          hasPaid: () => payments.hasPaid(order.id),
          accessToken: async () => "APP_USR-test",
          client: { createCheckoutOrder: async () => calls.push(1) },
          recordStarted: async () => {},
        },
        await orders.getOrder(order.id),
        { returnUrl: "https://tienda.test/pedido/x" },
      );
      assert.deepEqual(result, { ok: false, reason: "confirming" });
      assert.deepEqual(calls, []);
    });
  });

  describe("7. a manual payment says how and why", () => {
    const valid = { paymentMethod: "transfer", reference: " 0001-2345 ", justification: " Vimos la transferencia en el banco. " };

    it("requires a method and a justification, and bounds the reference", () => {
      assert.deepEqual(Object.keys(parseManualPayment({}).fields).sort(), ["justification", "paymentMethod"]);
      assert.ok(parseManualPayment({ ...valid, paymentMethod: "bitcoin" }).fields.paymentMethod);
      assert.ok(parseManualPayment({ ...valid, justification: "   " }).fields.justification);
      assert.ok(parseManualPayment({ ...valid, justification: "x".repeat(241) }).fields.justification);
      assert.ok(parseManualPayment({ ...valid, reference: "x".repeat(81) }).fields.reference);
      assert.equal(parseManualPayment({ ...valid, reference: "" }).ok, true);
    });

    it("records method, reference and justification in the order history", async () => {
      const order = await place();
      const result = await confirmManualPayment(orders, "owner@example.com", order.id, valid);
      assert.deepEqual(result, { ok: true, status: "paid" });
      const last = (await orders.getOrder(order.id)).events.at(-1);
      assert.equal(last.actor, "owner@example.com");
      assert.equal(last.note, "Pago manual. Medio: Transferencia bancaria. Referencia: 0001-2345. Justificación: Vimos la transferencia en el banco.");
    });

    it("keeps the longest justification whole, even on a late payment without stock", async () => {
      const order = await place(20);
      await expire(order.id);
      await place(20);
      const justification = "y".repeat(240);
      const result = await confirmManualPayment(orders, "owner@example.com", order.id, { paymentMethod: "mercadopago", reference: "r".repeat(80), justification });
      assert.deepEqual(result, { ok: true, status: "needs_review" });
      assert.ok((await orders.getOrder(order.id)).events.at(-1).note.endsWith(justification));
    });

    it("changes nothing without a justification, and cannot pose as Mercado Pago", async () => {
      const order = await place();
      assert.equal((await confirmManualPayment(orders, "owner@example.com", order.id, { ...valid, justification: "" })).ok, false);
      await assert.rejects(confirmManualPayment(orders, "mercadopago", order.id, valid), /actor/);
      assert.equal(await status(order.id), "pending_payment");
    });
  });

  describe("6. a late payment with a long note", () => {
    it("is confirmed when stock is free, with the note cut to fit the history", async () => {
      const order = await place(2);
      await expire(order.id);
      assert.equal(await orders.confirmPayment("owner@example.com", order.id, "x".repeat(500)), "paid");
      assert.deepEqual(await stock(), { on_hand: 18, reserved: 0 });
      assert.equal((await orders.getOrder(order.id)).events.at(-1).note.length, 500);
    });

    it("still goes to review when the stock is gone", async () => {
      const order = await place(20);
      await expire(order.id);
      await place(20);
      assert.equal(await orders.confirmPayment("owner@example.com", order.id, "x".repeat(500)), "needs_review");
    });
  });
});
