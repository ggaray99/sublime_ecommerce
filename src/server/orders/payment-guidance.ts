/**
 * How a pending order gets paid, for the order page and the confirmation email.
 * It states only what is configured and what the system really does.
 */
import { contactItems, type ContactSettings } from "../settings/contact.ts";
import { transferReady, transferRows, type PaymentSettings } from "../settings/payments.ts";
import { pickupOffered, type PickupSettings } from "../shipping/rules.ts";

export type PaymentGuidance = {
  kind: "online" | "transfer" | "cash" | "coordinate";
  text: string;
  rows: [string, string][];
  /** The shop's own notes for transfers. */
  notes: string;
  /** Published ways to reach the shop ("WhatsApp: +54…"). */
  contacts: string[];
};

const CHANNELS = new Set(["WhatsApp", "Email", "Teléfono"]);

export function paymentGuidance(input: {
  preference: "any" | "transfer" | "cash";
  /** The "Pagar con Mercado Pago" button is available for this order. */
  online: boolean;
  settings: PaymentSettings;
  pickup: PickupSettings;
  contact: ContactSettings;
}): PaymentGuidance {
  const contacts = contactItems(input.contact)
    .filter((item) => CHANNELS.has(item.label))
    .map((item) => `${item.label}: ${item.value}`);
  const base = { rows: [] as [string, string][], notes: "", contacts };
  if (input.preference === "any" && input.online) {
    return { ...base, kind: "online", text: "El pago se hace con Mercado Pago desde la página del pedido." };
  }
  if (input.preference === "transfer" && transferReady(input.settings)) {
    return {
      ...base,
      kind: "transfer",
      text: "Transferí el total antes de que venza la reserva y mandá el comprobante. El pedido se confirma cuando la tienda registra el pago.",
      rows: transferRows(input.settings.transfer),
      notes: input.settings.transfer.notes,
    };
  }
  if (input.preference === "cash" && pickupOffered(input.pickup)) {
    const rows: [string, string][] = [["Dirección", input.pickup.address]];
    if (input.pickup.hours) rows.push(["Horario", input.pickup.hours]);
    return { ...base, kind: "cash", text: "Pagás en efectivo al retirar, antes de que venza la reserva.", rows };
  }
  return {
    ...base,
    kind: "coordinate",
    text: contacts.length
      ? "El pago de este pedido se acuerda con la tienda: comunicate antes de que venza la reserva."
      : "El pago de este pedido se acuerda directamente con la tienda, con el teléfono y el email que dejaste.",
  };
}
