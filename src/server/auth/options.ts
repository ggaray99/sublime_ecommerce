/**
 * The Better Auth configuration, apart from Next so it is tested against the real
 * schema (tests/auth-account.test.mjs). server.ts adds the cookies plugin.
 */
import type { BetterAuthOptions } from "better-auth";
import { APIError, createAuthMiddleware, getSessionFromCtx } from "better-auth/api";
import type { AccountEmails } from "../email/account.ts";
import { clientIp, limitRules, type RateLimiter } from "./rate-limit.ts";

/** Maps Better Auth's models to the snake_case tables of db/migrations/0011_auth.sql. */
const TIMESTAMPS = { createdAt: "created_at", updatedAt: "updated_at" } as const;

export const RESET_LINK_SECONDS = 60 * 60;
export const VERIFY_LINK_SECONDS = 24 * 60 * 60;

type Dependencies = {
  database: BetterAuthOptions["database"];
  secret: string | undefined;
  baseURL: string | undefined;
  emails: AccountEmails;
  limiter: RateLimiter;
  /** Runs email sending after the response, so its duration reveals nothing. */
  background?: (task: Promise<unknown>) => void;
};

export function buildAuthOptions({ database, secret, baseURL, emails, limiter, background }: Dependencies) {
  return {
    database,
    secret,
    // Public URL of this deployment (https://sublime.consulte.app); cookies and redirects use it.
    baseURL,
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 8,
      maxPasswordLength: 128,
      autoSignIn: true,
      // No requireEmailVerification: accounts that never verified keep signing in.
      resetPasswordTokenExpiresIn: RESET_LINK_SECONDS,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: ({ user, token }: { user: { id: string; email: string; name: string }; token: string }) => emails.passwordReset(user, token),
      onPasswordReset: ({ user }: { user: { id: string; email: string; name: string } }) => emails.passwordChanged(user),
    },
    emailVerification: {
      sendOnSignUp: true,
      autoSignInAfterVerification: false,
      expiresIn: VERIFY_LINK_SECONDS,
      sendVerificationEmail: ({ user, token }: { user: { id: string; email: string; name: string }; token: string }) => emails.verification(user, token),
    },
    databaseHooks: {
      user: { create: { after: async (user: { id: string; email: string; name: string }) => emails.welcome(user) } },
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        // Only operations with limits need the subject (and, for a password change, the session).
        const headers = ctx.headers ?? new Headers();
        if (!limitRules(ctx.path, "-", "-").length) return;
        const body = ctx.body as { email?: unknown } | undefined;
        const subject =
          ctx.path === "/change-password"
            ? ((await getSessionFromCtx(ctx))?.user.id ?? "")
            : typeof body?.email === "string"
              ? body.email.trim().toLowerCase()
              : "";
        if (!(await limiter.allow(limitRules(ctx.path, clientIp(headers), subject)))) {
          throw new APIError("TOO_MANY_REQUESTS", { code: "TOO_MANY_REQUESTS", message: "Too many requests" });
        }
      }),
      after: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== "/change-password") return;
        // A failed change returns an error, which carries no user.
        const user = (ctx.context.returned as { user?: { id: string; email: string; name: string } } | undefined)?.user;
        if (user) await emails.passwordChanged(user);
      }),
    },
    user: {
      modelName: "auth_users",
      fields: { emailVerified: "email_verified", ...TIMESTAMPS },
    },
    session: {
      // The signed session is also kept in a cookie for 5 minutes, so most page
      // views skip the session lookup. Signing out clears it at once; a session
      // revoked elsewhere stays usable up to those 5 minutes.
      cookieCache: { enabled: true, maxAge: 5 * 60 },
      modelName: "auth_sessions",
      fields: { userId: "user_id", expiresAt: "expires_at", ipAddress: "ip_address", userAgent: "user_agent", ...TIMESTAMPS },
    },
    account: {
      modelName: "auth_accounts",
      fields: {
        userId: "user_id",
        accountId: "account_id",
        providerId: "provider_id",
        accessToken: "access_token",
        refreshToken: "refresh_token",
        idToken: "id_token",
        accessTokenExpiresAt: "access_token_expires_at",
        refreshTokenExpiresAt: "refresh_token_expires_at",
        ...TIMESTAMPS,
      },
    },
    verification: {
      modelName: "auth_verifications",
      fields: { expiresAt: "expires_at", ...TIMESTAMPS },
      // Reset tokens are stored hashed: the database alone cannot be used to take an account.
      storeIdentifier: { default: "plain" as const, overrides: { "reset-password:": "hashed" as const } },
    },
    ...(background ? { advanced: { backgroundTasks: { handler: background } } } : {}),
  } satisfies BetterAuthOptions;
}
