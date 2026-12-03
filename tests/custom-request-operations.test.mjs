// Custom Lab operations (odd/tasks/launch-readiness.md S4): search and pages, quote
// versions, stale decisions, deposit and balance payments, production flow and what
// the customer may see. PostgreSQL (PGlite).
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { eventActorLabel, privateRequestUrl } from "../src/server/custom-requests/history.ts";
import { formatMinor } from "../src/server/custom-requests/money.ts";
import { argentinaToday, createCustomRequestRepository, requestStage } from "../src/server/custom-requests/repository.ts";
import { parseRequestSearch, requestSearchToQuery } from "../src/server/custom-requests/search.ts";
import { parsePaymentForm } from "../src/server/custom-requests/validation.ts";
import { exportRequestsCsv } from "../src/server/requests/export.ts";

const files = (folder) =>
  readdirSync(join("db", folder))
    .filter((name) => name.endsWith(".sql"))
    .sort()
    .map((name) => ({ name, sql: readFileSync(join("db", folder, name), "utf8") }));

const plusDays = (days) => {
  const date = new Date(`${argentinaToday()}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

const quote = (overrides = {}) => ({ quoteMinor: 100000, depositMinor: 40000, message: "Incluye diseño", validUntil: plusDays(7), etaDays: 10, ...overrides });
const payment = (overrides = {}) => ({ kind: "deposit", amountMinor: 40000, method: "transfer", reference: "op-1", note: "visto en el banco", idempotencyKey: "pay-0", ...overrides });
const code = (expected) => (error) => error.code === expected;

const setup = async (folders) => {
  const db = new PGlite();
  for (const file of folders) await db.exec(file.sql);
  const sql = { query: async (text, params) => (await db.query(text, params)).rows };
  return { db, sql, repo: createCustomRequestRepository(sql) };
};

let seq = 0;
const create = (repo, overrides = {}) => {
  seq++;
  return repo.create({
    idempotencyKey: `ops-key-${seq}`,
    customerId: null,
    contactName: "Ana Pérez",
    contactEmail: "ana@example.com",
    productType: "Stickers troquelados",
    quantity: 100,
    idea: "Una idea con suficiente detalle para el encargo.",
    reference: "",
    productSlug: null,
    file: null,
    ...overrides,
  });
};

const accepted = async (repo, overrides) => {
  const request = await create(repo);
  await repo.sendQuote("admin@example.com", request.id, quote(overrides));
  await repo.decide(request.id, "accept", "cliente", 1);
  return request.id;
};

describe("encargo helpers", () => {
  it("never shows staff identities to the customer; staff see them", () => {
    assert.equal(eventActorLabel("jefe@sublime.com", "customer"), "Sublime");
    assert.equal(eventActorLabel("admin", "customer"), "Sublime");
    assert.equal(eventActorLabel("cliente", "customer"), "Cliente");
    assert.equal(eventActorLabel("cliente:ana@example.com", "customer"), "Cliente");
    assert.equal(eventActorLabel("jefe@sublime.com", "admin"), "jefe@sublime.com");
    assert.equal(eventActorLabel("cliente:ana@example.com", "admin"), "cliente:ana@example.com");
  });

  it("builds the private link with the request token", () => {
    assert.equal(
      privateRequestUrl("https://tienda.example", { id: "abc", accessToken: "tok_en-1" }),
      "https://tienda.example/encargo/abc?t=tok_en-1",
    );
  });

  it("shows cents only when there are some", () => {
    assert.equal(formatMinor(4500000), "$\u00a045.000");
    assert.equal(formatMinor(4500050), "$\u00a045.000,50");
    assert.equal(formatMinor(5), "$\u00a00,05");
  });

  it("reads the list filters from the URL and writes them back", () => {
    const search = parseRequestSearch({ q: "  ENC-5001 ", estado: "ready", cliente: "u-ana", pagina: "3" });
    assert.deepEqual(search, { query: "ENC-5001", stage: "ready", clientId: "u-ana", page: 3 });
    assert.equal(requestSearchToQuery(search), "?cliente=u-ana&q=ENC-5001&estado=ready&pagina=3");
    assert.equal(requestSearchToQuery(search, { stage: undefined, page: 1, query: "" }), "?cliente=u-ana");
    assert.deepEqual(parseRequestSearch({ estado: "nope", pagina: "-1" }), { query: "", stage: undefined, clientId: undefined, page: 1 });
    assert.equal(parseRequestSearch({ cliente: "" }).clientId, "", "an empty ?cliente= still narrows to nobody");
    assert.equal(requestSearchToQuery(parseRequestSearch({})), "");
  });

  it("validates a recorded payment", () => {
    const ok = parsePaymentForm({ kind: "deposit", amount: "15.000,50", paymentMethod: "transfer", reference: " op-9 ", note: "ok", idempotencyKey: "pay-0" });
    assert.deepEqual(ok.value, { kind: "deposit", amountMinor: 1500050, method: "transfer", reference: "op-9", note: "ok", idempotencyKey: "pay-0" });
    const bad = parsePaymentForm({ kind: "gift", amount: "0", paymentMethod: "crypto", reference: "x".repeat(81), note: "x".repeat(501) });
    assert.deepEqual(Object.keys(bad.errors).sort(), ["amount", "form", "kind", "note", "paymentMethod", "reference"]);
  });
});

describe("migration 0033 on existing encargos", () => {
  let db;

  before(async () => {
    const all = files("migrations");
    ({ db } = await setup(all.filter((file) => file.name < "0033")));
    const insert = async (key, status, quoteMinor) =>
      (
        await db.query(
          `INSERT INTO custom_requests (access_token, contact_name, contact_email, product_type, quantity, idea, idempotency_key, status, quote_minor)
           VALUES ($1, 'Ana', 'ana@example.com', 'Stickers', 5, 'Una idea con suficiente detalle para el encargo.', $2, $3, $4) RETURNING id`,
          ["t".repeat(32), key, status, quoteMinor],
        )
      ).rows[0].id;
    await insert("legacy-received", "received", null);
    await insert("legacy-quoted-1", "quoted", 5000);
    await insert("legacy-accepted", "accepted", 7000);
    for (const file of all.filter((file) => file.name >= "0033")) await db.exec(file.sql);
  });
  after(() => db.close());

  it("keeps the current quote as version 1 and marks the accepted one", async () => {
    const { rows } = await db.query("SELECT idempotency_key AS key, quote_version, accepted_quote_version, paid_minor FROM custom_requests ORDER BY number");
    assert.deepEqual(
      rows.map((row) => [row.key, row.quote_version, row.accepted_quote_version, Number(row.paid_minor)]),
      [
        ["legacy-received", 0, null, 0],
        ["legacy-quoted-1", 1, null, 0],
        ["legacy-accepted", 1, 1, 0],
      ],
    );
    const { rows: quotes } = await db.query("SELECT version, quote_minor FROM custom_request_quotes ORDER BY quote_minor");
    assert.deepEqual(quotes.map((row) => [row.version, Number(row.quote_minor)]), [[1, 5000], [1, 7000]]);
  });
});

describe("quotes and customer decisions", () => {
  let db;
  let repo;
  before(async () => ({ db, repo } = await setup([...files("migrations"), ...files("seed")])));
  after(() => db.close());

  it("keeps every version; a repeated send is not a new one", async () => {
    const { id } = await create(repo);
    await repo.sendQuote("admin@example.com", id, quote(), 0);
    await repo.sendQuote("admin@example.com", id, quote(), 0);
    await repo.sendQuote("admin@example.com", id, quote({ quoteMinor: 120000 }), 1);
    const detail = await repo.get(id);
    assert.deepEqual([detail.quoteVersion, detail.quoteMinor], [2, 120000]);
    assert.deepEqual(detail.quotes.map((row) => [row.version, row.quoteMinor, row.depositMinor, row.createdBy]), [
      [1, 100000, 40000, "admin@example.com"],
      [2, 120000, 40000, "admin@example.com"],
    ]);
    assert.deepEqual(detail.events.map((event) => event.toStatus), ["received", "quoted", "quoted"]);
  });

  it("an admin form loaded before another change cannot overwrite it", async () => {
    const { id } = await create(repo);
    await repo.sendQuote("a", id, quote(), 0);
    await assert.rejects(repo.sendQuote("b", id, quote({ quoteMinor: 50000, depositMinor: null }), 0), code("stale_quote"));
    assert.equal((await repo.get(id)).quoteMinor, 100000);
  });

  it("rejects accepting or declining a quote that changed after the page loaded", async () => {
    const { id } = await create(repo);
    await repo.sendQuote("a", id, quote());
    await repo.sendQuote("a", id, quote({ quoteMinor: 150000 }));
    await assert.rejects(repo.decide(id, "accept", "cliente", 1), code("stale_quote"));
    await assert.rejects(repo.decide(id, "decline", "cliente", 1), code("stale_quote"));
    assert.equal((await repo.get(id)).status, "quoted");
    await repo.decide(id, "accept", "cliente", 2);
    const detail = await repo.get(id);
    assert.deepEqual([detail.status, detail.acceptedQuoteVersion], ["accepted", 2]);
    await assert.rejects(repo.sendQuote("a", id, quote()), code("invalid_transition"), "an accepted quote is frozen");
  });
});

describe("deposit and balance payments", () => {
  let db;
  let repo;
  before(async () => ({ db, repo } = await setup([...files("migrations"), ...files("seed")])));
  after(() => db.close());

  it("only once there is an accepted quote", async () => {
    const { id } = await create(repo);
    await assert.rejects(repo.recordPayment("a", id, payment()), code("invalid_transition"));
    await repo.sendQuote("a", id, quote());
    await assert.rejects(repo.recordPayment("a", id, payment()), code("invalid_transition"));
    assert.equal((await repo.get(id)).paidMinor, 0);
  });

  it("records amount, method, reference and note; a double submit counts once", async () => {
    const id = await accepted(repo);
    assert.equal((await repo.recordPayment("admin@example.com", id, payment())).duplicate, false);
    assert.equal((await repo.recordPayment("admin@example.com", id, payment())).duplicate, true);
    const detail = await repo.get(id);
    assert.equal(detail.paidMinor, 40000);
    assert.deepEqual(
      detail.payments.map((row) => [row.kind, row.amountMinor, row.method, row.reference, row.note, row.recordedBy, row.quoteVersion]),
      [["deposit", 40000, "transfer", "op-1", "visto en el banco", "admin@example.com", 1]],
    );
    assert.equal(detail.events.at(-1).note, "Seña registrada: $\u00a0400 (Transferencia bancaria).");
    assert.equal(detail.status, "accepted");
  });

  it("two concurrent submits of the same form record one payment", async () => {
    const id = await accepted(repo);
    const results = await Promise.all([repo.recordPayment("a", id, payment()), repo.recordPayment("a", id, payment())]);
    assert.deepEqual(results.map((result) => result.duplicate).sort(), [false, true]);
    assert.equal((await repo.get(id)).paidMinor, 40000);
  });

  it("a reused form key with another payment is refused, not ignored", async () => {
    const id = await accepted(repo);
    await repo.recordPayment("a", id, payment());
    await assert.rejects(repo.recordPayment("a", id, payment({ amountMinor: 1000 })), code("payment_conflict"));
    assert.equal((await repo.get(id)).paidMinor, 40000);
  });

  it("never exceeds the quoted total, also when both arrive together", async () => {
    const id = await accepted(repo);
    await assert.rejects(repo.recordPayment("a", id, payment({ amountMinor: 100001 })), code("over_total"));
    const results = await Promise.allSettled([
      repo.recordPayment("a", id, payment({ kind: "balance", amountMinor: 70000, idempotencyKey: "pay-a" })),
      repo.recordPayment("a", id, payment({ kind: "balance", amountMinor: 70000, idempotencyKey: "pay-b" })),
    ]);
    assert.deepEqual(results.map((result) => result.status).sort(), ["fulfilled", "rejected"]);
    await repo.recordPayment("a", id, payment({ kind: "balance", amountMinor: 30000, idempotencyKey: "pay-c" }));
    const detail = await repo.get(id);
    assert.deepEqual([detail.paidMinor, detail.payments.length], [100000, 2]);
    await assert.rejects(db.query("UPDATE custom_requests SET paid_minor = quote_minor + 1 WHERE id = $1", [id]));
  });

  it("queues a notice per payment, without the private token", async () => {
    const id = await accepted(repo);
    await repo.recordPayment("a", id, payment());
    const { rows } = await db.query("SELECT kind, payload FROM notification_outbox WHERE payload->>'requestId' = $1 ORDER BY id", [id]);
    assert.deepEqual(rows.map((row) => row.kind), ["request.created", "request.quoted", "request.accepted", "request.payment_recorded"]);
    assert.deepEqual([rows[3].payload.amountMinor, rows[3].payload.pendingMinor, rows[3].payload.paymentKind], [40000, 60000, "deposit"]);
    assert.ok(!JSON.stringify(rows).includes((await repo.get(id)).accessToken));
  });
});

describe("production flow", () => {
  let db;
  let repo;
  let sql;
  before(async () => ({ db, repo, sql } = await setup([...files("migrations"), ...files("seed")])));
  after(() => db.close());

  it("needs the deposit first when the accepted quote asks for one", async () => {
    const id = await accepted(repo);
    await assert.rejects(repo.startProduction("a", id, ""), code("deposit_pending"));
    await repo.recordPayment("a", id, payment({ amountMinor: 39999 }));
    await assert.rejects(repo.startProduction("a", id, ""), code("deposit_pending"));
    await repo.recordPayment("a", id, payment({ amountMinor: 1, idempotencyKey: "pay-1" }));
    await repo.startProduction("a", id, "");
    assert.equal((await repo.get(id)).status, "in_production");
  });

  it("production → finished → delivered, each step once and in order", async () => {
    const id = await accepted(repo, { depositMinor: null });
    await assert.rejects(repo.markFinished("a", id, ""), code("invalid_transition"));
    await repo.startProduction("a", id, "");
    await assert.rejects(repo.markDelivered("a", id, ""), code("invalid_transition"), "not finished yet");
    await repo.markFinished("a", id, "");
    await assert.rejects(repo.markFinished("a", id, ""), code("invalid_transition"));
    assert.equal(requestStage(await repo.get(id)), "ready");
    await repo.markDelivered("a", id, "Retiró en el taller.");
    const detail = await repo.get(id);
    assert.equal(requestStage(detail), "delivered");
    assert.deepEqual(detail.events.slice(-3).map((event) => [event.fromStatus, event.toStatus]), [
      ["accepted", "in_production"],
      ["in_production", "ready"],
      ["ready", "delivered"],
    ]);
    assert.equal(detail.events.at(-1).note, "Retiró en el taller. Saldo pendiente: $\u00a01.000.");
    // The balance can still be collected after delivery.
    await repo.recordPayment("a", id, payment({ kind: "balance", amountMinor: 100000 }));
    assert.equal((await repo.get(id)).paidMinor, 100000);
    const { rows } = await db.query("SELECT kind FROM notification_outbox WHERE payload->>'requestId' = $1 ORDER BY id", [id]);
    assert.deepEqual(rows.map((row) => row.kind), [
      "request.created", "request.quoted", "request.accepted", "request.production_started", "request.finished", "request.delivered", "request.payment_recorded",
    ]);
  });

  it("a finished encargo can be cancelled; a cancelled one takes no payments", async () => {
    const id = await accepted(repo, { depositMinor: null });
    await repo.startProduction("a", id, "");
    await repo.markFinished("a", id, "");
    await repo.cancel("a", id, "No lo retiran");
    const detail = await repo.get(id);
    assert.deepEqual([detail.status, detail.events.at(-1).fromStatus], ["cancelled", "ready"]);
    await assert.rejects(repo.recordPayment("a", id, payment()), code("invalid_transition"));
  });

  it("the export names finished encargos", async () => {
    const id = await accepted(repo, { depositMinor: null });
    await repo.startProduction("a", id, "");
    await repo.markFinished("a", id, "");
    const csv = await exportRequestsCsv(sql, [id], { in_production: "En producción" });
    assert.match(csv, /;Terminado;/);
  });
});

describe("admin list search", () => {
  let db;
  let repo;
  let anaId;
  const made = {};
  before(async () => {
    ({ db, repo } = await setup(files("migrations")));
    await db.query("INSERT INTO auth_users (id, name, email) VALUES ('u-ana', 'Titular Ana', 'cuenta@example.com')");
    anaId = (await db.query("INSERT INTO customers (auth_user_id, email, full_name) VALUES ('u-ana', 'cuenta@example.com', 'Titular Ana') RETURNING id")).rows[0].id;
    made.own = await create(repo, { customerId: anaId, contactName: "Carlos Contacto", contactEmail: "carlos@example.com" });
    made.guest = await create(repo, { contactName: "Beto 100%", contactEmail: "beto@example.com", productType: "Vinilos" });
    made.finished = await create(repo, { contactName: "Dora", contactEmail: "dora@example.com" });
    await repo.sendQuote("a", made.finished.id, quote({ depositMinor: null }));
    await repo.decide(made.finished.id, "accept", "cliente", 1);
    await repo.startProduction("a", made.finished.id, "");
    await repo.markFinished("a", made.finished.id, "");
  });
  after(() => db.close());

  const ids = (result) => result.items.map((item) => item.id);
  const search = (overrides) => repo.search({ query: "", page: 1, ...overrides });

  it("finds by number, contact, product or account holder; wildcards are literal", async () => {
    assert.deepEqual(ids(await search({ query: `ENC-${made.guest.number}` })), [made.guest.id]);
    assert.deepEqual(ids(await search({ query: String(made.own.number) })), [made.own.id]);
    assert.deepEqual(ids(await search({ query: "carlos@" })), [made.own.id]);
    assert.deepEqual(ids(await search({ query: "vinil" })), [made.guest.id]);
    assert.deepEqual(ids(await search({ query: "titular ana" })), [made.own.id]);
    assert.deepEqual(ids(await search({ query: "100%" })), [made.guest.id]);
    assert.deepEqual(ids(await search({ query: "%" })), [made.guest.id]);
  });

  it("tells the account holder apart from the contact", async () => {
    const [item] = (await search({ query: "carlos" })).items;
    assert.deepEqual([item.contactName, item.account], ["Carlos Contacto", { authUserId: "u-ana", name: "Titular Ana", email: "cuenta@example.com" }]);
    assert.equal((await search({ query: "beto" })).items[0].account, null);
  });

  it("filters by stage with counts, and narrows to one account or to nobody", async () => {
    const all = await search({});
    assert.deepEqual([all.total, all.counts.received, all.counts.ready, all.counts.in_production], [3, 2, 1, 0]);
    assert.deepEqual(ids(await search({ stage: "ready" })), [made.finished.id]);
    assert.deepEqual(ids(await search({ stage: "in_production" })), []);
    const own = await search({ customerId: anaId });
    assert.deepEqual([ids(own), own.counts.received, own.counts.ready], [[made.own.id], 1, 0]);
    assert.deepEqual(ids(await search({ customerId: null })), []);
  });

  it("pages instead of cutting the list", async () => {
    const first = await search({ pageSize: 2 });
    const second = await search({ pageSize: 2, page: 2 });
    assert.deepEqual([first.total, first.pages, first.items.length, second.items.length], [3, 2, 2, 1]);
    assert.equal(new Set([...ids(first), ...ids(second)]).size, 3);
    assert.equal((await search({ pageSize: 2, page: 99 })).page, 2);
  });
});
