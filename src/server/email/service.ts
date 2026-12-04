/**
 * The one email service. The cron calls run(): it queues the emails of new events,
 * expires stale ones and delivers what is due through the configured transport.
 * With no transport nothing is delivered: messages wait, never marked as sent.
 */
import { randomUUID } from "node:crypto";
import type { QueryFn } from "../db/client.ts";
import { composeQueued } from "./compose.ts";
import { recipientAllowed, type EmailConfig } from "./config.ts";
import { queueEventEmails } from "./events.ts";
import { createEmailLog, type EmailMessage, type EmailOutcome } from "./log.ts";
import type { Composed } from "./templates.ts";
import { EmailSendError, type EmailTransport, type OutgoingEmail } from "./transport.ts";

export const BLOCKED_RECIPIENT = "Destinatario fuera de la lista permitida (EMAIL_ALLOWLIST, entorno de prueba).";

/** Messages per run, and the time after which a run stops taking new ones. */
const BATCH = 30;
const RUN_BUDGET_MS = 40_000;

export type Recipient = { id: string; email: string; name: string };
export type RunSummary = { mode: string; queued: number; sent: number; simulated: number; failed: number; skipped: number; expired: number; held: number };

type Deps = { sql: QueryFn; config: EmailConfig; transport: EmailTransport | null; logger?: (line: string) => void };

export function createEmailService({ sql, config, transport, logger = console.warn }: Deps) {
  const log = createEmailLog(sql);

  const outgoing = (message: Pick<EmailMessage, "dedupKey" | "recipient">, content: Composed & { from?: string; headers?: Record<string, string> }): OutgoingEmail => ({
    from: content.from ?? config.from,
    to: message.recipient,
    replyTo: config.replyTo || undefined,
    subject: content.subject,
    html: content.html,
    text: content.text,
    headers: content.headers,
    // Some keys are built from per-database numbers, and staging and the store share a provider account.
    idempotencyKey: `${config.production ? "prod" : "test"}:${message.dedupKey}`,
  });

  const blocked = (recipient: string) => config.mode === "resend" && !recipientAllowed(config, recipient);

  /** Only the reason a send failed: never the recipient or the message. */
  const reasonOf = (error: unknown) => (error instanceof EmailSendError ? error.message : "Error inesperado al enviar.");

  async function send(provider: EmailTransport, message: Pick<EmailMessage, "dedupKey" | "recipient">, content: Composed): Promise<EmailOutcome> {
    const result = await provider.send(outgoing(message, content));
    return result.simulated
      ? { status: "simulated", subject: content.subject, provider: provider.name }
      : { status: "sent", subject: content.subject, provider: provider.name, providerMessageId: result.id };
  }

  async function deliver(provider: EmailTransport, message: EmailMessage): Promise<"sent" | "simulated" | "failed" | "skipped"> {
    let subject = "";
    try {
      const content = await composeQueued({ sql, config }, message);
      if ("skip" in content) {
        await log.finish(message.id, { status: "skipped", reason: content.skip });
        return "skipped";
      }
      subject = content.subject;
      if (blocked(message.recipient)) {
        await log.finish(message.id, { status: "skipped", reason: BLOCKED_RECIPIENT, subject });
        return "skipped";
      }
      const outcome = await send(provider, message, content);
      await log.finish(message.id, outcome);
      return outcome.status as "sent" | "simulated";
    } catch (error) {
      logger(`[email] envío ${message.id} (${message.kind}) falló: ${reasonOf(error)}`);
      await log.retryLater(message, reasonOf(error), !(error instanceof EmailSendError) || error.retryable, subject, provider.name);
      return "failed";
    }
  }

  async function run(): Promise<RunSummary> {
    const summary: RunSummary = { mode: config.mode, queued: 0, sent: 0, simulated: 0, failed: 0, skipped: 0, expired: 0, held: 0 };
    // Without a public address no link can be built, but events are still recorded.
    summary.queued = await queueEventEmails(sql, config.maxAgeHours);
    summary.expired = await log.expire();
    if (!transport || config.mode === "held") {
      summary.held = (await log.counts()).pending;
      return summary;
    }
    const started = Date.now();
    for (let taken = 0; taken < BATCH && Date.now() - started < RUN_BUDGET_MS; taken++) {
      const message = await log.claim();
      if (!message) break;
      summary[await deliver(transport, message)] += 1;
    }
    return summary;
  }

  return {
    config,
    log,
    run,

    /** Queues an account email that carries no secret: it is delivered and retried like any other. */
    async queueAccount(kind: "account.welcome" | "account.password_changed", user: Recipient): Promise<void> {
      await log.add({
        dedupKey: kind === "account.welcome" ? `account:welcome:${user.id}` : `account:password:${randomUUID()}`,
        category: "account",
        kind,
        recipient: user.email,
        recipientName: user.name,
        maxAgeHours: config.maxAgeHours,
      });
    },

    /**
     * Sends an email that carries a one-time link, right now. The link lives only
     * in memory: the log keeps that it happened, and a failure cannot be retried
     * from the panel (the person asks for a new link). Never throws, so the
     * request that asked for it answers the same whether the send worked or not.
     */
    async sendOneTimeLink(kind: "account.verify" | "account.reset", user: Recipient, content: Composed): Promise<void> {
      try {
        const message = await log.add({
          dedupKey: `${kind.replace(".", ":")}:${randomUUID()}`,
          category: "account",
          kind,
          recipient: user.email,
          recipientName: user.name,
          maxAgeHours: 1,
          retriable: false,
        });
        if (!message) return;
        const fail = (reason: string, status: "failed" | "skipped" = "failed") => log.finish(message.id, { status, reason, subject: content.subject });
        if (!transport || config.mode === "held") return await fail(`No se envió: ${config.reason || "sin proveedor de email."}`);
        if (blocked(user.email)) return await fail(BLOCKED_RECIPIENT, "skipped");
        try {
          await log.finish(message.id, await send(transport, message, content));
        } catch (error) {
          logger(`[email] enlace de cuenta ${message.id} (${kind}) falló: ${reasonOf(error)}`);
          await fail(reasonOf(error));
        }
      } catch {
        logger(`[email] no se pudo registrar un enlace de cuenta (${kind})`);
      }
    },
  };
}

export type EmailService = ReturnType<typeof createEmailService>;
