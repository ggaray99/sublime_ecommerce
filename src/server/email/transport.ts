/**
 * Provider adapters. Every send goes through this interface; nothing else in the
 * app talks to an email provider. No dependency: Resend is plain HTTPS.
 * Errors and log lines never carry recipients, bodies or links.
 */
import type { EmailConfig } from "./config.ts";
import { logoAttachments } from "./logo.ts";

export type OutgoingEmail = {
  from: string;
  to: string;
  replyTo?: string;
  subject: string;
  html: string;
  text: string;
  headers?: Record<string, string>;
  /** The send log's dedup key: the provider drops a repeat of the same one. */
  idempotencyKey: string;
};

export type SendResult = { id?: string; simulated?: boolean };

export type EmailTransport = { name: string; send(message: OutgoingEmail): Promise<SendResult> };

export class EmailSendError extends Error {
  /** false: asking again would fail the same way (or could send twice). */
  readonly retryable: boolean;

  constructor(message: string, retryable: boolean) {
    super(message);
    this.retryable = retryable;
  }
}

/** Never sends anything: the message ends as "simulated". */
export function createLogTransport(write: (line: string) => void = console.info): EmailTransport {
  return {
    name: "log",
    async send(message) {
      write(`[email] simulado, no se envió (${message.idempotencyKey})`);
      return { simulated: true };
    },
  };
}

export const RESEND_ENDPOINT = "https://api.resend.com/emails";

export function createResendTransport(apiKey: string, fetchImpl: typeof fetch = fetch): EmailTransport {
  return {
    name: "resend",
    async send(message) {
      let response: Response;
      try {
        response = await fetchImpl(RESEND_ENDPOINT, {
          method: "POST",
          headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json", "Idempotency-Key": message.idempotencyKey },
          body: JSON.stringify({
            from: message.from,
            to: [message.to],
            reply_to: message.replyTo || undefined,
            subject: message.subject,
            html: message.html,
            text: message.text,
            headers: message.headers,
            attachments: logoAttachments(message.html),
          }),
          signal: AbortSignal.timeout(10_000),
        });
      } catch {
        throw new EmailSendError("El proveedor no respondió.", true);
      }
      const body = (await response.json().catch(() => ({}))) as { id?: unknown; name?: unknown };
      if (response.ok) return { id: typeof body.id === "string" ? body.id.slice(0, 120) : undefined };
      // Only the error's short name: the provider's message may quote addresses.
      const name = typeof body.name === "string" && /^[a-z_]{1,60}$/.test(body.name) ? body.name : "";
      const label = `Resend HTTP ${response.status}${name ? ` (${name})` : ""}`;
      // Same key with other content: the first one may have gone out.
      if (name === "invalid_idempotent_request") throw new EmailSendError(`${label}: revisá en el proveedor si ya salió.`, false);
      throw new EmailSendError(label, response.status !== 400 && response.status !== 422);
    },
  };
}

/** null while messages are held. */
export function createTransport(config: EmailConfig): EmailTransport | null {
  if (config.mode === "resend") return createResendTransport(config.apiKey);
  if (config.mode === "log") return createLogTransport();
  return null;
}
