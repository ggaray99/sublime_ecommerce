/** The email service wired to this deployment's database and environment. */
import { getSql } from "../db/client.ts";
import { parseEmailConfig } from "./config.ts";
import { createEmailService, type EmailService } from "./service.ts";
import { createTransport } from "./transport.ts";

export function getEmailService(): EmailService {
  const config = parseEmailConfig();
  return createEmailService({ sql: getSql(), config, transport: createTransport(config) });
}

/**
 * Whether a person can be promised an email: a real provider is configured.
 * (In a test environment only allowlisted addresses receive it.)
 */
export const emailDeliveryEnabled = (): boolean => parseEmailConfig().mode === "resend";
