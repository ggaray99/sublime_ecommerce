// How a pending order is paid (odd/tasks/launch-readiness.md, T8, S6): the order
// page and the confirmation email say only what is configured, and carriers fill
// the tracking link at dispatch.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { composeQueued } from "../src/server/email/compose.ts";
import { parseEmailConfig } from "../src/server/email/config.ts";
import { runOrderCommand } from "../src/server/orders/order-commands.ts";
import { paymentGuidance } from "../src/server/orders/payment-guidance.ts";
import { createOrderRepository } from "../src/server/orders/repository.ts";
import { DEFAULT_CONTACT, createContactRepository } from "../src/server/settings/contact.ts";
import { createPaymentSettingsRepository, DEFAULT_PAYMENT_SETTINGS } from "../src/server/settings/payments.ts";
import { createShippingRepository } from "../src/server/shipping/repository.ts";
import { DEFAULT_PICKUP } from "../src/server/shipping/rules.ts";

const files = (folder) =>
  readdirSync(join("db", folder))
    .filter((name) => name.endsWith(".sql"))
    .sort()
    .map((name) => readFileSync(join("db", folder, name), "utf8"));

const actor = { authUserId: "auth-owner", email: "owner@example.com" };
const configured = {
  ...DEFAULT_PAYMENT_SETTINGS,
  transfer: { enabled: true, holder: "Titular de Prueba", bank: "Banco de Prueba", cbu: "", alias: "prueba.alias.test", cuit: "", notes: "Mandá el comprobante." },
};
const contact = { ...DEFAULT_CONTACT, whatsapp: "5492610000000" };
const pickup = { enabled: true, address: "Taller de prueba", hours: "Lunes a viernes", notes: "" };

describe("payment guidance", () => {
  const guide = (patch) => paymentGuidance({ preference: "transfer", online: false, settings: configured, pickup, contact, ...patch });

  it("shows the transfer data only when transfer is configured", () => {
    const ready = guide({});
    assert.equal(ready.kind, "transfer");
    assert.deepEqual(ready.rows.map(([label]) => label), ["Titular", "Banco", "Alias"]);
    assert.equal(ready.notes, "Mandá el comprobante.");
    assert.deepEqual(ready.contacts, ["WhatsApp: +5492610000000"]);
    const missing = guide({ settings: DEFAULT_PAYMENT_SETTINGS });
    assert.deepEqual([missing.kind, missing.rows], ["coordinate", []]);
    assert.doesNotMatch(missing.text, /te escrib/i);
  });

  it("cash is paid at the pickup point; online uses the button", () => {
    const cash = guide({ preference: "cash" });
    assert.deepEqual([cash.kind, cash.rows[0]], ["cash", ["Dirección", "Taller de prueba"]]);
    assert.equal(guide({ preference: "any", online: true }).kind, "online");
    const coordinate = guide({ preference: "any", contact: DEFAULT_CONTACT, pickup: DEFAULT_PICKUP });
    assert.deepEqual([coordinate.kind, coordinate.contacts], ["coordinate", []]);
  });
});

describe("confirmation email and dispatch (PGlite)", () => {
  let db;
  let sql;
  let orders;
  let n = 0;
  const config = parseEmailConfig({ EMAIL_PROVIDER: "log", BETTER_AUTH_URL: "https://tienda.example.com" });

  before(async () => {
    db = new PGlite();
    for (const text of [...files("migrations"), ...files("seed")]) await db.exec(text);
    sql = { query: async (text, params) => (await db.query(text, params)).rows };
    orders = createOrderRepository(sql);
    await createContactRepository(sql).save(actor, contact);
    await createShippingRepository(sql).setPickup(actor, pickup);
  });
  after(() => db.close());

  const place = (paymentPreference, delivery = { method: "pickup" }) =>
    orders.placeOrder({
      idempotencyKey: `guide-${++n}-key`,
      customerId: null,
      contactName: "Ana",
      contactEmail: "ana@example.com",
      contactPhone: "",
      delivery,
      notes: "",
      shipping: { method: delivery.method, costMinor: 0, label: "x", ruleId: null, free: false, etaMinDays: null, etaMaxDays: null },
      lines: [{ sku: "SUB-P08", productId: "p08", name: "Producto", quantity: 1, unitPriceMinor: 100000 }],
      paymentPreference,
      reservationMinutes: 2880,
    });
  const email = async (order, kind = "order.received") => composeQueued({ sql, config }, { kind, category: "transactional", data: { orderId: order.id }, recipient: "ana@example.com", recipientName: "Ana" });

  it("puts the transfer instructions in the confirmation of a transfer order", async () => {
    const order = await place("transfer");
    const before_ = await email(order);
    assert.doesNotMatch(before_.text, /Titular|te escrib|coordinamos los datos/i, "nothing is invented while unconfigured");
    await createPaymentSettingsRepository(sql).save(actor, configured);
    const message = await email(order);
    assert.match(message.text, /Titular: Titular de Prueba/);
    assert.match(message.text, /Alias: prueba\.alias\.test/);
    assert.match(message.text, /Mandá el comprobante\./);
    assert.match(message.text, new RegExp(`SUB-${order.number}`));
    assert.doesNotMatch((await email(await place("any"))).text, /prueba\.alias\.test/);
    assert.match((await email(await place("cash"))).text, /Dirección: Taller de prueba/);
  });

  it("fills the tracking link from the carrier's template only when none was typed", async () => {
    const address = { method: "shipping", address: { recipient: "Ana", street: "Calle", streetNumber: "1", apartment: "", city: "Mendoza", province: "Mendoza", postalCode: "5500", notes: "" } };
    const carriers = [{ name: "Correo de Prueba", urlTemplate: "https://seguimiento.example.com/{codigo}" }];
    const ship = async (values) => {
      const order = await place("any", address);
      await orders.confirmPayment("admin@example.com", order.id);
      const result = await runOrderCommand(orders, "admin@example.com", "ship", { orderId: order.id, ...values }, carriers);
      assert.ok(result.ok, result.error);
      return (await orders.getOrder(order.id)).tracking;
    };
    assert.equal((await ship({ carrier: "Correo de Prueba", trackingCode: "AB123" })).url, "https://seguimiento.example.com/AB123");
    assert.equal((await ship({ carrier: "Correo de Prueba", trackingCode: "AB123", trackingUrl: "https://otro.example.com/x" })).url, "https://otro.example.com/x");
    assert.equal((await ship({ carrier: "Moto de un amigo", trackingCode: "AB123" })).url, "");
  });
});
