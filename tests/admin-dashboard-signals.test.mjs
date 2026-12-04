// Dashboard signals (odd/tasks/launch-readiness.md, T9, S7): every card counts
// exactly the records of the filtered list it links to, from recorded data only
// (PGlite with migrations + seeds). Definitions: docs/admin-dashboard.md.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { DELAYED_SHIPPING_DAYS, loadDashboard } from "../src/server/admin/dashboard.ts";
import { argentinaToday, createCustomRequestRepository } from "../src/server/custom-requests/repository.ts";
import { parseRequestSearch, requestSearchToQuery, searchRequestView } from "../src/server/custom-requests/search.ts";
import { createEmailLog } from "../src/server/email/log.ts";
import { searchInventory } from "../src/server/inventory/admin-inventory.ts";
import { inventorySearchToQuery, parseInventorySearch } from "../src/server/inventory/inventory-search.ts";
import { parseOrderSearch } from "../src/server/orders/order-search.ts";
import { createOrderRepository } from "../src/server/orders/repository.ts";

const files = (folder) => readdirSync(join("db", folder)).filter((n) => n.endsWith(".sql")).sort().map((n) => readFileSync(join("db", folder, n), "utf8"));
const NOW = new Date();
const day = (offset) => argentinaToday(new Date(NOW.getTime() + offset * 86_400_000));
const daysAgo = (n) => new Date(NOW.getTime() - n * 86_400_000).toISOString();
const ADDRESS = { recipient: "Ana", street: "Calle", streetNumber: "1", city: "Mendoza", province: "Mendoza", postalCode: "5500" };

