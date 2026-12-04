// Launch logistics and settings (odd/tasks/launch-readiness.md, T8, S6): what the
// checkout may offer, payment settings, business data and carriers.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { paymentMethodLines, commercialLines, NO_COMMERCIAL_INFO } from "../src/lib/commercial.ts";
import { revokeAdmin } from "../src/server/settings/admin-access.ts";
import { createBusinessRepository, businessRows, isValidCuit, parseBusiness, DEFAULT_BUSINESS } from "../src/server/settings/business.ts";
import {
  createPaymentSettingsRepository,
  DEFAULT_PAYMENT_SETTINGS,
  durationLabel,
  parsePaymentSettings,
  paymentChoices,
  paymentOffer,
  reservationMinutes,
  transferRows,
} from "../src/server/settings/payments.ts";
import { createCarrierRepository, parseCarriers, trackingUrlFor } from "../src/server/shipping/carriers.ts";
import { createShippingRepository } from "../src/server/shipping/repository.ts";
import { pickupOffered, quoteShipping, shippingOffered } from "../src/server/shipping/rules.ts";

const files = (folder) =>
  readdirSync(join("db", folder))
    .filter((name) => name.endsWith(".sql"))
    .sort()
    .map((name) => readFileSync(join("db", folder, name), "utf8"));

const actor = { authUserId: "auth-owner", email: "owner@example.com" };
const rule = { id: "r", scope: "default", label: "País", province: null, city: null, postalFrom: null, postalTo: null, available: true, costMinor: 100, freeFromMinor: null, etaMinDays: 1, etaMaxDays: 2, active: true };
const transferForm = {
  mercadoPagoEnabled: "on",
  transferEnabled: "on",
  holder: "Titular de Prueba",
  bank: "Banco de Prueba",
  cbu: "0000000000000000000000",
  alias: "prueba.alias.test",
  cuit: "20-12345678-6",
  transferNotes: "Enviá el comprobante.",
  coordinateEnabled: "on",
  onlineMinutes: "15",
  transferHours: "48",
  cashHours: "48",
  coordinateHours: "48",
};
const settings = (patch = {}) => parsePaymentSettings({ ...transferForm, ...patch }).value;

describe("delivery offer", () => {
  it("never offers pickup without an address, even when enabled", () => {
    assert.equal(pickupOffered({ enabled: true, address: "", hours: "", notes: "" }), false);
    assert.equal(pickupOffered({ enabled: true, address: "  ", hours: "", notes: "" }), false);
    assert.equal(pickupOffered({ enabled: false, address: "Taller", hours: "", notes: "" }), false);
    assert.equal(pickupOffered({ enabled: true, address: "Taller", hours: "", notes: "" }), true);
  });

  it("offers shipping only when enabled and some active rule delivers somewhere", () => {
    assert.equal(shippingOffered([rule], true), true);
    assert.equal(shippingOffered([rule], false), false);
    assert.equal(shippingOffered([], true), false);
    assert.equal(shippingOffered([{ ...rule, active: false }], true), false);
    assert.equal(shippingOffered([{ ...rule, available: false }], true), false);
  });

  it("an uncovered address does not promise pickup by itself", () => {
    assert.doesNotMatch(quoteShipping([], { province: "Salta", city: "Salta", postalCode: "4400" }, 1).reason, /retiro/i);
  });
});

