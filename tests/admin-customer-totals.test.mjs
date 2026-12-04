// Customer follow-ups (odd/tasks/launch-readiness.md, T9): "Total pagado"
// subtracts the refunds recorded on the orders it sums, and a finished encargo
// reads as finished in the customer profile (PGlite).
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { requestStatusTone } from "../src/components/admin/customers/profile-helpers.ts";
import { createCustomerAdminRepository } from "../src/server/customers/admin.ts";
import { guestMatches } from "../src/server/customers/profile.ts";

describe("customer totals and encargo stage (PGlite)", () => {
  let db;
  let sql;
  let seq = 0;
  let ana;

  async function order(status, subtotal, refunded = 0) {
    seq++;
    const [row] = (
      await db.query(
        `INSERT INTO orders (access_token, customer_id, contact_name, contact_email, delivery, status, subtotal_minor, refunded_minor, idempotency_key, expires_at)
         VALUES ($1, $2, 'Ana', 'ana@example.com', '{"method":"pickup"}', $3, $4, $5, $6, now()) RETURNING id`,
        ["t".repeat(32), ana, status, subtotal, refunded, `totals-order-${seq}`],
      )
    ).rows;
    return row.id;
  }
  const surplus = (orderId, externalId, kind, amount) =>
    db.query("INSERT INTO payment_anomalies (order_id, provider, external_id, kind, amount_minor, currency) VALUES ($1, 'mercadopago', $2, $3, $4, 'ARS')", [
      orderId,
      externalId,
      kind,
      amount,
    ]);
  const spent = async () => (await createCustomerAdminRepository(sql).get("u-ana")).spentMinor;

  before(async () => {
    db = new PGlite();
    for (const name of readdirSync(join("db", "migrations")).filter((n) => n.endsWith(".sql")).sort()) await db.exec(readFileSync(join("db", "migrations", name), "utf8"));
    sql = { query: async (text, params) => (await db.query(text, params)).rows };
    await db.query("INSERT INTO auth_users (id, name, email) VALUES ('u-ana', 'Ana', 'ana@example.com')");
    ana = (await db.query("INSERT INTO customers (auth_user_id, email, full_name) VALUES ('u-ana', 'ana@example.com', 'Ana') RETURNING id")).rows[0].id;
  });
  after(() => db.close());

  it("subtracts refunds of the summed orders, never refunds of cancelled ones or of a surplus charge", async () => {
    await order("paid", 10000);
    await order("shipped", 8000, 3000);
    await order("fulfilled", 5000, 5000);
    // Cancelled orders are not summed, so their refunds subtract nothing.
    await order("cancelled", 7000, 7000);
    assert.equal(await spent(), 15000);
    // Charged twice and the second charge returned: the sale itself stays whole.
    const twice = await order("paid", 4000, 4000);
    await surplus(twice, "MPTWICE1", "double_charge", 4000);
    await surplus(twice, "MPTWICE1", "amount_mismatch", 4000);
    assert.equal(await spent(), 19000);
    // Beyond the surplus, the sale was returned too.
    const both = await order("paid", 2000, 2500);
    await surplus(both, "MPBOTH1", "double_charge", 1000);
    assert.equal(await spent(), 19500);
  });

  it("reads a finished encargo as finished, not as in production", async () => {
    await db.query(
      `INSERT INTO custom_requests (access_token, contact_name, contact_email, product_type, quantity, idea, idempotency_key, status, quote_minor, finished_at)
       VALUES ($1, 'Ana', 'ana@example.com', 'Stickers', 5, 'Una idea con suficiente detalle.', 'totals-request-1', 'in_production', 100, now())`,
      ["t".repeat(32)],
    );
    const { requests } = await guestMatches(sql, "ana@example.com");
    assert.equal(requests[0].status, "ready");
    assert.notEqual(requestStatusTone("ready"), "neutral");
  });
});
