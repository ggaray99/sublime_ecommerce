/** The email step of the minute cron (src/app/api/internal/outbox). Never breaks the rest of the run. */
import { pruneRateLimits } from "../auth/rate-limit.ts";
import { getSql } from "../db/client.ts";
import { getEmailService } from "./session.ts";
import type { RunSummary } from "./service.ts";

export async function runScheduledEmails(): Promise<RunSummary | { error: true }> {
  try {
    await pruneRateLimits(getSql());
    return await getEmailService().run();
  } catch (error) {
    console.error("[email] la corrida programada falló", error instanceof Error ? error.message : "unknown error");
    return { error: true };
  }
}
