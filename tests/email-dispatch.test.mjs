// Email dispatcher and send log (odd/tasks/launch-readiness.md, T7, S5): emails
// derived from recorded events, deduplicated, retried, never stale and never
// falsely marked as sent. Real orders and requests in PGlite; a fake transport.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { argentinaToday, createCustomRequestRepository } from "../src/server/custom-requests/repository.ts";
import { parseEmailConfig } from "../src/server/email/config.ts";
import { createEmailLog, MAX_ATTEMPTS } from "../src/server/email/log.ts";
import { createEmailService } from "../src/server/email/service.ts";
import { createLogTransport, EmailSendError } from "../src/server/email/transport.ts";
import { createOrderRepository } from "../src/server/orders/repository.ts";
import { createPaymentRepository } from "../src/server/payments/webhook.ts";
import { createOutboxRepository } from "../src/server/notifications/outbox.ts";

const files = (folder) =>
  readdirSync(join("db", folder))
    .filter((name) => name.endsWith(".sql"))
    .sort()
    .map((name) => readFileSync(join("db", folder, name), "utf8"));

const BASE = "https://tienda.example.com";
const ENV = {
  EMAIL_PROVIDER: "resend",
  RESEND_API_KEY: "test-key-not-real",
  EMAIL_FROM: "Sublime <pedidos@example.com>",
  EMAIL_ALLOWLIST: "@example.com",
  BETTER_AUTH_URL: BASE,
};
const ADMIN = "owner@example.com";
const ADDRESS = { recipient: "Ana", street: "San Martín", streetNumber: "100", apartment: "", city: "Mendoza", province: "Mendoza", postalCode: "5500", notes: "" };

