// Account emails and rate limits (odd/tasks/launch-readiness.md, T7, S5, 6.1):
// the real Better Auth configuration over PGlite, with a fake email transport.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { betterAuth } from "better-auth";
import { buildAuthOptions } from "../src/server/auth/options.ts";
import { clientIp, createRateLimiter } from "../src/server/auth/rate-limit.ts";
import { createAccountEmails } from "../src/server/email/account.ts";
import { parseEmailConfig } from "../src/server/email/config.ts";
import { createEmailService } from "../src/server/email/service.ts";
import { EmailSendError } from "../src/server/email/transport.ts";

const files = (folder) =>
  readdirSync(join("db", folder))
    .filter((name) => name.endsWith(".sql"))
    .sort()
    .map((name) => readFileSync(join("db", folder, name), "utf8"));

const BASE = "https://tienda.example.com";
const CONFIG = {
  EMAIL_PROVIDER: "resend",
  RESEND_API_KEY: "test-key-not-real",
  EMAIL_FROM: "Sublime <hola@example.com>",
  EMAIL_ALLOWLIST: "@example.com",
  BETTER_AUTH_URL: BASE,
};
const PASSWORD = "clave-de-prueba-1";
const NEXT_PASSWORD = "clave-de-prueba-2";

/** node-postgres Pool shape over PGlite, so Better Auth uses the real schema. */
const poolOver = (db) => {
  const query = async (text, params) => {
    const result = await db.query(text, params);
    return { rows: result.rows, rowCount: result.affectedRows || result.rows.length, command: text.trim().split(/\s+/)[0].toUpperCase() };
  };
  return { connect: async () => ({ query, release() {} }), query, end: async () => {} };
};

