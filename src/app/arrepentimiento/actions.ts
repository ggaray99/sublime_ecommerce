"use server";

import { headers } from "next/headers";
import { clientIp, createRateLimiter } from "@/server/auth/rate-limit";
import { getSql, hasDatabase } from "@/server/db/client";
import { parseWithdrawal, withdrawalLimitRules } from "@/server/orders/withdrawals";
import { getWithdrawalRepository } from "@/server/settings/session";

export type WithdrawalState = { code?: string; error?: string; fields?: Record<string, string | undefined>; values?: Record<string, string> };

/** Records a withdrawal request for staff. It never cancels, refunds or moves stock. */
export async function requestWithdrawalAction(_state: WithdrawalState, form: FormData): Promise<WithdrawalState> {
  const values = Object.fromEntries([...form.entries()].filter((entry): entry is [string, string] => typeof entry[1] === "string"));
  if (!hasDatabase()) return { error: "El formulario no está disponible en este sitio.", values };
  const parsed = parseWithdrawal(values);
  if (!parsed.ok) return { fields: parsed.errors, error: parsed.errors.form, values };
  try {
    const allowed = await createRateLimiter(getSql()).allow(withdrawalLimitRules(clientIp(await headers()), parsed.value.email));
    if (!allowed) return { error: "Recibimos varias solicitudes seguidas. Esperá un rato y probá de nuevo.", values };
    return await getWithdrawalRepository().create(parsed.value);
  } catch (error) {
    console.error("[withdrawal] could not record the request", error instanceof Error ? error.message : "unknown error");
    return { error: "No pudimos registrar la solicitud. Probá de nuevo en unos minutos.", values };
  }
}
