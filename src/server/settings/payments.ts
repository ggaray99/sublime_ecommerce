/**
 * Payment methods edited from /admin/ajustes (store_settings key 'payments').
 * Pure rules shared by the checkout (browser preview and server) and the admin.
 * Nothing is ever filled in for the shop: unconfigured methods are not offered.
 */
import type { QueryFn } from "../db/client.ts";

export type TransferSettings = { enabled: boolean; holder: string; bank: string; cbu: string; alias: string; cuit: string; notes: string };

export type PaymentSettings = {
  /** Only offered when Mercado Pago is also connected. */
  mercadoPago: { enabled: boolean };
  transfer: TransferSettings;
  /** Paid in person, so only offered with pickup. */
  cash: { enabled: boolean };
  /** Ordering without online payment and arranging it with the shop; only while Mercado Pago is not offered. */
  coordinate: { enabled: boolean };
  /** How long a new order holds its stock, per payment choice. */
  reservation: { onlineMinutes: number; transferHours: number; cashHours: number; coordinateHours: number };
};

export const DEFAULT_PAYMENT_SETTINGS: PaymentSettings = {
  mercadoPago: { enabled: true },
  transfer: { enabled: false, holder: "", bank: "", cbu: "", alias: "", cuit: "", notes: "" },
  cash: { enabled: false },
  coordinate: { enabled: true },
  reservation: { onlineMinutes: 15, transferHours: 48, cashHours: 48, coordinateHours: 48 },
};

export const ONLINE_MINUTES = { min: 15, max: 1440 };
export const OFFLINE_HOURS = { min: 1, max: 168 };

/** Complete enough to send money to: a holder and where to send it. */
export const transferReady = (settings: Pick<PaymentSettings, "transfer">) =>
  settings.transfer.enabled && Boolean(settings.transfer.holder) && Boolean(settings.transfer.cbu || settings.transfer.alias);

export type PaymentOffer = { online: boolean; coordinate: boolean; transfer: boolean; cash: boolean };

export function paymentOffer(settings: PaymentSettings, context: { onlineConnected: boolean; pickupOffered: boolean }): PaymentOffer {
  const online = settings.mercadoPago.enabled && context.onlineConnected;
  return {
    online,
    coordinate: !online && settings.coordinate.enabled,
    transfer: transferReady(settings),
    cash: settings.cash.enabled && context.pickupOffered,
  };
}

export type PaymentKind = "online" | "coordinate" | "transfer" | "cash";
/** What an order stores: "any" is Mercado Pago, or arranging the payment when it is not offered. */
export type PaymentChoice = { kind: PaymentKind; preference: "any" | "transfer" | "cash" };

/** The choices for a delivery method, in the order the checkout shows them. */
export function paymentChoices(offer: PaymentOffer, delivery: "pickup" | "shipping"): PaymentChoice[] {
  const choices: (PaymentChoice | false)[] = [
    offer.online && { kind: "online", preference: "any" },
    offer.coordinate && { kind: "coordinate", preference: "any" },
    offer.transfer && { kind: "transfer", preference: "transfer" },
    offer.cash && delivery === "pickup" && { kind: "cash", preference: "cash" },
  ];
  return choices.filter((choice): choice is PaymentChoice => Boolean(choice));
}

export function reservationMinutes(settings: PaymentSettings, kind: PaymentKind): number {
  const { onlineMinutes, transferHours, cashHours, coordinateHours } = settings.reservation;
  if (kind === "online") return onlineMinutes;
  return 60 * (kind === "transfer" ? transferHours : kind === "cash" ? cashHours : coordinateHours);
}

/** "15 minutos", "1 hora", "48 horas". */
export function durationLabel(minutes: number): string {
  if (minutes >= 60 && minutes % 60 === 0) return `${minutes / 60} ${minutes === 60 ? "hora" : "horas"}`;
  return `${minutes} minutos`;
}

/** Only the data that was loaded, in a fixed order. */
export function transferRows(transfer: TransferSettings): [string, string][] {
  const rows: [string, string][] = [
    ["Titular", transfer.holder],
    ["Banco", transfer.bank],
    ["CBU/CVU", transfer.cbu],
    ["Alias", transfer.alias],
    ["CUIT", transfer.cuit],
  ];
  return rows.filter(([, value]) => value);
}

/** "20-12345678-6" when the 11 digits and their check digit are right; null otherwise. */
export function formatCuit(value: string): string | null {
  const digits = value.replace(/[\s.-]/g, "");
  if (!/^\d{11}$/.test(digits)) return null;
  const sum = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2].reduce((total, weight, index) => total + weight * Number(digits[index]), 0);
  const check = (11 - (sum % 11)) % 11;
  return check < 10 && check === Number(digits[10]) ? `${digits.slice(0, 2)}-${digits.slice(2, 10)}-${digits[10]}` : null;
}