describe("payment settings", () => {
  it("starts with transfer and cash off, nothing invented, and the proposed reservation times", () => {
    assert.deepEqual(DEFAULT_PAYMENT_SETTINGS.transfer, { enabled: false, holder: "", bank: "", cbu: "", alias: "", cuit: "", notes: "" });
    assert.equal(DEFAULT_PAYMENT_SETTINGS.cash.enabled, false);
    assert.equal(DEFAULT_PAYMENT_SETTINGS.mercadoPago.enabled, true);
    assert.equal(DEFAULT_PAYMENT_SETTINGS.coordinate.enabled, true);
    assert.deepEqual(DEFAULT_PAYMENT_SETTINGS.reservation, { onlineMinutes: 15, transferHours: 48, cashHours: 48, coordinateHours: 48 });
  });

  it("requires holder and a CBU/CVU or alias to enable transfer, and validates formats", () => {
    const empty = parsePaymentSettings({ ...transferForm, holder: "", cbu: "", alias: "" });
    assert.deepEqual(Object.keys(empty.errors).sort(), ["cbu", "holder"]);
    const bad = parsePaymentSettings({ ...transferForm, cbu: "123", alias: "a b", cuit: "20-12345678-0", transferHours: "0", onlineMinutes: "5" });
    assert.deepEqual(Object.keys(bad.errors).sort(), ["alias", "cbu", "cuit", "onlineMinutes", "transferHours"]);
    assert.equal(parsePaymentSettings({ ...transferForm, transferEnabled: "off", holder: "", cbu: "", alias: "" }).ok, true);
    assert.equal(parsePaymentSettings({ ...transferForm, cbu: "" }).ok, true);
    assert.equal(settings({ cbu: "0000 0000 0000 0000 0000 00" }).transfer.cbu, "0000000000000000000000");
  });

  it("offers only what is configured; cash only with pickup", () => {
    const none = paymentOffer(DEFAULT_PAYMENT_SETTINGS, { onlineConnected: false, pickupOffered: true });
    assert.deepEqual(none, { online: false, coordinate: true, transfer: false, cash: false });
    const all = paymentOffer(settings({ cashEnabled: "on" }), { onlineConnected: true, pickupOffered: true });
    assert.deepEqual(all, { online: true, coordinate: false, transfer: true, cash: true });
    assert.equal(paymentOffer(settings({ cashEnabled: "on" }), { onlineConnected: true, pickupOffered: false }).cash, false);
    assert.equal(paymentOffer(settings({ mercadoPagoEnabled: "off" }), { onlineConnected: true, pickupOffered: true }).online, false);
    assert.deepEqual(paymentChoices(all, "pickup").map((choice) => choice.kind), ["online", "transfer", "cash"]);
    assert.deepEqual(paymentChoices(all, "shipping").map((choice) => [choice.kind, choice.preference]), [["online", "any"], ["transfer", "transfer"]]);
    assert.deepEqual(paymentChoices(none, "shipping").map((choice) => [choice.kind, choice.preference]), [["coordinate", "any"]]);
  });

  it("reserves per payment choice", () => {
    const value = settings({ onlineMinutes: "30", transferHours: "72", cashHours: "24", coordinateHours: "12" });
    assert.deepEqual(["online", "transfer", "cash", "coordinate"].map((kind) => reservationMinutes(value, kind)), [30, 4320, 1440, 720]);
    assert.equal(durationLabel(15), "15 minutos");
    assert.equal(durationLabel(60), "1 hora");
    assert.equal(durationLabel(2880), "48 horas");
    assert.equal(durationLabel(90), "90 minutos");
  });

  it("lists only the transfer data that was loaded", () => {
    assert.deepEqual(transferRows(settings({ bank: "", cbu: "", cuit: "" }).transfer), [
      ["Titular", "Titular de Prueba"],
      ["Alias", "prueba.alias.test"],
    ]);
  });

  it("product pages mention only the offline methods on offer", () => {
    assert.deepEqual(paymentMethodLines({ ...NO_COMMERCIAL_INFO, offline: null }), []);
    assert.deepEqual(paymentMethodLines({ ...NO_COMMERCIAL_INFO, offline: "Transferencia" }), ["Transferencia"]);
    const lines = commercialLines(1000, { ...NO_COMMERCIAL_INFO, offline: "Transferencia", transfer: { percent: 10, minSubtotal: null } });
    assert.match(lines[0], /con transferencia$/);
    assert.match(lines[1], /pagando con transferencia$/);
  });
});

describe("business data", () => {
  it("accepts empty data and validates CUIT and IVA condition", () => {
    assert.deepEqual(parseBusiness({}).value, DEFAULT_BUSINESS);
    assert.deepEqual(businessRows(DEFAULT_BUSINESS), []);
    assert.equal(isValidCuit("20-12345678-6"), true);
    assert.equal(isValidCuit("20123456786"), true);
    assert.equal(isValidCuit("20-12345678-5"), false);
    const bad = parseBusiness({ cuit: "123", ivaCondition: "otra" });
    assert.deepEqual(Object.keys(bad.errors).sort(), ["cuit", "ivaCondition"]);
    const ok = parseBusiness({ legalName: "Razón de Prueba", cuit: "20123456786", ivaCondition: "monotributo", address: "Calle Falsa 123" });
    assert.deepEqual(businessRows(ok.value), [
      ["Razón social", "Razón de Prueba"],
      ["CUIT", "20-12345678-6"],
      ["Condición frente al IVA", "Responsable Monotributo"],
      ["Domicilio comercial", "Calle Falsa 123"],
    ]);
  });
});