describe("email dispatcher (PGlite)", () => {
  let db;
  let sql;
  let orders;
  let requests;
  let payments;
  let log;
  let sent;
  let failWith;
  let logged;
  let counter = 0;

  const transport = {
    name: "fake",
    async send(message) {
      if (failWith) throw failWith;
      sent.push(message);
      return { id: `fake-${sent.length}` };
    },
  };
  const service = (env = ENV, override) => {
    const config = parseEmailConfig(env);
    return createEmailService({ sql, config, transport: override === undefined ? (config.mode === "held" ? null : transport) : override, logger: (line) => logged.push(line) });
  };

  before(async () => {
    db = new PGlite();
    for (const text of [...files("migrations"), ...files("seed")]) await db.exec(text);
    sql = { query: async (text, params) => (await db.query(text, params)).rows };
    orders = createOrderRepository(sql);
    requests = createCustomRequestRepository(sql);
    payments = createPaymentRepository(sql);
    log = createEmailLog(sql);
  });
  after(() => db.close());
  beforeEach(async () => {
    sent = [];
    logged = [];
    failWith = null;
    await db.exec("UPDATE inventory SET on_hand = 50, reserved = 0 FROM product_variants v WHERE v.id = inventory.variant_id AND v.sku = 'SUB-P08'");
    // Every test starts from "enabled just now": earlier events are history.
    await db.exec("DELETE FROM email_messages");
    await db.exec("UPDATE email_settings SET enabled_at = clock_timestamp()");
  });

  const place = (method = "pickup", extra = {}) =>
    orders.placeOrder({
      contactName: "Ana Pérez",
      contactEmail: "ana@example.com",
      contactPhone: "",
      delivery: method === "pickup" ? { method } : { method, address: ADDRESS },
      notes: "",
      shipping: { method, costMinor: 0, label: "Envío", ruleId: null, free: false, etaMinDays: null, etaMaxDays: null },
      idempotencyKey: `email-${++counter}-key`,
      customerId: null,
      lines: [{ sku: "SUB-P08", productId: "p08", name: "Pack", quantity: 1, unitPriceMinor: 500000 }],
      ...extra,
    });
  const newRequest = () =>
    requests.create({
      idempotencyKey: `request-${++counter}-key`,
      customerId: null,
      contactName: "Beto",
      contactEmail: "beto@example.com",
      productType: "Remera",
      quantity: 3,
      idea: "Una idea con detalles privados suficientes para el formulario.",
      reference: "",
      productSlug: null,
      file: null,
    });
  const rows = async () => (await db.query("SELECT * FROM email_messages ORDER BY id")).rows;
  const kinds = async () => (await rows()).map((row) => `${row.kind}:${row.status}`);
  const subjects = () => sent.map((message) => message.subject);

  it("confirms a new order once, with its private link, and never stores the token", async () => {
    const order = await place();
    const result = await service().run();
    assert.equal(result.sent, 1);
    assert.equal(sent[0].to, "ana@example.com");
    assert.match(sent[0].subject, new RegExp(`SUB-${order.number}`));
    assert.ok(sent[0].text.includes(`${BASE}/pedido/${order.id}?t=${order.accessToken}`));
    assert.match(sent[0].text, /pendiente/i);
    assert.doesNotMatch(sent[0].subject, /pago confirmado|aprobado/i);
    await service().run();
    await service().run();
    assert.equal(sent.length, 1, "repeated runs never send twice");
    assert.ok(!JSON.stringify(await rows()).includes(order.accessToken), "no token in the send log");
    assert.ok(!logged.join("\n").includes(order.accessToken));
    const [row] = await rows();
    assert.deepEqual([row.status, row.attempts, row.provider, row.provider_message_id, row.category], ["sent", 1, "fake", "fake-1", "transactional"]);
  });

  it("confirms payment only from the recorded confirmation", async () => {
    const order = await place();
    await service().run();
    sent.length = 0;
    // A payment notice that did not confirm the order sends no approval.
    await payments.record({ id: "MPCREATED1", status: "action_required", statusDetail: "", paidAmountMinor: 0, currency: "ARS" }, order.id);
    await service().run();
    assert.deepEqual(subjects(), []);
    await orders.confirmPayment("mercadopago", order.id, "Mercado Pago, pago MPCREATED1.");
    await service().run();
    assert.equal(sent.length, 1);
    assert.match(sent[0].subject, /Confirmamos el pago/);
    await service().run();
    assert.equal(sent.length, 1);
  });

  it("announces a pending and a rejected payment while the order still waits", async () => {
    const order = await place();
    await service().run();
    sent.length = 0;
    await payments.record({ id: "MPPEND1", status: "processing", statusDetail: "", paidAmountMinor: 0, currency: "ARS" }, order.id);
    await service().run();
    assert.match(sent[0].subject, /pendiente/i);
    await payments.record({ id: "MPFAIL1", status: "failed", statusDetail: "", paidAmountMinor: 0, currency: "ARS" }, order.id);
    await service().run();
    await service().run();
    assert.equal(sent.length, 2);
    assert.match(sent[1].subject, /rechaz/i);
  });

  it("drops a rejection notice once the order is paid", async () => {
    const order = await place();
    await payments.record({ id: "MPFAIL2", status: "failed", statusDetail: "", paidAmountMinor: 0, currency: "ARS" }, order.id);
    // Queued while it waited (no provider yet), then paid.
    await service({}).run();
    await orders.confirmPayment(ADMIN, order.id, "Transferencia.");
    await service().run();
    assert.ok(!subjects().some((subject) => /rechaz/i.test(subject)));
    assert.ok((await kinds()).includes("payment.rejected:skipped"));
  });

  it("follows a shipment: preparing, dispatch with only the recorded tracking, correction and delivery", async () => {
    const order = await place("shipping");
    await orders.confirmPayment(ADMIN, order.id, "Transferencia.");
    await service().run();
    await orders.markPreparing(ADMIN, order.id, "nota interna reservada");
    await service().run();
    assert.match(sent.at(-1).subject, /preparando/i);
    assert.ok(!sent.at(-1).text.includes("nota interna reservada"));
    await orders.markShipped(ADMIN, order.id, { carrier: "Andreani", code: "AB123", url: "" }, "");
    await service().run();
    assert.match(sent.at(-1).subject, /despach/i);
    assert.ok(sent.at(-1).text.includes("Andreani") && sent.at(-1).text.includes("AB123"));
    assert.ok(!/andreani\.com/i.test(sent.at(-1).text), "no invented tracking URL");
    await orders.updateTracking(ADMIN, order.id, { carrier: "Andreani", code: "AB999", url: "https://seguimiento.example.com/AB999" }, "motivo interno");
    await service().run();
    assert.ok(sent.at(-1).text.includes("https://seguimiento.example.com/AB999"));
    assert.ok(!sent.at(-1).text.includes("motivo interno"));
    await orders.markFulfilled(ADMIN, order.id, "");
    await service().run();
    assert.match(sent.at(-1).subject, /entregado/i);
  });

  it("announces a pickup order ready to collect", async () => {
    const order = await place();
    await orders.confirmPayment(ADMIN, order.id, "Efectivo.");
    await service().run();
    await orders.markReadyForPickup(ADMIN, order.id, "");
    await service().run();
    assert.match(sent.at(-1).subject, /retirar/i);
  });

  it("confirms a cancellation and a recorded refund without internal notes", async () => {
    const order = await place();
    await orders.confirmPayment(ADMIN, order.id, "Transferencia.");
    await service().run();
    await orders.cancelPaidOrder(ADMIN, order.id, { reason: "razón interna", restock: true });
    await service().run();
    assert.match(sent.at(-1).subject, /cancel/i);
    assert.match(sent.at(-1).text, /no es automática/);
    assert.ok(!sent.at(-1).text.includes("razón interna"));
    await orders.recordRefund(ADMIN, order.id, { amountMinor: 500000, method: "transfer", reference: "ref-privada", note: "nota privada", idempotencyKey: "refund-email-1" });
    await service().run();
    assert.match(sent.at(-1).subject, /reembolso/i);
    assert.match(sent.at(-1).text, /5\.000/);
    assert.ok(!sent.at(-1).text.includes("nota privada") && !sent.at(-1).text.includes("ref-privada"));
  });

  it("follows a custom request from reception to delivery, with the balance", async () => {
    const request = await newRequest();
    await service().run();
    assert.match(sent[0].subject, new RegExp(`ENC-${request.number}`));
    assert.ok(sent[0].text.includes(`${BASE}/encargo/${request.id}?t=${request.accessToken}`));
    assert.ok(!sent[0].text.includes("detalles privados"), "free text is never echoed");
    const quote = { quoteMinor: 1000000, depositMinor: 400000, message: "", validUntil: argentinaToday(new Date(Date.now() + 7 * 86_400_000)), etaDays: 10 };
    const step = async (action) => {
      await action();
      await service().run();
      return sent.at(-1);
    };
    assert.match((await step(() => requests.sendQuote(ADMIN, request.id, quote))).subject, /presupuesto/i);
    assert.match((await step(() => requests.decide(request.id, "accept", "cliente", 1))).subject, /acept/i);
    const payment = { kind: "deposit", amountMinor: 400000, method: "transfer", reference: "", note: "interna", idempotencyKey: "pay-1" };
    assert.match((await step(() => requests.recordPayment(ADMIN, request.id, payment))).subject, /seña/i);
    assert.match((await step(() => requests.startProduction(ADMIN, request.id, ""))).subject, /producción/i);
    const finished = await step(() => requests.markFinished(ADMIN, request.id, ""));
    assert.match(finished.subject, /terminad/i);
    assert.match(finished.text, /saldo pendiente/i);
    assert.match(finished.text, /6\.000/);
    assert.match((await step(() => requests.markDelivered(ADMIN, request.id, ""))).subject, /entreg/i);
    assert.equal(sent.length, 7);
    assert.ok(!JSON.stringify(await rows()).includes(request.accessToken));
  });

  it("announces the conversion into an order once, without a second payment confirmation", async () => {
    const request = await newRequest();
    const quote = { quoteMinor: 1000000, depositMinor: null, message: "", validUntil: argentinaToday(new Date(Date.now() + 7 * 86_400_000)), etaDays: null };
    await requests.sendQuote(ADMIN, request.id, quote);
    await requests.decide(request.id, "accept", "cliente", 1);
    await service().run();
    sent.length = 0;
    const { orderId, orderNumber } = await requests.convertToOrder(ADMIN, request.id, { quoteVersion: 1, delivery: { method: "pickup" }, shippingMinor: 0 });
    const order = await orders.getOrder(orderId);
    await service().run();
    assert.equal(sent.length, 1);
    assert.match(sent[0].subject, new RegExp(`SUB-${orderNumber}`));
    assert.ok(sent[0].text.includes(`${BASE}/pedido/${orderId}?t=${order.accessToken}`));
    sent.length = 0;
    await requests.recordPayment(ADMIN, request.id, { kind: "balance", amountMinor: 1000000, method: "transfer", reference: "", note: "", idempotencyKey: "conv-pay" });
    await service().run();
    assert.equal(sent.length, 1, subjects().join(" | "));
    assert.match(sent[0].subject, new RegExp(`ENC-${request.number}`));
    assert.ok(!JSON.stringify(await rows()).includes(order.accessToken));
  });

  it("announces a declined quote", async () => {
    const request = await newRequest();
    const quote = { quoteMinor: 100000, depositMinor: null, message: "", validUntil: argentinaToday(new Date(Date.now() + 7 * 86_400_000)), etaDays: null };
    await requests.sendQuote(ADMIN, request.id, quote);
    await requests.decide(request.id, "decline", "cliente", 1);
    await service().run();
    assert.ok(subjects().some((subject) => /rechaz/i.test(subject)));
    // The quote notice is outdated by then: it is skipped, not sent.
    assert.ok((await kinds()).includes("request.quoted:skipped"));
  });

  it("never emails history from before it was enabled", async () => {
    const order = await place();
    await newRequest();
    await db.exec("UPDATE email_settings SET enabled_at = clock_timestamp()");
    const result = await service().run();
    assert.equal(result.queued, 0);
    assert.deepEqual(await rows(), []);
    // A new event of an old order is news.
    await orders.confirmPayment(ADMIN, order.id, "Transferencia.");
    await service().run();
    assert.deepEqual(await kinds(), ["order.paid:sent"]);
  });

  it("never emails events older than the maximum age", async () => {
    const order = await place();
    await db.exec("UPDATE email_settings SET enabled_at = now() - interval '30 days'");
    await db.query("UPDATE order_events SET created_at = now() - interval '3 days' WHERE order_id = $1", [order.id]);
    await db.exec("UPDATE notification_outbox SET created_at = now() - interval '3 days'");
    await db.exec("UPDATE payments SET created_at = now() - interval '3 days'");
    await db.exec("UPDATE order_events SET created_at = now() - interval '3 days'");
    assert.equal((await service().run()).queued, 0);
  });

  it("without a provider everything waits: nothing is sent, lost or marked as sent", async () => {
    await place();
    const result = await service({}).run();
    assert.equal(result.mode, "held");
    assert.equal(result.held, 1);
    assert.deepEqual(await kinds(), ["order.received:pending"]);
    assert.equal((await rows())[0].attempts, 0);
    // Once configured, it goes out.
    await service().run();
    assert.deepEqual(await kinds(), ["order.received:sent"]);
  });

  it("expires what waited too long, visibly, and a person can retry it", async () => {
    await place();
    await service({}).run();
    await db.exec("UPDATE email_messages SET expires_at = now() - interval '1 minute'");
    await service().run();
    assert.deepEqual(await kinds(), ["order.received:expired"]);
    assert.equal(sent.length, 0);
    const [row] = await rows();
    assert.equal(await log.retry(ADMIN, String(row.id), 48), true);
    await service().run();
    assert.deepEqual(await kinds(), ["order.received:sent"]);
    assert.equal(await log.retry(ADMIN, String(row.id), 48), false, "a sent email is never sent again");
    assert.equal(await log.retry(ADMIN, "abc", 48), false);
  });

  it("the explicit log mode simulates and never says sent", async () => {
    await place();
    const env = { EMAIL_PROVIDER: "log", BETTER_AUTH_URL: BASE };
    const result = await service(env, createLogTransport((line) => logged.push(line))).run();
    assert.deepEqual([result.simulated, result.sent], [1, 0]);
    assert.deepEqual(await kinds(), ["order.received:simulated"]);
    assert.equal((await rows())[0].sent_at, null);
  });

  it("outside the allowlist nothing is sent and it is visible", async () => {
    await place("pickup", { contactEmail: "cliente@gmail.com" });
    await service().run();
    assert.equal(sent.length, 0);
    const [row] = await rows();
    assert.equal(row.status, "skipped");
    assert.match(row.last_error, /lista permitida/);
  });

  it("retries with backoff, then fails visibly, with the same idempotency key", async () => {
    await place();
    failWith = new EmailSendError("Resend HTTP 500", true);
    const first = await service().run();
    assert.equal(first.failed, 1);
    let [row] = await rows();
    assert.deepEqual([row.status, row.attempts, row.last_error], ["pending", 1, "Resend HTTP 500"]);
    assert.ok(row.next_attempt_at > new Date());
    assert.equal((await service().run()).failed, 0, "not due yet");
    for (let attempt = 2; attempt <= MAX_ATTEMPTS; attempt++) {
      await db.exec("UPDATE email_messages SET next_attempt_at = now()");
      await service().run();
    }
    [row] = await rows();
    assert.deepEqual([row.status, row.attempts, row.sent_at], ["failed", MAX_ATTEMPTS, null]);
    assert.equal((await log.counts()).failed, 1);
    failWith = null;
    await log.retry(ADMIN, String(row.id), 48);
    await service().run();
    assert.equal(sent.length, 1);
    assert.equal(sent[0].idempotencyKey, `test:${row.dedup_key}`);
  });

  it("keeps provider keys of the store apart from the test environment's, which shares the account", async () => {
    await place();
    await service({ ...ENV, SUBLIME_ENV: "production", SUBLIME_EMAIL_IN_PRODUCTION: "enabled" }).run();
    const [row] = await rows();
    assert.equal(sent[0].idempotencyKey, `prod:${row.dedup_key}`);
  });

  it("a permanent rejection fails at once", async () => {
    await place();
    failWith = new EmailSendError("Resend HTTP 422 (validation_error)", false);
    await service().run();
    const [row] = await rows();
    assert.deepEqual([row.status, row.attempts], ["failed", 1]);
  });

  it("takes back a message whose run died while sending", async () => {
    await place();
    await service({}).run();
    await db.exec("UPDATE email_messages SET status = 'sending', next_attempt_at = now() - interval '1 minute'");
    await service().run();
    assert.deepEqual(await kinds(), ["order.received:sent"]);
  });

  it("leaves the webhook outbox untouched", async () => {
    await db.exec("DELETE FROM notification_outbox");
    await newRequest();
    await service().run();
    assert.deepEqual(await createOutboxRepository(sql).counts(), { pending: 1 });
  });

  it("lists the log for the admin panel with filters and pages", async () => {
    await place();
    await newRequest();
    await service().run();
    const page = await log.list({ status: "sent", page: 1, pageSize: 1 });
    assert.deepEqual([page.total, page.pages, page.items.length], [2, 2, 1]);
    assert.equal((await log.list({ status: "failed", page: 1 })).total, 0);
    assert.equal((await log.list({ category: "marketing", page: 1 })).total, 0);
  });
});
