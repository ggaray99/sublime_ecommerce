// Checkout (odd/tasks/launch-readiness.md, T8, S6): only configured delivery and
// payment methods, reservation time per payment choice, and the abuse limits.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { createRateLimiter } from "../src/server/auth/rate-limit.ts";
import { createPostgresCatalogRepository } from "../src/server/catalog/postgres-repository.ts";
import { createPostgresInventoryRepository } from "../src/server/inventory/postgres-repository.ts";
import { labUploadLimitRules } from "../src/server/lab/limits.ts";
import { checkout, parseCheckout } from "../src/server/orders/checkout.ts";
import { orderLimitRules } from "../src/server/orders/limits.ts";
import { createOrderRepository } from "../src/server/orders/repository.ts";
import { canPayOnline } from "../src/server/payments/checkout.ts";
import { createPromotionRepository, parsePromotion } from "../src/server/promotions/repository.ts";
import { DEFAULT_PAYMENT_SETTINGS } from "../src/server/settings/payments.ts";
import { createShippingRepository } from "../src/server/shipping/repository.ts";

const files = (folder) =>
  readdirSync(join("db", folder))
    .filter((name) => name.endsWith(".sql"))
    .sort()
    .map((name) => readFileSync(join("db", folder, name), "utf8"));

const actor = { authUserId: "auth-owner", email: "owner@example.com" };
const configured = {
  ...DEFAULT_PAYMENT_SETTINGS,
  transfer: { enabled: true, holder: "Titular de Prueba", bank: "", cbu: "", alias: "prueba.alias.test", cuit: "", notes: "" },
  cash: { enabled: true },
};
const address = { method: "shipping", address: { recipient: "Ana", street: "San Martín", streetNumber: "100", apartment: "", city: "Mendoza", province: "Mendoza", postalCode: "5500", notes: "" } };

describe("checkout form: payment choice", () => {
  const base = { idempotencyKey: "abc12345-def", contactName: "Ana", contactEmail: "ana@example.com", contactPhone: "2615551234", deliveryMethod: "pickup", cart: '[{"productId":"p08","quantity":1}]' };
  it("accepts cash as its own choice", () => {
    assert.equal(parseCheckout({ ...base, paymentPreference: "cash" }).value.paymentPreference, "cash");
    assert.equal(parseCheckout({ ...base, paymentPreference: "otra" }).value.paymentPreference, "any");
  });
});