describe("carriers", () => {
  const form = { name1: "Correo de Prueba", template1: "https://seguimiento.example.com/?codigo={codigo}", name2: "Moto", template2: "" };

  it("takes the official template from the admin and never invents one", () => {
    const parsed = parseCarriers(form);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.value.length, 2);
    assert.equal(trackingUrlFor(parsed.value, " correo de prueba ", "AB 1/2"), "https://seguimiento.example.com/?codigo=AB%201%2F2");
    assert.equal(trackingUrlFor(parsed.value, "Moto", "1"), "");
    assert.equal(trackingUrlFor(parsed.value, "Otro", "1"), "");
    assert.equal(trackingUrlFor(parsed.value, "Correo de Prueba", ""), "");
  });

  it("rejects templates that are not https or lack {codigo}, and repeated names", () => {
    const bad = parseCarriers({ name1: "A", template1: "http://example.com/{codigo}", name2: "B", template2: "https://example.com/x", name3: "a", template3: "", name4: "", template4: "https://example.com/{codigo}" });
    assert.deepEqual(Object.keys(bad.errors).sort(), ["name3", "name4", "template1", "template2"]);
  });
});

describe("settings on PostgreSQL (PGlite)", () => {
  let db;
  let sql;
  before(async () => {
    db = new PGlite();
    for (const text of files("migrations")) await db.exec(text);
    sql = { query: async (text, params) => (await db.query(text, params)).rows };
  });
  after(() => db.close());

  it("keeps defaults until saved, and audits each change", async () => {
    const payments = createPaymentSettingsRepository(sql);
    const business = createBusinessRepository(sql);
    const carriers = createCarrierRepository(sql);
    const shipping = createShippingRepository(sql);
    assert.deepEqual(await payments.get(), DEFAULT_PAYMENT_SETTINGS);
    assert.deepEqual(await carriers.list(), []);
    assert.deepEqual(await shipping.getDelivery(), { shipping: true });
    assert.equal(pickupOffered(await shipping.getPickup()), false, "no pickup point was ever configured");

    await payments.save(actor, settings());
    await business.save(actor, { ...DEFAULT_BUSINESS, legalName: "Razón de Prueba" });
    await carriers.save(actor, [{ name: "Moto", urlTemplate: "" }]);
    await shipping.setDelivery(actor, { shipping: false });

    assert.equal((await payments.get()).transfer.holder, "Titular de Prueba");
    assert.equal((await business.get()).legalName, "Razón de Prueba");
    assert.deepEqual(await carriers.list(), [{ name: "Moto", urlTemplate: "" }]);
    assert.deepEqual(await shipping.getDelivery(), { shipping: false });
    const actions = (await db.query("SELECT action FROM audit_logs ORDER BY id")).rows.map((row) => row.action);
    assert.deepEqual(actions, ["settings.payments", "settings.business", "shipping.carriers", "shipping.delivery"]);
  });

  it("revokes admin access, keeping at least one owner", async () => {
    await db.exec(`INSERT INTO admin_users (auth_user_id, email, role, granted_by) VALUES
      ('a1', 'owner@example.com', 'owner', 'test'), ('a2', 'editor@example.com', 'editor', 'test')`);
    await assert.rejects(revokeAdmin(sql, "owner@example.com", "script:admin-grant"), /único owner/);
    await assert.rejects(revokeAdmin(sql, "nobody@example.com", "script:admin-grant"), /no tiene acceso/);
    await revokeAdmin(sql, "EDITOR@example.com", "script:admin-grant");
    assert.deepEqual((await db.query("SELECT email FROM admin_users")).rows, [{ email: "owner@example.com" }]);
    const [row] = (await db.query("SELECT action, entity_id FROM audit_logs ORDER BY id DESC LIMIT 1")).rows;
    assert.deepEqual(row, { action: "admin.revoke", entity_id: "a2" });
  });
});
