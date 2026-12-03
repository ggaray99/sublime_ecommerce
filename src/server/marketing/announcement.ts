/** The announcement form of /admin/emails/anuncio: validated before the preview and again before sending. */
export const SUBJECT_MAX = 120;
export const BODY_MAX = 4000;
const LINK_MAX = 300;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type Announcement = { id: string; subject: string; body: string; linkUrl: string };
export type AnnouncementErrors = Partial<Record<keyof Announcement, string>>;
export type ParsedAnnouncement = { ok: true; value: Announcement } | { ok: false; errors: AnnouncementErrors };

type Reader = { get(name: string): unknown };

function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

export function parseAnnouncement(form: Reader): ParsedAnnouncement {
  const read = (name: string) => String(form.get(name) ?? "").replace(/\r\n/g, "\n").trim();
  const value: Announcement = { id: read("id"), subject: read("subject"), body: read("body"), linkUrl: read("linkUrl") };
  const errors: AnnouncementErrors = {};
  if (!UUID.test(value.id)) errors.id = "Volvé a cargar la página y empezá de nuevo.";
  if (!value.subject) errors.subject = "Escribí el asunto.";
  else if (value.subject.length > SUBJECT_MAX || /[\n\r]/.test(value.subject)) errors.subject = `El asunto va en una línea de hasta ${SUBJECT_MAX} caracteres.`;
  if (!value.body) errors.body = "Escribí el mensaje.";
  else if (value.body.length > BODY_MAX) errors.body = `Hasta ${BODY_MAX} caracteres.`;
  if (value.linkUrl && (value.linkUrl.length > LINK_MAX || !isHttpsUrl(value.linkUrl))) errors.linkUrl = "El enlace tiene que empezar con https://.";
  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, value };
}