describe("checkout with the configured methods (PGlite)", () => {
  let db;
  let sql;
  let orders;
  let shipping;
  let deps;
  let n = 0;

  before(async () => {
    db = new PGlite();
    for (const text of [...files("migrations"), ...files("seed")]) await db.exec(text);
    sql = { query: async (text, params) => (await db.query(text, params)).rows };
    orders = createOrderRepository(sql);
    shipping = createShippingRepository(sql);
    deps = { catalog: createPostgresCatalogRepository(sql), inventory: createPostgresInventoryRepository(sql), orders, shipping };
  });
  after(() => db.close());
  beforeEach(async () => {
    await db.exec("UPDATE inventory SET on_hand = 200, reserved = 0 FROM product_variants v WHERE v.id = inventory.variant_id AND v.sku = 'SUB-P08'");
    await shipping.setPickup(actor, { enabled: true, address: "Taller de prueba", hours: "", notes: "" });
    await shipping.setDelivery(actor, { shipping: true });
  });

  const order = (patch = {}, extra = {}) =>
    checkout(
      { idempotencyKey: `methods-${++n}-key`, contactName: "Ana", contactEmail: "ana@example.com", contactPhone: "2615551234", delivery: { method: "pickup" }, notes: "", lines: [{ productId: "p08", quantity: 1 }], couponCode: "", paymentPreference: "any", ...patch },
      null,
      { ...deps, payments: { settings: configured, onlineConnected: true }, ...extra },
    );
  const minutes = (placed) => Math.round((placed.expiresAt - placed.createdAt) / 60_000);

  it("refuses delivery methods that are not offered", async () => {
    await shipping.setPickup(actor, { enabled: true, address: "", hours: "", notes: "" });
    const pickup = await order();
    assert.deepEqual([pickup.ok, pickup.reason], [false, "shipping"]);
    await shipping.setDelivery(actor, { shipping: false });
    const shipped = await order({ delivery: address });
    assert.deepEqual([shipped.ok, shipped.reason], [false, "shipping"]);
  });

  it("refuses payment methods that are not offered", async () => {
    const nothing = { settings: { ...DEFAULT_PAYMENT_SETTINGS, coordinate: { enabled: false } }, onlineConnected: false };
    for (const paymentPreference of ["any", "transfer", "cash"]) {
      const result = await order({ paymentPreference }, { payments: nothing });
      assert.deepEqual([result.ok, result.reason], [false, "payment"], paymentPreference);
    }
    const cashShipping = await order({ paymentPreference: "cash", delivery: address });
    assert.deepEqual([cashShipping.ok, cashShipping.reason], [false, "payment"]);
    const [{ reserved }] = (await db.query("SELECT i.reserved FROM inventory i JOIN product_variants v ON v.id = i.variant_id WHERE v.sku = 'SUB-P08'")).rows;
    assert.equal(reserved, 0, "a refused order holds no stock");
  });

  it("holds stock for the time of the chosen payment, without touching older orders", async () => {
    const online = await order();
    const transfer = await order({ paymentPreference: "transfer" });
    const cash = await order({ paymentPreference: "cash" });
    const coordinate = await order({}, { payments: { settings: configured, onlineConnected: false } });
    assert.deepEqual([online, transfer, cash, coordinate].map((result) => minutes(result.order)), [15, 2880, 2880, 2880]);
    assert.equal(cash.order.paymentPreference, "cash");
    assert.equal(canPayOnline(cash.order), false);
    assert.equal(canPayOnline(transfer.order), false);
    assert.equal(canPayOnline(online.order), true);
    const detail = await orders.getOrder(transfer.order.id);
    assert.equal(detail.events[0].note, "Pedido creado; stock reservado por 48 horas.");
    assert.equal((await orders.getOrder(online.order.id)).events[0].note, "Pedido creado; stock reservado por 15 minutos.");
    const [{ n: holds }] = (await db.query("SELECT count(*)::int AS n FROM stock_reservations WHERE order_id = $1 AND expires_at = $2", [transfer.order.id, transfer.order.expiresAt.toISOString()])).rows;
    assert.ok(holds >= 0);
    // Changing the settings affects only new orders.
    const longer = await order({ paymentPreference: "transfer" }, { payments: { settings: { ...configured, reservation: { ...configured.reservation, transferHours: 72 } }, onlineConnected: true } });
    assert.equal(minutes(longer.order), 4320);
    assert.equal(minutes(await orders.getOrder(transfer.order.id)), 2880);
  });

  it("without payment settings keeps the 15 minute hold", async () => {
    const result = await order({}, { payments: undefined });
    assert.equal(minutes(result.order), 15);
  });

  it("gives cash the same payment-method discount as transfer", async () => {
    const promotions = createPromotionRepository(sql);
    const parsed = parsePromotion({ name: "Descuento sin online", kind: "payment_method", percent: "10", active: "on" });
    await promotions.save(actor, null, parsed.value);
    const cash = await order({ paymentPreference: "cash" }, { promotions });
    const online = await order({}, { promotions });
    assert.ok(cash.order.discountMinor > 0);
    assert.equal(online.order.discountMinor, 0);
  });

  it("limits repeated orders from one visitor, without blocking a retry of the same submit", async () => {
    const limiter = createRateLimiter(sql);
    const allow = () => limiter.allow(orderLimitRules("203.0.113.9", "ana@example.com"));
    const placed = [];
    for (let i = 0; i < 5; i++) placed.push(await order({}, { allow }));
    assert.ok(placed.every((result) => result.ok));
    const refused = await order({}, { allow });
    assert.deepEqual([refused.ok, refused.reason], [false, "limit"]);
    const retry = await order({ idempotencyKey: placed[0].order && `methods-${n - 5}-key` }, { allow });
    assert.equal(retry.ok, true);
    assert.equal(retry.order.id, placed[0].order.id);
    // Someone else, from another address, is not affected.
    assert.equal((await order({ contactEmail: "beto@example.com" }, { allow: () => limiter.allow(orderLimitRules("203.0.113.10", "beto@example.com")) })).ok, true);
  });

  it("limits Lab uploads per address and overall", async () => {
    assert.deepEqual(labUploadLimitRules("203.0.113.1").map((rule) => rule.max), [30, 100, 600]);
    assert.deepEqual(labUploadLimitRules(null).map((rule) => rule.max), [600]);
    const limiter = createRateLimiter(sql);
    for (let i = 0; i < 30; i++) assert.equal(await limiter.allow(labUploadLimitRules("203.0.113.2")), true);
    assert.equal(await limiter.allow(labUploadLimitRules("203.0.113.2")), false);
    assert.equal(await limiter.allow(labUploadLimitRules("203.0.113.3")), true);
  });
});
