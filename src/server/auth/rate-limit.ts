/**
 * Persistent limits for the account operations (table auth_rate_limits). Better
 * Auth only limits its HTTP routes, in memory; the site's forms call it from
 * Server Actions, so these run inside Better Auth for both. Keys are hashes: no
 * email or address is stored.
 */
import { createHash } from "node:crypto";
import type { QueryFn } from "../db/client.ts";

export type LimitRule = { key: string; max: number; windowSeconds: number };
export type RateLimiter = { allow(rules: LimitRule[]): Promise<boolean> };

const hashed = (key: string) => createHash("sha256").update(key).digest("base64url");

export function createRateLimiter(sql: QueryFn): RateLimiter {
  return {
    /**
     * Counts one attempt against the rules in order and stops at the first one over
     * its maximum: a refused attempt never spends the broader limits that follow, so
     * one address hammering an account cannot lock its owner out.
     */
    async allow(rules) {
      for (const rule of rules) {
        const [row] = (await sql.query(
          `INSERT INTO auth_rate_limits (key) VALUES ($1)
           ON CONFLICT (key) DO UPDATE SET
             count = CASE WHEN auth_rate_limits.window_start <= now() - make_interval(secs => $2) THEN 1 ELSE auth_rate_limits.count + 1 END,
             window_start = CASE WHEN auth_rate_limits.window_start <= now() - make_interval(secs => $2) THEN now() ELSE auth_rate_limits.window_start END
           RETURNING count`,
          [hashed(rule.key), rule.windowSeconds],
        )) as { count: number }[];
        if (row.count > rule.max) return false;
      }
      return true;
    },
  };
}

/** Drops windows nobody touched in a day (called by the cron). */
export async function pruneRateLimits(sql: QueryFn): Promise<void> {
  await sql.query("DELETE FROM auth_rate_limits WHERE window_start < now() - interval '1 day'");
}

/**
 * The visitor's address: the last X-Forwarded-For entry, which our proxy
 * (Traefik) appended; earlier ones are whatever the client claimed.
 */
export function clientIp(headers: Headers): string | null {
  const forwarded = headers.get("x-forwarded-for")?.split(",").at(-1)?.trim();
  return forwarded || headers.get("x-real-ip")?.trim() || null;
}

const MINUTE = 60;
const HOUR = 3600;

/** The limits of each Better Auth operation; `subject` is the account email or user id when there is one. */
export function limitRules(path: string, ip: string | null, subject: string): LimitRule[] {
  const rules: (LimitRule | null)[] = [];
  const perIp = (name: string, max: number, windowSeconds: number) => (ip ? { key: `${name}:ip:${ip}`, max, windowSeconds } : null);
  const perSubject = (name: string, max: number, windowSeconds: number) => (subject ? { key: `${name}:subject:${subject}`, max, windowSeconds } : null);
  if (path === "/sign-in/email") {
    // Tight per email and address; looser per email alone, so a stranger cannot easily lock its owner out.
    rules.push(subject ? { key: `sign-in:pair:${subject}:${ip ?? ""}`, max: 8, windowSeconds: 15 * MINUTE } : null);
    rules.push(perSubject("sign-in", 30, 15 * MINUTE), perIp("sign-in", 40, 15 * MINUTE));
  } else if (path === "/sign-up/email") rules.push(perSubject("sign-up", 3, HOUR), perIp("sign-up", 5, HOUR));
  else if (path === "/request-password-reset") rules.push(perSubject("reset-request", 3, HOUR), perIp("reset-request", 10, HOUR));
  else if (path === "/send-verification-email") rules.push(perSubject("verify-send", 3, HOUR), perIp("verify-send", 3, HOUR));
  else if (path === "/verify-email") rules.push(perIp("verify", 20, 15 * MINUTE));
  else if (path === "/reset-password") rules.push(perIp("reset", 10, 15 * MINUTE));
  else if (path === "/change-password") rules.push(perSubject("change-password", 5, 15 * MINUTE), perIp("change-password", 10, 15 * MINUTE));
  return rules.filter((rule): rule is LimitRule => rule !== null);
}
