/** The fields of a manual payment confirmation, shared by the dialog and manual-payment.ts. */
export const MANUAL_PAYMENT_METHODS = [
  { value: "transfer", label: "Transferencia bancaria" },
  { value: "cash", label: "Efectivo" },
  { value: "card", label: "Tarjeta" },
  { value: "mercadopago", label: "Mercado Pago (fuera del checkout)" },
  { value: "other", label: "Otro" },
] as const;

/** Both fit in order_events.note (500) together with the longest late-payment prefix. */
export const REFERENCE_MAX = 80;
export const JUSTIFICATION_MAX = 240;
