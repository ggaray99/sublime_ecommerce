// Email configuration, transports and templates (odd/tasks/launch-readiness.md,
// T7, S5). No test sends a real email: the HTTP adapter gets a fake fetch.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseEmailConfig, recipientAllowed } from "../src/server/email/config.ts";
import { renderEmail } from "../src/server/email/layout.ts";
import { createLogTransport, createResendTransport, createTransport, EmailSendError } from "../src/server/email/transport.ts";

const RESEND = {
  EMAIL_PROVIDER: "resend",
  RESEND_API_KEY: "test-key-not-real",
  EMAIL_FROM: "Sublime <pedidos@example.com>",
  EMAIL_ALLOWLIST: "ana@example.com, @qa.example.com",
  BETTER_AUTH_URL: "https://staging.example.com/",
};
const MESSAGE = { from: "Sublime <pedidos@example.com>", to: "ana@example.com", subject: "Hola", html: "<p>Hola</p>", text: "Hola", idempotencyKey: "order:1:paid" };

describe("email configuration", () => {
  it("holds everything when nothing is configured", () => {
    const config = parseEmailConfig({});
    assert.equal(config.mode, "held");
    assert.equal(createTransport(config), null);
  });

  it("the log mode is explicit and never calls a provider", async () => {
    const config = parseEmailConfig({ EMAIL_PROVIDER: "log", BETTER_AUTH_URL: "http://localhost:3000" });
    assert.equal(config.mode, "log");
    const lines = [];
    const result = await createLogTransport((line) => lines.push(line)).send(MESSAGE);
    assert.equal(result.simulated, true);
    assert.ok(!lines.join("\n").includes("ana@example.com"), "no recipient in the log");
    assert.ok(!lines.join("\n").includes("<p>"), "no body in the log");
  });

  it("activates Resend only with every setting, and says what is missing", () => {
    assert.equal(parseEmailConfig(RESEND).mode, "resend");
    assert.equal(parseEmailConfig(RESEND).baseUrl, "https://staging.example.com");
    for (const name of ["RESEND_API_KEY", "EMAIL_FROM", "EMAIL_ALLOWLIST", "BETTER_AUTH_URL"]) {
      const config = parseEmailConfig({ ...RESEND, [name]: "" });
      assert.equal(config.mode, "held", name);
      assert.ok(config.reason.includes(name), `${name}: ${config.reason}`);
    }
    assert.equal(parseEmailConfig({ ...RESEND, EMAIL_PROVIDER: "sendmail" }).mode, "held");
  });

  it("outside production only allowlisted recipients get real email", () => {
    const config = parseEmailConfig(RESEND);
    assert.equal(recipientAllowed(config, "ANA@example.com"), true);
    assert.equal(recipientAllowed(config, "x@qa.example.com"), true);
    assert.equal(recipientAllowed(config, "cliente@gmail.com"), false);
    assert.equal(recipientAllowed(config, "x@evilqa.example.com"), false);
  });

  it("production needs its own switch and no allowlist", () => {
    const production = { ...RESEND, SUBLIME_ENV: "production", EMAIL_ALLOWLIST: "" };
    assert.equal(parseEmailConfig(production).mode, "held");
    const config = parseEmailConfig({ ...production, SUBLIME_EMAIL_IN_PRODUCTION: "enabled" });
    assert.equal(config.mode, "resend");
    assert.equal(recipientAllowed(config, "cliente@gmail.com"), true);
  });

  it("the maximum age defaults to 48 hours and ignores nonsense", () => {
    assert.equal(parseEmailConfig({}).maxAgeHours, 48);
    assert.equal(parseEmailConfig({ EMAIL_MAX_AGE_HOURS: "6" }).maxAgeHours, 6);
    assert.equal(parseEmailConfig({ EMAIL_MAX_AGE_HOURS: "-1" }).maxAgeHours, 48);
    assert.equal(parseEmailConfig({ EMAIL_MAX_AGE_HOURS: "abc" }).maxAgeHours, 48);
  });
});

