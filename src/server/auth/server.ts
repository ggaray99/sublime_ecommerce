import { betterAuth } from "better-auth";
import { nextCookies } from "better-auth/next-js";
import { headers } from "next/headers";
import { after } from "next/server";
import { cache } from "react";
import { getPool, getSql } from "../db/client.ts";
import { createAccountEmails } from "../email/account.ts";
import { getEmailService } from "../email/session.ts";
import { isAuthEnabled } from "./config.ts";
import { buildAuthOptions } from "./options.ts";
import { createRateLimiter } from "./rate-limit.ts";

/** Email goes out after the response, so a slow send never delays (or reveals) anything. */
function afterResponse(task: Promise<unknown>) {
  try {
    after(task);
  } catch {
    // Outside a request there is nothing to wait for.
  }
}

function createAuth() {
  return betterAuth({
    ...buildAuthOptions({
      database: getPool(),
      secret: process.env.BETTER_AUTH_SECRET,
      baseURL: process.env.BETTER_AUTH_URL,
      emails: createAccountEmails(getEmailService()),
      limiter: createRateLimiter(getSql()),
      background: afterResponse,
    }),
    // Lets Server Actions set and clear the session cookie. Must be the last plugin.
    plugins: [nextCookies()],
  });
}

type Auth = ReturnType<typeof createAuth>;

let instance: Auth | null = null;

/** Lazily created so builds and environments without auth never instantiate it. */
export function getAuth(): Auth {
  if (!isAuthEnabled()) throw new Error("Accounts are not enabled in this environment");
  instance ??= createAuth();
  return instance;
}

export type SessionUser = { id: string; email: string; name: string };

/**
 * Current signed-in user, or null (also null when auth is disabled). Memoized
 * per request: the layout and the page both ask without a second lookup.
 */
export const getSessionUser = cache(async function getSessionUser(): Promise<SessionUser | null> {
  if (!isAuthEnabled()) return null;
  const session = await getAuth().api.getSession({ headers: await headers() });
  const user = session?.user;
  if (!user?.id || !user.email) return null;
  return { id: user.id, email: user.email, name: user.name ?? "" };
});
