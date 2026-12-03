/**
 * Email configuration from the environment (docs/emails.md). Real sending needs
 * every setting; anything missing means "held": messages wait in the send log,
 * and nothing is sent or marked as sent.
 */
import { isProductionEnv } from "../env.ts";

export type EmailMode =
  /** No provider (the default) or incomplete configuration: messages wait. */
  | "held"
  /** EMAIL_PROVIDER=log: for testing, messages end as "simulated". */
  | "log"
  | "resend";

export type EmailConfig = {
  mode: EmailMode;
  /** Why messages are held, naming the missing variables (never their values). */
  reason: string;
  apiKey: string;
  from: string;
  marketingFrom: string;
  replyTo: string;
  /** Public address of this deployment, without the trailing slash. */
  baseUrl: string;
  production: boolean;
  /** Outside production, the only recipients of real email: addresses or "@domain". */
  allowlist: string[];
  /** How long a message may wait before it is too old to send by itself. */
  maxAgeHours: number;
};

export const DEFAULT_MAX_AGE_HOURS = 48;

export function parseEmailConfig(env: Record<string, string | undefined> = process.env): EmailConfig {
  const read = (name: string) => (env[name] ?? "").trim();
  const production = isProductionEnv(env as NodeJS.ProcessEnv);
  const age = Number(read("EMAIL_MAX_AGE_HOURS"));
  const base: Omit<EmailConfig, "mode" | "reason"> = {
    apiKey: read("RESEND_API_KEY"),
    from: read("EMAIL_FROM"),
    marketingFrom: read("EMAIL_MARKETING_FROM") || read("EMAIL_FROM"),
    replyTo: read("EMAIL_REPLY_TO"),
    // Account links only work from the sign-in origin, so it wins over SITE_URL.
    baseUrl: (read("BETTER_AUTH_URL") || read("SITE_URL")).replace(/\/+$/, ""),
    production,
    allowlist: read("EMAIL_ALLOWLIST")
      .split(",")
      .map((entry) => entry.trim().toLowerCase())
      .filter((entry) => entry.includes("@")),
    maxAgeHours: Number.isFinite(age) && age > 0 && age <= 24 * 30 ? age : DEFAULT_MAX_AGE_HOURS,
  };
  const held = (reason: string): EmailConfig => ({ ...base, mode: "held", reason });
  const provider = read("EMAIL_PROVIDER").toLowerCase();
  if (!provider) return held("No hay proveedor de email configurado (EMAIL_PROVIDER).");
  if (provider !== "log" && provider !== "resend") return held("EMAIL_PROVIDER solo admite «log» o «resend».");
  if (!base.baseUrl) return held("Falta BETTER_AUTH_URL: sin la dirección pública no se arman los enlaces.");
  if (provider === "log") return { ...base, mode: "log", reason: "" };
  const missing = ["RESEND_API_KEY", "EMAIL_FROM", ...(production ? [] : ["EMAIL_ALLOWLIST"])].filter((name) =>
    name === "EMAIL_ALLOWLIST" ? !base.allowlist.length : !read(name),
  );
  if (missing.length) return held(`Falta configurar ${missing.join(", ")}.`);
  if (production && read("SUBLIME_EMAIL_IN_PRODUCTION") !== "enabled") {
    return held("En producción el envío real necesita SUBLIME_EMAIL_IN_PRODUCTION=enabled.");
  }
  return { ...base, mode: "resend", reason: "" };
}

/** Outside production a real email only reaches addresses someone listed on purpose. */
export function recipientAllowed(config: EmailConfig, recipient: string): boolean {
  if (config.production) return true;
  const address = recipient.trim().toLowerCase();
  const domain = address.slice(address.lastIndexOf("@"));
  return config.allowlist.some((entry) => (entry.startsWith("@") ? entry === domain : entry === address));
}
