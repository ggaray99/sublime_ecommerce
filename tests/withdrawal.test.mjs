// "Botón de arrepentimiento" (odd/tasks/launch-readiness.md, T8, S6): records a
// request for staff to review; it never cancels, refunds or touches the order.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { navGroups } from "../src/components/admin/shell/nav-items.ts";
import { loadDashboard } from "../src/server/admin/dashboard.ts";
import { createOrderRepository } from "../src/server/orders/repository.ts";
import { createWithdrawalRepository, parseWithdrawal, withdrawalCode, withdrawalLimitRules, WithdrawalError } from "../src/server/orders/withdrawals.ts";

const files = (folder) =>
  readdirSync(join("db", folder))
    .filter((name) => name.endsWith(".sql"))
    .sort()
    .map((name) => readFileSync(join("db", folder, name), "utf8"));

const actor = { authUserId: "auth-admin", email: "admin@example.com" };
const form = { idempotencyKey: "arr-key-0001", name: "Ana Pérez", email: "ANA@example.com", phone: "", orderReference: "", message: "Quiero arrepentirme de la compra." };

describe("withdrawal form", () => {
  it("requires a name and an email; the rest is optional", () => {
    const ok = parseWithdrawal(form);
    assert.equal(ok.value.email, "ana@example.com");
    const bad = parseWithdrawal({ idempotencyKey: "x", name: "", email: "no", phone: "abc", message: "x".repeat(1001), orderReference: "y".repeat(41) });
    assert.deepEqual(Object.keys(bad.errors).sort(), ["email", "form", "message", "name", "orderReference", "phone"]);
    assert.equal(parseWithdrawal({ ...form, website: "http://spam.example" }).ok, false);
  });

  it("limits repeated requests", () => {
    assert.deepEqual(withdrawalLimitRules("203.0.113.1", "ana@example.com").map((rule) => rule.max), [3, 8]);
  });
});

describe("withdrawal requests (PGlite)", () => {
  let db;
  let sql;
  let withdrawals;
  let order;

  before(async () => {
    db = new PGlite();
    for (const text of [...files("migrations"), ...files("seed")]) await db.exec(text);
    sql = { query: async (text, params) => (await db.query(text, params)).rows };
    withdrawals = createWithdrawalRepository(sql);
    order = await createOrderRepository(sql).placeOrder({
      idempotencyKey: "arr-order-0001",
      customerId: null,
      contactName: "Ana",
      contactEmail: "ana@example.com",
      contactPhone: "",
      delivery: { method: "pickup" },
      notes: "",
      shipping: { method: "pickup", costMinor: 0, label: "Retiro", ruleId: null, free: false, etaMinDays: null, etaMaxDays: null },
      lines: [{ sku: "SUB-P08", productId: "p08", name: "Producto", quantity: 1, unitPriceMinor: 100000 }],
    });
  });
  after(() => db.close());

  it("records the request with a code and links the order only when number and email match", async () => {
    const created = await withdrawals.create(parseWithdrawal({ ...form, orderReference: `SUB-${order.number}` }).value);
    assert.match(created.code, /^ARR-\d+$/);
    const repeat = await withdrawals.create(parseWithdrawal({ ...form, orderReference: `SUB-${order.number}` }).value);
    assert.equal(repeat.code, created.code);
    await withdrawals.create(parseWithdrawal({ ...form, idempotencyKey: "arr-key-0002", email: "otra@example.com", orderReference: String(order.number) }).value);
    const list = await withdrawals.list({});
    assert.equal(list.length, 2);
    assert.deepEqual(list.map((entry) => entry.orderId), [null, order.id]);
    assert.equal(withdrawalCode(list[1].number), created.code);
    assert.equal(await withdrawals.countPending(), 2);
  });

  it("never changes the order", async () => {
    const after_ = await createOrderRepository(sql).getOrder(order.id);
    assert.deepEqual([after_.status, after_.refunds.length, after_.events.length], ["pending_payment", 0, 1]);
  });

  it("is closed by staff with a note, once, and audited", async () => {
    const [entry] = await withdrawals.list({ status: "pending" });
    await assert.rejects(withdrawals.markHandled(actor, entry.id, "  "), WithdrawalError);
    await withdrawals.markHandled(actor, entry.id, "Se habló con la persona.");
    await assert.rejects(withdrawals.markHandled(actor, entry.id, "Otra vez."), WithdrawalError);
    const [handled] = await withdrawals.list({ status: "handled" });
    assert.deepEqual([handled.handledBy, handled.resolutionNote], ["admin@example.com", "Se habló con la persona."]);
    assert.equal(await withdrawals.countPending(), 1);
    const [row] = (await db.query("SELECT action FROM audit_logs ORDER BY id DESC LIMIT 1")).rows;
    assert.equal(row.action, "withdrawal.handled");
  });

  it("shows the pending ones on the admin home and links the list from the menu", async () => {
    const { attention } = await loadDashboard(sql);
    const card = attention.find((group) => group.id === "orders").items.find((item) => item.label === "Arrepentimientos pendientes");
    assert.deepEqual([card?.count, card?.href], [await withdrawals.countPending(), "/admin/arrepentimientos?estado=pendientes"]);
    assert.ok(navGroups("editor").flatMap((group) => group.links).some((link) => link.href === "/admin/arrepentimientos"));
  });
});
