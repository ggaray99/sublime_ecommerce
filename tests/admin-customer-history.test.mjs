// Customer request history and "view all" (odd/tasks/launch-readiness.md S2) on PostgreSQL (PGlite).
// Account records are the ones with its customer_id; guest records with the same email stay apart.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { accountOrdersHref, accountRequestsHref, requestKindLabel } from "../src/components/admin/customers/profile-helpers.ts";
import { createCustomRequestRepository } from "../src/server/custom-requests/repository.ts";
import { accountOrders, accountRequests } from "../src/server/customers/account-records.ts";
import { createCustomerAdminRepository } from "../src/server/customers/admin.ts";
import { createOrderRepository } from "../src/server/orders/repository.ts";

const migrations = () =>
  readdirSync(join("db", "migrations"))
    .filter((name) => name.endsWith(".sql"))
    .sort()
    .map((name) => readFileSync(join("db", "migrations", name), "utf8"));

describe("customer history helpers", () => {
  it("tells Custom Lab encargos from the classic form", () => {
    assert.equal(requestKindLabel("sticker"), "Custom Lab · Stickers");
    assert.equal(requestKindLabel("tshirt"), "Custom Lab · Remeras");
    assert.equal(requestKindLabel("free"), "Encargo por formulario");
  });

  it("links to the account's records, not to an email search", () => {
    assert.equal(accountOrdersHref("u-ana"), "/admin/clientes/u-ana/pedidos");
    assert.equal(accountRequestsHref("u-ana"), "/admin/encargos?cliente=u-ana");
    assert.equal(accountRequestsHref("u-ana", "quoted"), "/admin/encargos?cliente=u-ana&estado=quoted");
    assert.equal(accountRequestsHref("a&b"), "/admin/encargos?cliente=a%26b");
  });
});

describe("account records (PGlite)", () => {
  let db;
  let deps;
  let anaId;
  let seq = 0;
  const ids = {};

  async function order(customerId, email) {
    seq++;
    const { rows } = await db.query(
      `INSERT INTO orders (access_token, customer_id, contact_name, contact_email, delivery, status, subtotal_minor, idempotency_key, expires_at, created_at)
       VALUES ($1, $2, 'Ana', $3, '{"method":"pickup"}', 'paid', 1000, $4, now(), $5) RETURNING id`,
      ["t".repeat(32), customerId, email, `order-key-${seq}`, `2026-11-${String(seq).padStart(2, "0")}T10:00:00Z`],
    );
    return rows[0].id;
  }

  async function request(customerId, email, status) {
    seq++;
    const { rows } = await db.query(
      `INSERT INTO custom_requests (access_token, customer_id, contact_name, contact_email, product_type, quantity, idea, idempotency_key, status, quote_minor, created_at)
       VALUES ($1, $2, 'Quien pidió', $3, 'Stickers', 50, 'Una idea con suficiente detalle para el encargo.', $4, $5, $6, $7) RETURNING id`,
      ["t".repeat(32), customerId, email, `request-key-${seq}`, status, status === "received" ? null : 5000, `2026-11-${String(seq).padStart(2, "0")}T10:00:00Z`],
    );
    return rows[0].id;
  }

  before(async () => {
    db = new PGlite();
    for (const text of migrations()) await db.exec(text);
    const sql = { query: async (text, params) => (await db.query(text, params)).rows };
    deps = { customers: createCustomerAdminRepository(sql), orders: createOrderRepository(sql), requests: createCustomRequestRepository(sql) };
    await db.query("INSERT INTO auth_users (id, name, email) VALUES ('u-ana', 'Ana', 'ana@example.com'), ('u-beto', 'Beto', 'beto@example.com')");
    anaId = (await db.query("INSERT INTO customers (auth_user_id, email, full_name) VALUES ('u-ana', 'ana@example.com', 'Ana') RETURNING id")).rows[0].id;
    ids.own = await order(anaId, "otra@example.com");
    ids.guestOrder = await order(null, "ana@example.com");
    ids.received = await request(anaId, "otra@example.com", "received");
    ids.quoted = await request(anaId, "ana@example.com", "quoted");
    ids.guestRequest = await request(null, "ana@example.com", "quoted");
  });
  after(() => db.close());

  it("lists every order of the account by customer_id, whatever email was typed, and no guest order", async () => {
    const result = await accountOrders(deps, "u-ana");
    assert.equal(result.account.authUserId, "u-ana");
    assert.deepEqual(result.orders.map((row) => row.id), [ids.own]);
    assert.equal(result.account.orderCount, 1);
  });

  it("lists the account's encargos by customer_id, by status, with counts that skip guests", async () => {
    const all = await accountRequests(deps, "u-ana");
    assert.deepEqual(all.requests.map((row) => row.id), [ids.quoted, ids.received]);
    assert.deepEqual([all.counts.received, all.counts.quoted, all.counts.cancelled], [1, 1, 0]);
    assert.equal(all.requests[0].quoteMinor, 5000);

    const quoted = await accountRequests(deps, anaId, "quoted");
    assert.equal(quoted.account.authUserId, "u-ana");
    assert.deepEqual(quoted.requests.map((row) => row.id), [ids.quoted]);
    assert.deepEqual(quoted.counts, all.counts);
  });

  it("returns nothing, never everything, for an account without Mi cuenta or an unknown id", async () => {
    for (const id of ["u-beto", "u-nadie", ""]) {
      assert.deepEqual((await accountOrders(deps, id)).orders, [], id);
      const result = await accountRequests(deps, id);
      assert.deepEqual(result.requests, [], id);
      assert.equal(Object.values(result.counts).reduce((sum, n) => sum + n, 0), 0, id);
    }
    assert.equal((await accountRequests(deps, "u-beto")).account.authUserId, "u-beto");
    assert.equal((await accountRequests(deps, "u-nadie")).account, null);
  });
});