describe("Resend adapter (fake fetch)", () => {
  it("posts the message with an idempotency key", async () => {
    const calls = [];
    const transport = createResendTransport("test-key-not-real", async (url, init) => {
      calls.push({ url, init });
      return Response.json({ id: "prov-1" });
    });
    assert.deepEqual(await transport.send({ ...MESSAGE, replyTo: "hola@example.com" }), { id: "prov-1" });
    assert.equal(calls[0].url, "https://api.resend.com/emails");
    assert.equal(calls[0].init.headers.Authorization, "Bearer test-key-not-real");
    assert.equal(calls[0].init.headers["Idempotency-Key"], "order:1:paid");
    const body = JSON.parse(calls[0].init.body);
    assert.deepEqual([body.to, body.from, body.reply_to, body.subject], [["ana@example.com"], MESSAGE.from, "hola@example.com", "Hola"]);
  });

  const failing = (status, name) => createResendTransport("k", async () => Response.json({ name, message: "ana@example.com secret detail" }, { status }));
  const errorOf = async (transport) => {
    try {
      await transport.send(MESSAGE);
    } catch (error) {
      assert.ok(error instanceof EmailSendError);
      return error;
    }
    assert.fail("should have thrown");
  };

  it("tells apart what is worth retrying, without echoing the provider's message", async () => {
    for (const [status, name, retryable] of [
      [422, "validation_error", false],
      [409, "invalid_idempotent_request", false],
      [409, "concurrent_idempotent_requests", true],
      [401, "missing_api_key", true],
      [429, "rate_limit_exceeded", true],
      [500, "application_error", true],
    ]) {
      const error = await errorOf(failing(status, name));
      assert.equal(error.retryable, retryable, `${status} ${name}`);
      assert.ok(!error.message.includes("ana@example.com"));
      assert.ok(error.message.includes(String(status)));
    }
    const offline = await errorOf(
      createResendTransport("k", async () => {
        throw new TypeError("fetch failed");
      }),
    );
    assert.equal(offline.retryable, true);
  });
});

describe("email layout", () => {
  it("escapes everything in HTML and keeps a readable text version", () => {
    const { html, text } = renderEmail({
      heading: "Pedido <script>",
      blocks: [{ text: "Hola & chau" }, { items: ['2 × "Taza" <b>'] }, { button: { label: "Ver", url: "https://example.com/p?t=a&b=1" } }],
      footer: "Sublime",
    });
    assert.ok(!html.includes("<script>"));
    assert.ok(html.includes("Pedido &lt;script&gt;"));
    assert.ok(html.includes('href="https://example.com/p?t=a&amp;b=1"'));
    assert.ok(text.includes("Hola & chau"));
    assert.ok(text.includes("https://example.com/p?t=a&b=1"));
    assert.ok(html.includes('lang="es-AR"'));
  });
});

describe("brand logo", () => {
  it("shows the logo inline and attaches its file, so it needs no public address", async () => {
    const { renderEmail } = await import("../src/server/email/layout.ts");
    const { html, text } = renderEmail({ heading: "Hola", blocks: [], footer: "Sublime" });
    assert.match(html, /<img src="cid:sublime-logo"[^>]*alt="Sublime"/);
    assert.ok(!text.includes("cid:"));
    const calls = [];
    const transport = createResendTransport("test-key-not-real", async (url, init) => {
      calls.push(JSON.parse(init.body));
      return Response.json({ id: "1" });
    });
    await transport.send({ from: "a@example.com", to: "b@example.com", subject: "x", html, text, idempotencyKey: "logo:1" });
    await transport.send({ from: "a@example.com", to: "b@example.com", subject: "x", html: "<p>sin logo</p>", text, idempotencyKey: "logo:2" });
    const [attachment] = calls[0].attachments;
    assert.deepEqual([attachment.content_id, attachment.content_type, attachment.filename], ["sublime-logo", "image/png", "sublime.png"]);
    assert.equal(Buffer.from(attachment.content, "base64").subarray(1, 4).toString(), "PNG");
    assert.equal(calls[1].attachments, undefined);
  });
});
