/**
 * The send log, which is also the queue (table email_messages). Rows hold ids and
 * facts, never tokens, links or bodies. dedup_key makes every event one message.
 */
import type { QueryFn } from "../db/client.ts";

export const EMAIL_STATUSES = ["pending", "sending", "sent", "simulated", "failed", "skipped", "expired"] as const;
export type EmailStatus = (typeof EMAIL_STATUSES)[number];
export const EMAIL_CATEGORIES = ["account", "transactional", "marketing"] as const;
export type EmailCategory = (typeof EMAIL_CATEGORIES)[number];

export const MAX_ATTEMPTS = 5;
const BACKOFF_MINUTES = [1, 5, 15, 60, 240];
/** What a manual retry can bring back. A sent message is never sent again. */
export const RETRIABLE_STATUSES: readonly EmailStatus[] = ["failed", "skipped", "expired", "simulated"];

export type NewEmail = {
  dedupKey: string;
  category: EmailCategory;
  kind: string;
  recipient: string;
  recipientName: string;
  data?: Record<string, unknown>;
  maxAgeHours: number;
  /** false: carries a one-time link that is never stored, so it is sent at once. */
  retriable?: boolean;
};

export type EmailMessage = {
  id: string;
  dedupKey: string;
  category: EmailCategory;
  kind: string;
  recipient: string;
  recipientName: string;
  subject: string;
  data: Record<string, unknown>;
  status: EmailStatus;
  retriable: boolean;
  attempts: number;
  lastError: string | null;
  provider: string | null;
  createdAt: Date;
  sentAt: Date | null;
  nextAttemptAt: Date;
};

type Row = {
  id: string | number;
  dedup_key: string;
  category: EmailCategory;
  kind: string;
  recipient: string;
  recipient_name: string;
  subject: string;
  data: Record<string, unknown>;
  status: EmailStatus;
  retriable: boolean;
  attempts: number;
  last_error: string | null;
  provider: string | null;
  created_at: Date;
  sent_at: Date | null;
  next_attempt_at: Date;
};

const toMessage = (row: Row): EmailMessage => ({
  id: String(row.id),
  dedupKey: row.dedup_key,
  category: row.category,
  kind: row.kind,
  recipient: row.recipient,
  recipientName: row.recipient_name,
  subject: row.subject,
  data: row.data,
  status: row.status,
  retriable: row.retriable,
  attempts: row.attempts,
  lastError: row.last_error,
  provider: row.provider,
  createdAt: new Date(row.created_at),
  sentAt: row.sent_at ? new Date(row.sent_at) : null,
  nextAttemptAt: new Date(row.next_attempt_at),
});

const ID = /^\d{1,18}$/;

export type EmailOutcome =
  | { status: "sent"; subject: string; provider: string; providerMessageId?: string }
  | { status: "simulated"; subject: string; provider: string }
  | { status: "skipped" | "failed"; reason: string; subject?: string; provider?: string };

