/** The account emails (6.1) as Better Auth asks for them (src/server/auth/options.ts). */
import type { EmailService, Recipient } from "./service.ts";
import { accountReset, accountVerify } from "./templates.ts";

export type AccountEmails = {
  welcome(user: Recipient): Promise<void>;
  verification(user: Recipient, token: string): Promise<void>;
  passwordReset(user: Recipient, token: string): Promise<void>;
  passwordChanged(user: Recipient): Promise<void>;
};

export function createAccountEmails(service: EmailService): AccountEmails {
  const url = (path: string, token: string) => `${service.config.baseUrl}${path}?token=${encodeURIComponent(token)}`;
  /** Registering or changing a password never fails because of its email. */
  const safely = async (kind: "account.welcome" | "account.password_changed", user: Recipient) => {
    try {
      await service.queueAccount(kind, user);
    } catch {
      console.warn(`[email] no se pudo registrar ${kind}`);
    }
  };
  return {
    welcome: (user) => safely("account.welcome", user),
    verification: (user, token) => service.sendOneTimeLink("account.verify", user, accountVerify(user.name, url("/verificar-email", token))),
    passwordReset: (user, token) => service.sendOneTimeLink("account.reset", user, accountReset(user.name, url("/restablecer", token))),
    passwordChanged: (user) => safely("account.password_changed", user),
  };
}