type Data = Record<string, unknown>;
const text = (data: Data, key: string) => (typeof data[key] === "string" ? (data[key] as string).replace(/\r\n?/g, "\n").trim() : "");
const flag = (data: Data, key: string) => data[key] === true || data[key] === "on" || data[key] === "true";

export function parsePaymentSettings(data: Data): { ok: true; value: PaymentSettings } | { ok: false; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const transfer: TransferSettings = {
    enabled: flag(data, "transferEnabled"),
    holder: text(data, "holder"),
    bank: text(data, "bank"),
    cbu: text(data, "cbu").replace(/[\s-]/g, ""),
    alias: text(data, "alias"),
    cuit: text(data, "cuit"),
    notes: text(data, "transferNotes"),
  };
  if (transfer.holder.length > 120) errors.holder = "Hasta 120 caracteres.";
  if (transfer.bank.length > 80) errors.bank = "Hasta 80 caracteres.";
  if (transfer.cbu && !/^\d{22}$/.test(transfer.cbu)) errors.cbu = "El CBU o CVU tiene 22 números.";
  if (transfer.alias && !/^[A-Za-z0-9.-]{6,20}$/.test(transfer.alias)) errors.alias = "El alias tiene de 6 a 20 letras, números, puntos o guiones.";
  if (transfer.cuit) {
    const cuit = formatCuit(transfer.cuit);
    if (cuit) transfer.cuit = cuit;
    else errors.cuit = "Revisá el CUIT: 11 números con su dígito verificador.";
  }
  if (transfer.notes.length > 500) errors.transferNotes = "Hasta 500 caracteres.";
  if (transfer.enabled) {
    if (!transfer.holder) errors.holder = "Indicá el titular de la cuenta.";
    if (!transfer.cbu && !transfer.alias) errors.cbu ??= "Cargá el CBU/CVU o el alias.";
  }

  const whole = (key: keyof PaymentSettings["reservation"], range: { min: number; max: number }, unit: string) => {
    const raw = text(data, key);
    const value = raw ? Number(raw) : DEFAULT_PAYMENT_SETTINGS.reservation[key];
    if (!Number.isInteger(value) || value < range.min || value > range.max) errors[key] = `De ${range.min} a ${range.max} ${unit}.`;
    return value;
  };
  const reservation = {
    onlineMinutes: whole("onlineMinutes", ONLINE_MINUTES, "minutos"),
    transferHours: whole("transferHours", OFFLINE_HOURS, "horas"),
    cashHours: whole("cashHours", OFFLINE_HOURS, "horas"),
    coordinateHours: whole("coordinateHours", OFFLINE_HOURS, "horas"),
  };

  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    value: {
      mercadoPago: { enabled: flag(data, "mercadoPagoEnabled") },
      transfer,
      cash: { enabled: flag(data, "cashEnabled") },
      coordinate: { enabled: flag(data, "coordinateEnabled") },
      reservation,
    },
  };
}

const merge = (saved: Partial<PaymentSettings> | undefined): PaymentSettings => ({
  mercadoPago: { ...DEFAULT_PAYMENT_SETTINGS.mercadoPago, ...saved?.mercadoPago },
  transfer: { ...DEFAULT_PAYMENT_SETTINGS.transfer, ...saved?.transfer },
  cash: { ...DEFAULT_PAYMENT_SETTINGS.cash, ...saved?.cash },
  coordinate: { ...DEFAULT_PAYMENT_SETTINGS.coordinate, ...saved?.coordinate },
  reservation: { ...DEFAULT_PAYMENT_SETTINGS.reservation, ...saved?.reservation },
});

export function createPaymentSettingsRepository(sql: QueryFn) {
  return {
    async get(): Promise<PaymentSettings> {
      const [row] = (await sql.query("SELECT value FROM store_settings WHERE key = 'payments'")) as { value: Partial<PaymentSettings> }[];
      return merge(row?.value);
    },

    async save(actor: { authUserId: string; email: string }, settings: PaymentSettings): Promise<void> {
      await sql.query(
        `WITH saved AS (
           INSERT INTO store_settings (key, value, updated_by) VALUES ('payments', $1::jsonb, $2)
           ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()
           RETURNING key
         )
         INSERT INTO audit_logs (actor_auth_user_id, actor_email, action, entity, entity_id, changes)
         SELECT $3, $2, 'settings.payments', 'settings', key, $1::jsonb FROM saved`,
        [JSON.stringify(settings), actor.email, actor.authUserId],
      );
    },
  };
}
