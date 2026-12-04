/**
 * Legal data of the business edited from /admin/ajustes (store_settings key
 * 'business'). Empty fields are never shown and never filled in. Contact
 * channels live in contact.ts.
 */
import type { QueryFn } from "../db/client.ts";
import { formatCuit } from "./payments.ts";

export const IVA_CONDITIONS = [
  { value: "responsable_inscripto", label: "IVA Responsable Inscripto" },
  { value: "monotributo", label: "Responsable Monotributo" },
  { value: "exento", label: "IVA Exento" },
] as const;

export type BusinessData = { legalName: string; cuit: string; ivaCondition: string; address: string };

export const DEFAULT_BUSINESS: BusinessData = { legalName: "", cuit: "", ivaCondition: "", address: "" };

export const isValidCuit = (value: string) => formatCuit(value) !== null;

type Data = Record<string, unknown>;
const text = (data: Data, key: string) => (typeof data[key] === "string" ? (data[key] as string).trim() : "");

export function parseBusiness(data: Data): { ok: true; value: BusinessData } | { ok: false; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const legalName = text(data, "legalName");
  if (legalName.length > 160) errors.legalName = "Hasta 160 caracteres.";
  const rawCuit = text(data, "cuit");
  const cuit = rawCuit ? formatCuit(rawCuit) : "";
  if (cuit === null) errors.cuit = "Revisá el CUIT: 11 números con su dígito verificador.";
  const ivaCondition = text(data, "ivaCondition");
  if (ivaCondition && !IVA_CONDITIONS.some((option) => option.value === ivaCondition)) errors.ivaCondition = "Elegí una condición de la lista.";
  const address = text(data, "address");
  if (address.length > 200) errors.address = "Hasta 200 caracteres.";
  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, value: { legalName, cuit: cuit ?? "", ivaCondition, address } };
}

export function businessRows(data: BusinessData): [string, string][] {
  const rows: [string, string][] = [
    ["Razón social", data.legalName],
    ["CUIT", data.cuit],
    ["Condición frente al IVA", IVA_CONDITIONS.find((option) => option.value === data.ivaCondition)?.label ?? ""],
    ["Domicilio comercial", data.address],
  ];
  return rows.filter(([, value]) => value);
}

export function createBusinessRepository(sql: QueryFn) {
  return {
    async get(): Promise<BusinessData> {
      const [row] = (await sql.query("SELECT value FROM store_settings WHERE key = 'business'")) as { value: Partial<BusinessData> }[];
      return { ...DEFAULT_BUSINESS, ...(row?.value ?? {}) };
    },

    async save(actor: { authUserId: string; email: string }, data: BusinessData): Promise<void> {
      await sql.query(
        `WITH saved AS (
           INSERT INTO store_settings (key, value, updated_by) VALUES ('business', $1::jsonb, $2)
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()
           RETURNING key
         )
         INSERT INTO audit_logs (actor_auth_user_id, actor_email, action, entity, entity_id, changes)
         SELECT $3, $2, 'settings.business', 'settings', key, $1::jsonb FROM saved`,
        [JSON.stringify(data), actor.email, actor.authUserId],
      );
    },
  };
}
