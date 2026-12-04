"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { formValues, requireAdmin, type AdminFormState } from "@/server/admin/guard";
import { CustomRequestError } from "@/server/custom-requests/repository";
import { getCustomRequestRepository } from "@/server/custom-requests/session";
import { parseConversionForm, parsePaymentForm, parseQuoteResponse } from "@/server/custom-requests/validation";

function changed(id: string) {
  revalidatePath("/admin/encargos");
  revalidatePath(`/admin/encargos/${id}`);
  revalidatePath(`/encargo/${id}`);
  // A converted request's order shows its payments and steps.
  revalidatePath("/admin/pedidos", "layout");
}

/** A business rule that did not allow the change: shown on the form, with the page refreshed to the current data. */
function refused(error: unknown, id: string, values: Record<string, string>): AdminFormState {
  if (!(error instanceof CustomRequestError)) throw error;
  changed(id);
  return { error: error.message, values };
}

const quoteVersion = (values: Record<string, string>) => (/^\d{1,6}$/.test(values.quoteVersion ?? "") ? Number(values.quoteVersion) : null);

export async function sendQuoteAction(_state: AdminFormState, form: FormData): Promise<AdminFormState> {
  const admin = await requireAdmin();
  const values = formValues(form);
  const id = values.requestId ?? "";
  const version = quoteVersion(values);
  if (version === null) return { error: "Recargá la página e intentá de nuevo.", values };
  const parsed = parseQuoteResponse(values);
  if (!parsed.ok) return { fields: parsed.errors, values };
  try {
    await getCustomRequestRepository().sendQuote(admin.email, id, parsed.value, version);
  } catch (error) {
    return refused(error, id, values);
  }
  changed(id);
  return { ok: "Presupuesto publicado en la página del encargo. El aviso por email sale solo si el envío de emails está configurado (ver Emails); si no, copiá el enlace privado y mandáselo al cliente.", values };
}

const INTENTS = {
  accept: "Aceptación registrada.",
  decline: "Rechazo registrado.",
  produce: "Encargo en producción.",
  finish: "Encargo terminado.",
  deliver: "Encargo entregado.",
  cancel: "Encargo cancelado.",
} as const;

const NOTE_REQUIRED: Partial<Record<keyof typeof INTENTS, string>> = {
  accept: "Contá cómo aceptó el cliente.",
  decline: "Contá cómo rechazó el cliente.",
  cancel: "Contá por qué se cancela.",
};

export async function requestAction(_state: AdminFormState, form: FormData): Promise<AdminFormState> {
  const admin = await requireAdmin();
  const values = formValues(form);
  const id = values.requestId ?? "";
  const intent = values.intent as keyof typeof INTENTS;
  const note = (values.note ?? "").trim().slice(0, 500);
  if (!Object.hasOwn(INTENTS, intent)) return { error: "Acción desconocida." };
  const required = NOTE_REQUIRED[intent];
  if (required && !note) return { fields: { note: required }, values };
  const repo = getCustomRequestRepository();
  try {
    if (intent === "accept" || intent === "decline") {
      const version = quoteVersion(values);
      if (version === null) return { error: "Recargá la página e intentá de nuevo.", values };
      const recorded = intent === "accept" ? "Aceptación registrada por Sublime" : "Rechazo registrado por Sublime";
      await repo.decide(id, intent, admin.email, version, `${recorded}: ${note}`);
    } else if (intent === "produce") await repo.startProduction(admin.email, id, note);
    else if (intent === "finish") await repo.markFinished(admin.email, id, note);
    else if (intent === "deliver") await repo.markDelivered(admin.email, id, note);
    else await repo.cancel(admin.email, id, note);
  } catch (error) {
    return refused(error, id, values);
  }
  changed(id);
  return { ok: INTENTS[intent] };
}

export async function recordPaymentAction(_state: AdminFormState, form: FormData): Promise<AdminFormState> {
  const admin = await requireAdmin();
  const values = formValues(form);
  const id = values.requestId ?? "";
  const parsed = parsePaymentForm(values);
  if (!parsed.ok) return { error: parsed.errors.form, fields: parsed.errors, values };
  let duplicate: boolean;
  try {
    ({ duplicate } = await getCustomRequestRepository().recordPayment(admin.email, id, parsed.value));
  } catch (error) {
    return refused(error, id, values);
  }
  changed(id);
  return { ok: duplicate ? "Ese pago ya estaba registrado: no se cargó de nuevo." : "Pago registrado." };
}

/** "Convertir en pedido": once per request; a repeat opens the order already created. */
export async function convertRequestAction(_state: AdminFormState, form: FormData): Promise<AdminFormState> {
  const admin = await requireAdmin();
  const values = formValues(form);
  const id = values.requestId ?? "";
  const parsed = parseConversionForm(values);
  if (!parsed.ok) return { error: parsed.errors.form, fields: parsed.errors, values };
  let orderId: string;
  try {
    ({ orderId } = await getCustomRequestRepository().convertToOrder(admin.email, id, parsed.value));
  } catch (error) {
    return refused(error, id, values);
  }
  changed(id);
  redirect(`/admin/pedidos/${orderId}`);
}
