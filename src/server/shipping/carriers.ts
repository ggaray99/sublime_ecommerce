/**
 * The carriers the shop uses (store_settings key 'carriers'), each with the
 * official tracking address the admin pasted, if any. A link is only ever built
 * from that template; free text carriers stay allowed at dispatch.
 */
import type { QueryFn } from "../db/client.ts";
import { CARRIER_MAX, isTrackingUrl, TRACKING_URL_MAX } from "../orders/lifecycle-fields.ts";

export type Carrier = { name: string; urlTemplate: string };

export const MAX_CARRIERS = 8;
export const CODE_MARK = "{codigo}";

type Data = Record<string, unknown>;
const text = (data: Data, key: string) => (typeof data[key] === "string" ? (data[key] as string).replace(/\s+/g, " ").trim() : "");
const nameKey = (name: string) => name.replace(/\s+/g, " ").trim().toLowerCase();

export function parseCarriers(data: Data): { ok: true; value: Carrier[] } | { ok: false; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const carriers: Carrier[] = [];
  const seen = new Set<string>();
  for (let row = 1; row <= MAX_CARRIERS; row++) {
    const name = text(data, `name${row}`);
    const urlTemplate = text(data, `template${row}`);
    if (!name && !urlTemplate) continue;
    if (!name) errors[`name${row}`] = "Poné el nombre de la empresa o borrá el enlace.";
    else if (name.length > CARRIER_MAX) errors[`name${row}`] = `Hasta ${CARRIER_MAX} caracteres.`;
    else if (seen.has(nameKey(name))) errors[`name${row}`] = "Esa empresa ya está en la lista.";
    if (name) seen.add(nameKey(name));
    if (urlTemplate && (!urlTemplate.includes(CODE_MARK) || urlTemplate.length > TRACKING_URL_MAX || !isTrackingUrl(urlTemplate.replaceAll(CODE_MARK, "X")))) {
      errors[`template${row}`] = `Pegá el enlace https:// de la empresa con ${CODE_MARK} donde va el código.`;
    }
    carriers.push({ name, urlTemplate });
  }
  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, value: carriers };
}

/** The tracking link of a configured carrier for this code, or "" (unknown carrier, no template, no code). */
export function trackingUrlFor(carriers: readonly Carrier[], name: string, code: string): string {
  const carrier = carriers.find((candidate) => nameKey(candidate.name) === nameKey(name));
  const value = code.replace(/\s+/g, " ").trim();
  if (!carrier?.urlTemplate || !value) return "";
  const url = carrier.urlTemplate.replaceAll(CODE_MARK, encodeURIComponent(value));
  return isTrackingUrl(url) ? url : "";
}

export function createCarrierRepository(sql: QueryFn) {
  return {
    async list(): Promise<Carrier[]> {
      const [row] = (await sql.query("SELECT value FROM store_settings WHERE key = 'carriers'")) as { value: { carriers?: Carrier[] } }[];
      return row?.value.carriers ?? [];
    },

    async save(actor: { authUserId: string; email: string }, carriers: Carrier[]): Promise<void> {
      await sql.query(
        `WITH saved AS (
           INSERT INTO store_settings (key, value, updated_by) VALUES ('carriers', $1::jsonb, $2)
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()
           RETURNING key
         )
         INSERT INTO audit_logs (actor_auth_user_id, actor_email, action, entity, entity_id, changes)
         SELECT $3, $2, 'shipping.carriers', 'shipping', key, $1::jsonb FROM saved`,
        [JSON.stringify({ carriers }), actor.email, actor.authUserId],
      );
    },
  };
}