export function createEmailLog(sql: QueryFn) {
  return {
    /** null when this event already has its message. A non-retriable one starts as "sending". */
    async add(email: NewEmail): Promise<EmailMessage | null> {
      const retriable = email.retriable ?? true;
      const [row] = (await sql.query(
        `INSERT INTO email_messages (dedup_key, category, kind, recipient, recipient_name, data, retriable, status, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, now() + make_interval(secs => $9))
         ON CONFLICT (dedup_key) DO NOTHING RETURNING *`,
        [
          email.dedupKey,
          email.category,
          email.kind,
          email.recipient.slice(0, 254),
          email.recipientName.slice(0, 120),
          JSON.stringify(email.data ?? {}),
          retriable,
          retriable ? "pending" : "sending",
          Math.round(email.maxAgeHours * 3600),
        ],
      )) as Row[];
      return row ? toMessage(row) : null;
    },

    /**
     * Marks stale waiting messages as expired, and one-time links whose run died
     * as failed.
     */
    async expire(): Promise<number> {
      await sql.query(
        `UPDATE email_messages SET status = 'failed', updated_at = now(),
                last_error = 'El envío se interrumpió. La persona tiene que pedir un enlace nuevo.'
         WHERE NOT retriable AND status IN ('pending', 'sending') AND created_at < now() - interval '10 minutes'`,
      );
      const rows = await sql.query(
        `UPDATE email_messages SET status = 'expired', updated_at = now(),
                last_error = coalesce(last_error, 'Pasó el plazo máximo sin enviarse.')
         WHERE retriable AND expires_at <= now() AND (status = 'pending' OR (status = 'sending' AND next_attempt_at <= now()))
         RETURNING id`,
      );
      return rows.length;
    },

    /**
     * Takes the next due message for this run (one at a time, so a slow provider
     * never lets the lock lapse): account and order mail first, marketing only
     * when none of those is due, each oldest first. SKIP LOCKED keeps two runs from sending it twice;
     * a "sending" one whose lock lapsed belonged to a run that died.
     */
    async claim(): Promise<EmailMessage | null> {
      const [row] = (await sql.query(
        `UPDATE email_messages SET status = 'sending', next_attempt_at = now() + interval '2 minutes', updated_at = now()
         WHERE id = (
           SELECT id FROM email_messages
           WHERE retriable AND status IN ('pending', 'sending') AND next_attempt_at <= now() AND expires_at > now()
           ORDER BY (category = 'marketing'), id LIMIT 1 FOR UPDATE SKIP LOCKED
         )
         RETURNING *`,
      )) as Row[];
      return row ? toMessage(row) : null;
    },

    async finish(id: string, outcome: EmailOutcome): Promise<void> {
      await sql.query(
        `UPDATE email_messages SET status = $2::text, subject = coalesce($3, subject), provider = $4, provider_message_id = $5,
                last_error = $6, sent_at = CASE WHEN $2::text = 'sent' THEN now() END,
                attempts = attempts + CASE WHEN $2::text = 'skipped' THEN 0 ELSE 1 END, updated_at = now()
         WHERE id = $1`,
        [
          id,
          outcome.status,
          outcome.subject?.slice(0, 200) ?? null,
          outcome.provider ?? null,
          outcome.status === "sent" ? (outcome.providerMessageId ?? null) : null,
          "reason" in outcome ? outcome.reason.slice(0, 300) : null,
        ],
      );
    },

    /** A failed attempt: waits and tries again, or stays failed. */
    async retryLater(message: EmailMessage, error: string, retryable: boolean, subject: string, provider: string): Promise<void> {
      const attempts = message.attempts + 1;
      const giveUp = !retryable || attempts >= MAX_ATTEMPTS;
      await sql.query(
        `UPDATE email_messages SET attempts = $2, last_error = $3, subject = $4, provider = $5, status = $6, updated_at = now(),
                next_attempt_at = now() + make_interval(mins => $7)
         WHERE id = $1`,
        [message.id, attempts, error.slice(0, 300), subject.slice(0, 200), provider, giveUp ? "failed" : "pending", BACKOFF_MINUTES[Math.min(attempts, BACKOFF_MINUTES.length) - 1]],
      );
    },

    /** A person asks to send it again: a fresh set of attempts and a fresh deadline. */
    async retry(actor: string, id: string, maxAgeHours: number): Promise<boolean> {
      if (!ID.test(id)) return false;
      const rows = await sql.query(
        `UPDATE email_messages SET status = 'pending', attempts = 0, last_error = NULL, retried_by = $2, updated_at = now(),
                next_attempt_at = now(), expires_at = now() + make_interval(secs => $3)
         WHERE id = $1 AND retriable AND status = ANY($4::text[]) RETURNING id`,
        [id, actor, Math.round(maxAgeHours * 3600), RETRIABLE_STATUSES],
      );
      return rows.length > 0;
    },

    async list(filter: { status?: EmailStatus; category?: EmailCategory; page: number; pageSize?: number }) {
      const pageSize = filter.pageSize ?? 50;
      const where: string[] = [];
      const params: unknown[] = [];
      if (filter.status) where.push(`status = $${params.push(filter.status)}`);
      if (filter.category) where.push(`category = $${params.push(filter.category)}`);
      const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
      const [{ n: total }] = (await sql.query(`SELECT count(*)::int AS n FROM email_messages ${clause}`, params)) as { n: number }[];
      const pages = Math.max(1, Math.ceil(total / pageSize));
      const page = Math.min(Math.max(filter.page, 1), pages);
      const rows = (await sql.query(`SELECT * FROM email_messages ${clause} ORDER BY id DESC LIMIT $${params.length + 1}::int OFFSET $${params.length + 2}::int`, [
        ...params,
        pageSize,
        (page - 1) * pageSize,
      ])) as Row[];
      return { items: rows.map(toMessage), total, page, pages, pageSize };
    },

    async counts(): Promise<Record<EmailStatus, number>> {
      const rows = (await sql.query("SELECT status, count(*)::int AS n FROM email_messages GROUP BY status")) as { status: EmailStatus; n: number }[];
      return Object.fromEntries(EMAIL_STATUSES.map((status) => [status, rows.find((row) => row.status === status)?.n ?? 0])) as Record<EmailStatus, number>;
    },

    /** Events recorded before this moment are never emailed. */
    async enabledAt(): Promise<Date | null> {
      const [row] = (await sql.query("SELECT enabled_at FROM email_settings")) as { enabled_at: Date }[];
      return row ? new Date(row.enabled_at) : null;
    },
  };
}

export type EmailLog = ReturnType<typeof createEmailLog>;
