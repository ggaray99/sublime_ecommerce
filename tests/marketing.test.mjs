// Marketing base (odd/tasks/launch-readiness.md, T7, S5, 6.5): explicit consent,
// unsubscribe without login and an announcement only to consented recipients,
// through the same send log. PGlite and a fake transport.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { parseEmailConfig } from "../src/server/email/config.ts";
import { createEmailService } from "../src/server/email/service.ts";
import { parseAnnouncement } from "../src/server/marketing/announcement.ts";
import { createMarketingRepository } from "../src/server/marketing/repository.ts";

const files = () =>
  readdirSync(join("db", "migrations"))
    .filter((name) => name.endsWith(".sql"))
    .sort()
    .map((name) => readFileSync(join("db", "migrations", name), "utf8"));

const BASE = "https://tienda.example.com";
const CONFIG = parseEmailConfig({
  EMAIL_PROVIDER: "resend",
  RESEND_API_KEY: "test-key-not-real",
  EMAIL_FROM: "Sublime <pedidos@example.com>",
  EMAIL_MARKETING_FROM: "Sublime Novedades <novedades@example.com>",
  EMAIL_ALLOWLIST: "@example.com",
  BETTER_AUTH_URL: BASE,
});

describe("marketing consent and announcements (PGlite)", () => {
  let db;
  let sql;
  let marketing;
  let service;
  let sent;

  before(async () => {
    db = new PGlite();
    for (const text of files()) await db.exec(text);
    sql = { query: async (text, params) => (await db.query(text, params)).rows };
    marketing = createMarketingRepository(sql);
    service = createEmailService({ sql, config: CONFIG, transport: { name: "fake", send: async (message) => (sent.push(message), { id: "x" }) }, logger: () => {} });
  });
  after(() => db.close());
  beforeEach(async () => {
    sent = [];
    await db.exec("DELETE FROM email_messages");
    await db.exec("DELETE FROM marketing_announcements");
    await db.exec("DELETE FROM auth_users");
  });

  const account = async (id, verified = true) => {
    await db.query("INSERT INTO auth_users (id, name, email, email_verified) VALUES ($1, $1, $2, $3)", [id, `${id}@example.com`, verified]);
    return id;
  };
  const announcement = (extra = {}) => ({ id: randomUUID(), subject: "Nuevos diseños", body: "Llegaron novedades.\n\nMirálas.", linkUrl: `${BASE}/disenos`, ...extra });

  it("is off until someone opts in, and keeps when and from where", async () => {
    await account("ana");
    assert.deepEqual(await marketing.getConsent("ana"), { granted: false, grantedAt: null, revokedAt: null, source: null });
    await marketing.setConsent("ana", false, "account");
    assert.equal((await db.query("SELECT count(*)::int AS n FROM marketing_consent_events")).rows[0].n, 0, "declining what was never given records nothing");
    await marketing.setConsent("ana", true, "signup");
    await marketing.setConsent("ana", true, "account");
    const consent = await marketing.getConsent("ana");
    assert.equal(consent.granted, true);
    assert.equal(consent.source, "signup");
    assert.ok(consent.grantedAt instanceof Date);
    await marketing.setConsent("ana", false, "account");
    const events = (await db.query("SELECT granted, source FROM marketing_consent_events ORDER BY id")).rows;
    assert.deepEqual(events, [{ granted: true, source: "signup" }, { granted: false, source: "account" }]);
  });

  it("sends only to consented, verified accounts, once, with an unsubscribe link", async () => {
    await account("si");
    await account("no");
    await account("sinverificar", false);
    await account("baja");
    for (const id of ["si", "sinverificar", "baja"]) await marketing.setConsent(id, true, "account");
    await marketing.setConsent("baja", false, "account");
    assert.deepEqual(await marketing.audienceCounts(), { recipients: 1, unverified: 1 });
    const input = announcement();
    assert.deepEqual(await marketing.createAnnouncement("owner@example.com", input), { queued: 1, duplicate: false });
    assert.deepEqual(await marketing.createAnnouncement("owner@example.com", input), { queued: 0, duplicate: true });
    await service.run();
    await service.run();
    assert.equal(sent.length, 1);
    const [message] = sent;
    assert.equal(message.to, "si@example.com");
    assert.equal(message.from, "Sublime Novedades <novedades@example.com>");
    assert.equal(message.subject, "Nuevos diseños");
    const link = /(https:\/\/tienda\.example\.com\/baja\?t=[A-Za-z0-9_-]+)/.exec(message.text)[1];
    assert.match(message.headers["List-Unsubscribe"], /\/baja\/un-clic\?t=/);
    assert.equal(message.headers["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click");
    const [row] = (await db.query("SELECT * FROM email_messages")).rows;
    assert.equal(row.category, "marketing");
    assert.ok(!JSON.stringify(row).includes(new URL(link).searchParams.get("t")));
  });

  it("whoever unsubscribed before the send gets nothing", async () => {
    await account("ana");
    await marketing.setConsent("ana", true, "account");
    await marketing.createAnnouncement("owner@example.com", announcement());
    const [{ unsubscribe_token: token }] = (await db.query("SELECT unsubscribe_token FROM marketing_consents")).rows;
    assert.equal(await marketing.unsubscribe(token), true);
    assert.equal(await marketing.unsubscribe(token), true, "repeating it is harmless");
    assert.equal(await marketing.unsubscribe("no-existe-este-token-000000000000"), false);
    assert.equal(await marketing.unsubscribe(""), false);
    await service.run();
    assert.equal(sent.length, 0);
    assert.equal((await db.query("SELECT status FROM email_messages")).rows[0].status, "skipped");
    assert.equal((await marketing.getConsent("ana")).source, "unsubscribe_link");
  });

  it("never changes transactional email", async () => {
    await account("ana");
    await service.queueAccount("account.welcome", { id: "ana", email: "ana@example.com", name: "Ana" });
    await service.run();
    assert.equal(sent.length, 1, "no consent needed");
    assert.equal(sent[0].from, "Sublime <pedidos@example.com>");
    assert.ok(!sent[0].headers);
    assert.ok(!sent[0].text.includes("/baja"));
  });

  it("validates the announcement and only links to https", () => {
    const form = (values) => new Map(Object.entries(values));
    const good = { id: randomUUID(), subject: "Oferta", body: "Texto de la oferta.", linkUrl: "" };
    assert.equal(parseAnnouncement(form(good)).ok, true);
    for (const [field, value] of [["subject", ""], ["subject", "a\nb: x"], ["body", ""], ["linkUrl", "javascript:alert(1)"], ["linkUrl", "http://example.com"], ["id", "no"]]) {
      assert.equal(parseAnnouncement(form({ ...good, [field]: value })).ok, false, `${field}=${value}`);
    }
  });
});
