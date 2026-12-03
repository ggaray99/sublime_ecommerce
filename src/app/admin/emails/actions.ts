"use server";

import { createHash } from "node:crypto";
import { revalidatePath } from "next/cache";
import { formValues, requireAdmin, requireOwner, type AdminFormState } from "@/server/admin/guard";
import { getEmailService } from "@/server/email/session";
import { announcement } from "@/server/email/templates";
import { parseAnnouncement, type Announcement } from "@/server/marketing/announcement";
import { getMarketingRepository } from "@/server/marketing/session";

export type AnnouncementState = AdminFormState & { preview?: { subject: string; text: string; recipients: number; digest: string } };

export async function retryEmailAction(form: FormData): Promise<void> {
  const admin = await requireAdmin();
  const service = getEmailService();
  await service.log.retry(admin.email, String(form.get("id") ?? ""), service.config.maxAgeHours);
  revalidatePath("/admin/emails");
}

const digestOf = (value: Announcement) => createHash("sha256").update(JSON.stringify([value.subject, value.body, value.linkUrl])).digest("base64url");

/** Marketing goes out only from here, only by an owner, and only after previewing exactly that text. */
export async function announcementAction(_state: AnnouncementState, form: FormData): Promise<AnnouncementState> {
  const admin = await requireOwner();
  const values = formValues(form);
  const parsed = parseAnnouncement(form);
  if (!parsed.ok) return { fields: parsed.errors, error: parsed.errors.id, values };
  const service = getEmailService();
  const marketing = getMarketingRepository();
  const digest = digestOf(parsed.value);
  const preview = async (error?: string): Promise<AnnouncementState> => ({
    error,
    values,
    preview: {
      subject: parsed.value.subject,
      text: announcement({ ...parsed.value, unsubscribeUrl: `${service.config.baseUrl}/baja` }).text,
      recipients: (await marketing.audienceCounts()).recipients,
      digest,
    },
  });
  if (values.intent !== "send") return preview();
  if (values.previewed !== digest) return preview("Cambiaste el mensaje: revisá la vista previa antes de enviarlo.");
  if (values.confirm !== "on") return preview("Marcá la casilla para confirmar el envío.");
  if (service.config.mode === "held") return preview(`No se puede enviar todavía. ${service.config.reason}`);
  const result = await marketing.createAnnouncement(admin.email, parsed.value);
  revalidatePath("/admin/emails");
  if (result.duplicate) return { ok: "Ese anuncio ya se había confirmado: no se volvió a enviar." };
  return { ok: `Anuncio en la cola para ${result.queued} ${result.queued === 1 ? "persona" : "personas"}. Se envía en los próximos minutos: seguilo en Emails.` };
}