describe("accounts (Better Auth over PGlite)", () => {
  let db;
  let sql;
  let auth;
  let service;
  let sent;
  let failWith;
  let logged;
  let counter = 0;

  before(async () => {
    db = new PGlite();
    for (const text of files("migrations")) await db.exec(text);
    sql = { query: async (text, params) => (await db.query(text, params)).rows };
    const transport = {
      name: "fake",
      async send(message) {
        if (failWith) throw failWith;
        sent.push(message);
        return { id: `fake-${sent.length}` };
      },
    };
    service = createEmailService({ sql, config: parseEmailConfig(CONFIG), transport, logger: (line) => logged.push(line) });
    auth = betterAuth({
      ...buildAuthOptions({
        database: poolOver(db),
        secret: "x".repeat(40),
        baseURL: BASE,
        emails: createAccountEmails(service),
        limiter: createRateLimiter(sql),
      }),
      logger: { disabled: true },
    });
  });
  after(() => db.close());
  beforeEach(async () => {
    sent = [];
    logged = [];
    failWith = null;
    await db.exec("DELETE FROM email_messages");
    await db.exec("DELETE FROM auth_rate_limits");
  });

  const headers = (ip = "203.0.113.7", cookie) => new Headers({ "x-forwarded-for": ip, ...(cookie ? { cookie } : {}) });
  const newEmail = () => `persona${++counter}@example.com`;
  const signUp = (email) => auth.api.signUpEmail({ body: { name: "Ana", email, password: PASSWORD }, headers: headers() });
  const signIn = async (email, password = PASSWORD, ip) => auth.api.signInEmail({ body: { email, password }, headers: headers(ip), asResponse: true });
  it("does not let one address lock an account out for everyone else", async () => {
    const email = newEmail();
    await signUp(email);
    for (let attempt = 0; attempt < 31; attempt++) await signIn(email, "clave-equivocada-1", "198.51.100.66").catch(() => {});
    const owner = await signIn(email, PASSWORD, "198.51.100.2");
    assert.equal(owner.status, 200);
  });
  const cookieOf = (response) => response.headers.getSetCookie().map((value) => value.split(";")[0]).join("; ");
  const session = (cookie) => auth.api.getSession({ headers: headers(undefined, cookie), query: { disableCookieCache: true } });
  const tokenIn = (message) => /[?&]token=([^\s&"<]+)/.exec(message.text)[1];
  const bySubject = (pattern) => sent.find((message) => pattern.test(message.subject));
  const rows = async () => (await db.query("SELECT * FROM email_messages ORDER BY id")).rows;
  const code = async (promise) => {
    try {
      await promise;
    } catch (error) {
      return error.body?.code ?? error.status;
    }
    return "ok";
  };

  it("welcomes a new account and asks to verify the email, without locking it", async () => {
    const email = newEmail();
    await signUp(email);
    await service.run();
    const verify = bySubject(/Confirmá tu email/);
    assert.ok(verify, "verification sent");
    assert.ok(verify.text.includes(`${BASE}/verificar-email?token=`));
    assert.equal(bySubject(/Bienvenid/)?.to, email);
    assert.equal(sent.length, 2);
    // Not verified yet: signing in still works.
    assert.equal((await signIn(email)).status, 200);
    const token = tokenIn(verify);
    await auth.api.verifyEmail({ query: { token }, headers: headers() });
    const [user] = (await db.query("SELECT email_verified FROM auth_users WHERE email = $1", [email])).rows;
    assert.equal(user.email_verified, true);
    const stored = JSON.stringify(await rows());
    assert.ok(!stored.includes(token) && !logged.join("\n").includes(token), "no token in the send log or logs");
  });

  it("accounts created before this change keep signing in", async () => {
    const email = newEmail();
    await signUp(email);
    await db.query("UPDATE auth_users SET email_verified = false WHERE email = $1", [email]);
    assert.equal((await signIn(email)).status, 200);
  });

  it("resets the password with a single-use link, revokes sessions and confirms", async () => {
    const email = newEmail();
    await signUp(email);
    const cookie = cookieOf(await signIn(email));
    assert.ok(await session(cookie));
    sent.length = 0;
    await auth.api.requestPasswordReset({ body: { email }, headers: headers() });
    const reset = bySubject(/contraseña/i);
    assert.ok(reset.text.includes(`${BASE}/restablecer?token=`));
    const token = tokenIn(reset);
    assert.ok(!JSON.stringify(await rows()).includes(token));
    const stored = (await db.query("SELECT identifier FROM auth_verifications")).rows.map((row) => row.identifier).join(" ");
    assert.ok(!stored.includes(token), "the reset token is stored hashed");
    const [expiry] = (await db.query("SELECT expires_at <= now() + interval '61 minutes' AS short FROM auth_verifications ORDER BY created_at DESC LIMIT 1")).rows;
    assert.equal(expiry.short, true);
    sent.length = 0;
    await auth.api.resetPassword({ body: { token, newPassword: NEXT_PASSWORD }, headers: headers() });
    assert.equal(await session(cookie), null, "open sessions are revoked");
    await service.run();
    assert.ok(bySubject(/cambió tu contraseña/i));
    assert.equal(await code(auth.api.resetPassword({ body: { token, newPassword: PASSWORD }, headers: headers() })), "INVALID_TOKEN");
    assert.equal((await signIn(email, NEXT_PASSWORD)).status, 200);
  });

  it("an expired reset link does nothing", async () => {
    const email = newEmail();
    await signUp(email);
    sent.length = 0;
    await auth.api.requestPasswordReset({ body: { email }, headers: headers() });
    const token = tokenIn(bySubject(/contraseña/i));
    await db.exec("UPDATE auth_verifications SET expires_at = now() - interval '1 minute'");
    assert.equal(await code(auth.api.resetPassword({ body: { token, newPassword: NEXT_PASSWORD }, headers: headers() })), "INVALID_TOKEN");
  });

  it("a reset request answers the same for unknown emails and failed sends", async () => {
    const email = newEmail();
    await signUp(email);
    sent.length = 0;
    const known = await auth.api.requestPasswordReset({ body: { email }, headers: headers() });
    const unknown = await auth.api.requestPasswordReset({ body: { email: "nadie@example.com" }, headers: headers() });
    assert.deepEqual(unknown, known);
    assert.equal(sent.length, 1);
    failWith = new EmailSendError("Resend HTTP 500", true);
    await db.exec("DELETE FROM email_messages");
    assert.deepEqual(await auth.api.requestPasswordReset({ body: { email }, headers: headers() }), known);
    const [row] = await rows();
    assert.deepEqual([row.kind, row.status, row.retriable, row.sent_at], ["account.reset", "failed", false, null]);
  });

  it("without a provider a link email is recorded as not sent, never as sent", async () => {
    const held = createEmailService({ sql, config: parseEmailConfig({}), transport: null, logger: () => {} });
    await createAccountEmails(held).passwordReset({ id: "u1", email: "ana@example.com", name: "Ana" }, "token-secreto-123");
    const [row] = await rows();
    assert.deepEqual([row.status, row.retriable, row.sent_at], ["failed", false, null]);
    assert.ok(!JSON.stringify(row).includes("token-secreto-123"));
  });

  it("confirms a password change and closes the other sessions", async () => {
    const email = newEmail();
    await signUp(email);
    const other = cookieOf(await signIn(email));
    const mine = cookieOf(await signIn(email));
    sent.length = 0;
    assert.equal(
      await code(auth.api.changePassword({ body: { currentPassword: "incorrecta-123", newPassword: NEXT_PASSWORD, revokeOtherSessions: true }, headers: headers(undefined, mine) })),
      "INVALID_PASSWORD",
    );
    await service.run();
    assert.ok(!bySubject(/cambió tu contraseña/i), "a failed change confirms nothing");
    await auth.api.changePassword({ body: { currentPassword: PASSWORD, newPassword: NEXT_PASSWORD, revokeOtherSessions: true }, headers: headers(undefined, mine) });
    assert.equal(await session(other), null);
    await service.run();
    assert.ok(bySubject(/cambió tu contraseña/i));
  });

  it("limits sign-in attempts persistently, per email and address", async () => {
    const email = newEmail();
    await signUp(email);
    const results = [];
    for (let attempt = 0; attempt < 9; attempt++) results.push(await code(auth.api.signInEmail({ body: { email, password: "mala-clave-123" }, headers: headers("198.51.100.4") })));
    assert.deepEqual(results.slice(0, 8), Array(8).fill("INVALID_EMAIL_OR_PASSWORD"));
    assert.equal(results[8], "TOO_MANY_REQUESTS");
    // The owner, from another address, is not locked out.
    assert.equal((await signIn(email, PASSWORD, "198.51.100.99")).status, 200);
    const keys = (await db.query("SELECT key FROM auth_rate_limits")).rows.map((row) => row.key).join(" ");
    assert.ok(!keys.includes("@") && !keys.includes("198.51.100"), "no email or address stored");
  });

  it("limits reset requests the same whether the account exists or not", async () => {
    const email = newEmail();
    await signUp(email);
    for (const target of [email, "fantasma@example.com"]) {
      const results = [];
      for (let attempt = 0; attempt < 4; attempt++) results.push(await code(auth.api.requestPasswordReset({ body: { email: target }, headers: headers("192.0.2.1") })));
      assert.deepEqual(results, ["ok", "ok", "ok", "TOO_MANY_REQUESTS"]);
    }
  });

  it("limits sign-ups and verification resends", async () => {
    const results = [];
    for (let attempt = 0; attempt < 6; attempt++) results.push(await code(auth.api.signUpEmail({ body: { name: "Ana", email: newEmail(), password: PASSWORD }, headers: headers("192.0.2.50") })));
    assert.equal(results[4], "ok");
    assert.equal(results[5], "TOO_MANY_REQUESTS");
    const resend = [];
    for (let attempt = 0; attempt < 4; attempt++) resend.push(await code(auth.api.sendVerificationEmail({ body: { email: "alguien@example.com" }, headers: headers("192.0.2.60") })));
    assert.equal(resend[3], "TOO_MANY_REQUESTS");
  });

  it("a window that ended starts over", async () => {
    const limiter = createRateLimiter(sql);
    const rule = [{ key: "prueba", max: 1, windowSeconds: 60 }];
    assert.equal(await limiter.allow(rule), true);
    assert.equal(await limiter.allow(rule), false);
    await db.exec("UPDATE auth_rate_limits SET window_start = now() - interval '2 minutes'");
    assert.equal(await limiter.allow(rule), true);
  });

  it("reads the client address the trusted proxy appended", () => {
    assert.equal(clientIp(new Headers({ "x-forwarded-for": "10.9.9.9, 203.0.113.9" })), "203.0.113.9");
    assert.equal(clientIp(new Headers({ "x-real-ip": "203.0.113.10" })), "203.0.113.10");
    assert.equal(clientIp(new Headers()), null);
  });
});
