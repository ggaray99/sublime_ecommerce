/** Abuse limits of order placement (each order holds stock), on the persistent limiter of the account forms. */
import type { LimitRule } from "../auth/rate-limit.ts";

const HOUR = 3600;

/**
 * Tight per email and address; looser per address and per email alone. The
 * limiter stops at the first refusal, so one address hammering an email does not
 * spend that email's broader allowance.
 */
export function orderLimitRules(ip: string | null, email: string): LimitRule[] {
  return [
    { key: `order:pair:${email}:${ip ?? ""}`, max: 5, windowSeconds: HOUR },
    ...(ip ? [{ key: `order:ip:${ip}`, max: 15, windowSeconds: HOUR }] : []),
    { key: `order:email:${email}`, max: 15, windowSeconds: HOUR },
  ];
}