describe("dashboard signals (PGlite)", () => {
  let db;
  let sql;
  let data;
  let seq = 0;
  const ids = {};

  async function order(status, { method = "shipping", age = 0, shippingMinor = 0, progress, refunded = 0, wasPaid = false } = {}) {
    seq++;
    const delivery = method === "shipping" ? { method, address: ADDRESS } : { method };
    const [row] = (
      await db.query(
        `INSERT INTO orders (access_token, contact_name, contact_email, delivery, status, subtotal_minor, shipping_minor, idempotency_key, expires_at, created_at, refunded_minor, preparing_at, ready_at)
         VALUES ($1, 'Ana', 'ana@example.com', $2, $3, 1000, $4, $5, now() + interval '1 day', $6, $7, $8, $9) RETURNING id, number`,
        [
          "t".repeat(32),
          JSON.stringify(delivery),
          status,
          shippingMinor,
          `signals-order-${seq}`,
          daysAgo(age),
          refunded,
          progress ? daysAgo(0) : null,
          progress === "ready" ? daysAgo(0) : null,
        ],
      )
    ).rows;
    if (wasPaid) await db.query("INSERT INTO order_events (order_id, from_status, to_status, actor, note) VALUES ($1, 'pending_payment', 'paid', 'admin@example.com', '')", [row.id]);
    return row;
  }

  async function request(status, { validUntil = null, quote = null, paid = 0, finished = false } = {}) {
    seq++;
    const [row] = (
      await db.query(
        `INSERT INTO custom_requests (access_token, contact_name, contact_email, product_type, quantity, idea, idempotency_key, status, quote_minor, quote_valid_until, paid_minor, finished_at)
         VALUES ($1, 'Eva', 'eva@example.com', 'Stickers', 10, 'Una idea con suficiente detalle para el encargo.', $2, $3, $4, $5, $6, $7) RETURNING id, number`,
        ["t".repeat(32), `signals-request-${seq}`, status, quote, validUntil, paid, finished ? daysAgo(0) : null],
      )
    ).rows;
    return row;
  }

  const email = (status, category = "transactional") =>
    db.query(
      `INSERT INTO email_messages (dedup_key, category, kind, recipient, status, expires_at)
       VALUES ($1, $2, 'order.paid', 'ana@example.com', $3, now() + interval '1 day')`,
      [`signals-email-${++seq}`, category, status],
    );

  const items = (groupId) => data.attention.find((group) => group.id === groupId).items;
  const item = (groupId, label) => items(groupId).find((entry) => entry.label === label);
  const params = (href) => Object.fromEntries(new URL(href, "http://x").searchParams);

  before(async () => {
    db = new PGlite();
    for (const text of [...files("migrations"), ...files("seed")]) await db.exec(text);
    sql = { query: async (text, values) => (await db.query(text, values)).rows };

    await order("pending_payment", { age: 0 });
    await order("paid", { age: 0 });
    await order("paid", { age: 1, progress: "preparing" });
    ids.late = await order("paid", { age: DELAYED_SHIPPING_DAYS });
    await order("paid", { age: 20, progress: "preparing" });
    await order("paid", { method: "pickup", age: 10 });
    await order("paid", { method: "pickup", age: 10, progress: "preparing" });
    await order("paid", { method: "pickup", age: 10, progress: "ready" });
    await order("shipped", { age: 30 });
    await order("needs_review", { age: 5 });
    await order("cancelled", { age: 5, wasPaid: true });
    await order("cancelled", { age: 5, wasPaid: true, refunded: 1000 });
    await order("cancelled", { age: 5 });
    ids.noCost = await order("pending_payment", { age: 4, shippingMinor: null });
    await order("cancelled", { age: 4, shippingMinor: null });

    await request("received");
    await request("received");
    await request("quoted", { quote: 5000, validUntil: day(0) });
    await request("quoted", { quote: 5000, validUntil: day(5) });
    ids.expired = await request("quoted", { quote: 5000, validUntil: day(-1) });
    await request("accepted", { quote: 5000 });
    await request("in_production", { quote: 5000, paid: 2000 });
    await request("in_production", { quote: 5000, paid: 5000 });
    await request("in_production", { quote: 5000, paid: 5000, finished: true });
    await request("delivered", { quote: 5000, paid: 1000 });
    await request("cancelled", { quote: 5000 });
    await request("declined", { quote: 5000 });

    // Stock: p08 keeps plenty on its default variant but has a sold-out variant (no inventory row).
    const stock = (sku, onHand) => db.query("UPDATE inventory i SET on_hand = $2, reserved = 0 FROM product_variants v WHERE v.id = i.variant_id AND v.sku = $1", [sku, onHand]);
    await db.exec("UPDATE inventory SET on_hand = 100, reserved = 0");
    await stock("SUB-P08", 50);
    await stock("SUB-P09", 2);
    await stock("SUB-P10", 0);
    await stock("SUB-P12", 0);
    await db.exec(`
      UPDATE products SET status = 'active' WHERE legacy_id IN ('p08', 'p09', 'p10');
      UPDATE products SET status = 'draft' WHERE legacy_id = 'p12';
      INSERT INTO product_variants (product_id, sku, options, price_minor, track_stock, is_default, active)
        SELECT id, 'SUB-P08-OUT', '{"talle":"XL"}', 100, true, false, true FROM products WHERE legacy_id = 'p08';
      INSERT INTO product_variants (product_id, sku, options, price_minor, track_stock, is_default, active)
        SELECT id, 'SUB-P08-OFF', '{"talle":"XS"}', 100, true, false, false FROM products WHERE legacy_id = 'p08';
    `);

    for (const [index, resolved] of [[1, false], [2, false], [3, true]]) {
      await db.query(
        `INSERT INTO payment_anomalies (order_id, provider, external_id, kind, amount_minor, currency, resolved_at, resolved_by, resolution_note)
         VALUES ($1, 'mercadopago', $2, 'double_charge', 1000, 'ARS', $3, $4, $5)`,
        [ids.late.id, `MPSIGNAL${index}`, resolved ? daysAgo(0) : null, resolved ? "admin@example.com" : null, resolved ? "Devuelto" : null],
      );
    }

    await email("failed");
    await email("failed", "marketing");
    await email("expired");
    await email("skipped");
    await email("pending");

    data = await loadDashboard(sql, NOW);
  });
  after(() => db.close());

  it("counts every order card exactly like the orders list it links to", async () => {
    const orders = createOrderRepository(sql);
    const expected = {
      "Nuevos": 3,
      "Pendientes de pago": 2,
      "Envíos por preparar o despachar": 4,
      "Retiros sin entregar": 3,
      "En preparación": 3,
      "Listos para retirar": 1,
      "Reembolsos pendientes": 1,
    };
    assert.deepEqual(Object.fromEntries(items("orders").map((entry) => [entry.label, entry.count])), expected);
    assert.equal(item("orders", "Nuevos").href, `/admin/pedidos?desde=${day(-1)}`);
    assert.equal(item("orders", "Envíos por preparar o despachar").href, "/admin/pedidos?entrega=sin-enviar");
    for (const entry of items("orders")) {
      assert.equal((await orders.searchOrders(parseOrderSearch(params(entry.href)))).total, entry.count, entry.label);
    }
  });

  it("counts request cards like the filtered list, with expired quotes apart and the pending balance", async () => {
    assert.deepEqual(
      items("requests").map((entry) => [entry.label, entry.count, entry.href]),
      [
        ["Sin presupuestar", 2, "/admin/encargos?estado=received"],
        ["Presupuestos esperando respuesta", 2, "/admin/encargos?vista=presupuesto-vigente"],
        ["Presupuestos vencidos sin respuesta", 1, "/admin/encargos?vista=presupuesto-vencido"],
        ["Aceptados sin empezar", 1, "/admin/encargos?estado=accepted"],
        ["En producción", 2, "/admin/encargos?estado=in_production"],
        ["Terminados sin entregar", 1, "/admin/encargos?estado=ready"],
        ["Con saldo pendiente", 3, "/admin/encargos?vista=saldo-pendiente"],
      ],
    );
    for (const entry of items("requests")) {
      const search = parseRequestSearch(params(entry.href));
      const result = search.view
        ? await searchRequestView(sql, { view: search.view, page: 1 }, NOW)
        : await createCustomRequestRepository(sql).search({ query: search.query, stage: search.stage, page: 1 });
      assert.equal(result.total, entry.count, entry.label);
      assert.equal(result.items.length, entry.count, entry.label);
    }
  });

  it("counts stock per variant of published products, so a sold-out variant is not hidden by the product total", async () => {
    assert.deepEqual(
      items("stock").map((entry) => [entry.label, entry.href]),
      [
        ["Variantes sin stock", "/admin/inventario?estado=sin&productos=publicados"],
        ["Variantes con stock bajo", "/admin/inventario?estado=bajo&productos=publicados"],
      ],
    );
    const skus = async (entry) => {
      const result = await searchInventory(sql, parseInventorySearch(params(entry.href)));
      assert.equal(result.total, entry.count, entry.label);
      return result.items.map((row) => row.sku);
    };
    const out = await skus(item("stock", "Variantes sin stock"));
    assert.ok(out.includes("SUB-P08-OUT") && out.includes("SUB-P10"), out.join());
    assert.ok(!out.includes("SUB-P08-OFF") && !out.includes("SUB-P12"), "inactive variants and unpublished products stay out");
    assert.ok((await skus(item("stock", "Variantes con stock bajo"))).includes("SUB-P09"));
  });

  it("shows payment, email and shipping problems with the records behind each count", async () => {
    assert.deepEqual(
      items("problems").map((entry) => [entry.label, entry.count, entry.href ?? null]),
      [
        ["Problemas de pago abiertos", 2, null],
        ["Pedidos en revisión", 1, "/admin/pedidos?estado=needs_review"],
        ["Envíos demorados", 2, `/admin/pedidos?entrega=sin-enviar&hasta=${day(-DELAYED_SHIPPING_DAYS)}`],
        ["Envíos sin costo confirmado", 1, null],
        ["Emails fallidos", 2, "/admin/emails?estado=failed"],
        ["Emails vencidos sin enviar", 1, "/admin/emails?estado=expired"],
      ],
    );
    const late = item("problems", "Envíos demorados");
    assert.equal((await createOrderRepository(sql).searchOrders(parseOrderSearch(params(late.href)))).total, late.count);
    for (const status of ["failed", "expired"]) {
      const entry = items("problems").find((candidate) => candidate.href === `/admin/emails?estado=${status}`);
      assert.equal((await createEmailLog(sql).list({ status, page: 1 })).total, entry.count);
    }
    const anomalies = item("problems", "Problemas de pago abiertos");
    assert.deepEqual(anomalies.records.map((record) => record.href), [`/admin/pedidos/${ids.late.id}`, `/admin/pedidos/${ids.late.id}`]);
    assert.deepEqual(
      item("problems", "Envíos sin costo confirmado").records.map((record) => [record.label, record.href]),
      [[`SUB-${ids.noCost.number}`, `/admin/pedidos/${ids.noCost.id}`]],
    );
  });
});

describe("request views and inventory publication filter in the URL", () => {
  it("reads ?vista= and drops unknown values, keeping the account", () => {
    const search = parseRequestSearch({ vista: "saldo-pendiente", cliente: "u-1", estado: "received", q: "x" });
    assert.equal(search.view, "saldo-pendiente");
    assert.equal(search.stage, undefined);
    assert.equal(requestSearchToQuery(search), "?cliente=u-1&vista=saldo-pendiente");
    assert.ok(!("view" in parseRequestSearch({ vista: "nada" })));
  });

  it("reads ?productos=publicados and drops unknown values", () => {
    const search = parseInventorySearch({ productos: "publicados", estado: "sin" });
    assert.equal(inventorySearchToQuery(search), "?estado=sin&productos=publicados");
    assert.ok(!("products" in parseInventorySearch({ productos: "otros" })));
  });
});
