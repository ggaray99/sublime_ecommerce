/**
 * Marketing consent and announcements (6.5), apart from transactional email.
 * Consent is explicit and kept with its date and source; announcements go only to
 * accounts that consent now and have verified their email (so nobody can
 * subscribe someone else's address).
 */
import { randomBytes } from "node:crypto";
import type { QueryFn } from "../db/client.ts";
import type { Announcement } from "./announcement.ts";

export type ConsentSource = "signup" | "account" | "unsubscribe_link";
export type Consent = { granted: boolean; grantedAt: Date | null; revokedAt: Date | null; source: ConsentSource | null };

const NEVER: Consent = { granted: false, grantedAt: null, revokedAt: null, source: null };
const TOKEN = /^[A-Za-z0-9_-]{32,64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const AUDIENCE = "FROM marketing_consents c JOIN auth_users u ON u.id = c.auth_user_id WHERE c.granted";

export function createMarketingRepository(sql: QueryFn) {
  return {
    async getConsent(authUserId: string): Promise<Consent> {
      const [row] = (await sql.query("SELECT granted, granted_at, revoked_at, source FROM marketing_consents WHERE auth_user_id = $1", [authUserId])) as {
        granted: boolean;
        granted_at: Date | null;
        revoked_at: Date | null;
        source: ConsentSource;
      }[];
      if (!row) return NEVER;
      return {
        granted: row.granted,
        grantedAt: row.granted_at ? new Date(row.granted_at) : null,
        revokedAt: row.revoked_at ? new Date(row.revoked_at) : null,
        source: row.source,
      };
    },

    /** Records only changes; declining what was never given writes nothing. */
    async setConsent(authUserId: string, granted: boolean, source: ConsentSource): Promise<void> {
      await sql.query(
        `WITH updated AS (
           UPDATE marketing_consents SET granted = $2, source = $3, updated_at = now(),
                  granted_at = CASE WHEN $2 THEN now() ELSE granted_at END, revoked_at = CASE WHEN $2 THEN NULL ELSE now() END
           WHERE auth_user_id = $1 AND granted <> $2 RETURNING auth_user_id
         ),
         inserted AS (
           INSERT INTO marketing_consents (auth_user_id, granted, source, granted_at, unsubscribe_token)
           SELECT $1, true, $3, now(), $4 WHERE $2
           ON CONFLICT (auth_user_id) DO NOTHING RETURNING auth_user_id
         )
         INSERT INTO marketing_consent_events (auth_user_id, granted, source)
         SELECT auth_user_id, $2, $3 FROM (SELECT auth_user_id FROM updated UNION ALL SELECT auth_user_id FROM inserted) AS changed`,
        [authUserId, granted, source, randomBytes(24).toString("base64url")],
      );
    },

    /** From the link of an announcement, without signing in. True when the link is ours. */
    async unsubscribe(token: string): Promise<boolean> {
      if (!TOKEN.test(token)) return false;
      const [row] = (await sql.query("SELECT auth_user_id FROM marketing_consents WHERE unsubscribe_token = $1", [token])) as { auth_user_id: string }[];
      if (!row) return false;
      await this.setConsent(row.auth_user_id, false, "unsubscribe_link");
      return true;
    },

    /** Who would receive an announcement now, and who consented but has not verified the email. */
    async audienceCounts(): Promise<{ recipients: number; unverified: number }> {
      const [row] = (await sql.query(
        `SELECT count(*) FILTER (WHERE u.email_verified)::int AS recipients, count(*) FILTER (WHERE NOT u.email_verified)::int AS unverified ${AUDIENCE}`,
      )) as { recipients: number; unverified: number }[];
      return row;
    },

    /** Saves the announcement and queues one message per recipient. The form's id makes a repeat a no-op. */
    async createAnnouncement(actor: string, input: Announcement, maxAgeHours = 72): Promise<{ queued: number; duplicate: boolean }> {
      const [row] = (await sql.query(
        `WITH created AS (
           INSERT INTO marketing_announcements (id, subject, body, link_url, created_by)
           VALUES ($1::uuid, $2, $3, $4, $5) ON CONFLICT (id) DO NOTHING RETURNING id
         ),
         queued AS (
           INSERT INTO email_messages (dedup_key, category, kind, recipient, recipient_name, subject, data, expires_at)
           SELECT 'announcement:' || created.id || ':' || u.id, 'marketing', 'marketing.announcement', u.email, left(u.name, 120), $2,
                  jsonb_build_object('announcementId', created.id, 'authUserId', u.id), now() + make_interval(secs => $6)
           FROM created, marketing_consents c JOIN auth_users u ON u.id = c.auth_user_id
           WHERE c.granted AND u.email_verified
           ON CONFLICT (dedup_key) DO NOTHING RETURNING 1
         )
         SELECT (SELECT count(*) FROM created)::int AS created, (SELECT count(*) FROM queued)::int AS queued`,
        [input.id, input.subject, input.body, input.linkUrl, actor, Math.round(maxAgeHours * 3600)],
      )) as { created: number; queued: number }[];
      if (!row.created) return { queued: 0, duplicate: true };
      await sql.query("UPDATE marketing_announcements SET recipients = $2 WHERE id = $1::uuid", [input.id, row.queued]);
      return { queued: row.queued, duplicate: false };
    },

    /** What to send to one recipient, only if they still consent with that same verified email. */
    async announcementFor(announcementId: string, authUserId: string, email: string): Promise<{ subject: string; body: string; linkUrl: string; unsubscribeToken: string } | null> {
      if (!UUID.test(announcementId)) return null;
      const [row] = (await sql.query(
        `SELECT a.subject, a.body, a.link_url, c.unsubscribe_token
         FROM marketing_announcements a, marketing_consents c JOIN auth_users u ON u.id = c.auth_user_id
         WHERE a.id = $1::uuid AND c.auth_user_id = $2 AND c.granted AND u.email_verified AND u.email = $3`,
        [announcementId, authUserId, email],
      )) as { subject: string; body: string; link_url: string; unsubscribe_token: string }[];
      return row ? { subject: row.subject, body: row.body, linkUrl: row.link_url, unsubscribeToken: row.unsubscribe_token } : null;
    },

    async recentAnnouncements(limit = 10): Promise<{ id: string; subject: string; recipients: number; createdBy: string; createdAt: Date }[]> {
      const rows = (await sql.query("SELECT id, subject, recipients, created_by, created_at FROM marketing_announcements ORDER BY created_at DESC LIMIT $1", [limit])) as {
        id: string;
        subject: string;
        recipients: number;
        created_by: string;
        created_at: Date;
      }[];
      return rows.map((row) => ({ id: row.id, subject: row.subject, recipients: row.recipients, createdBy: row.created_by, createdAt: new Date(row.created_at) }));
    },
  };
}

export type MarketingRepository = ReturnType<typeof createMarketingRepository>;
