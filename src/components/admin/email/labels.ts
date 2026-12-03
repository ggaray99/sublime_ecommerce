import type { EmailCategory, EmailStatus } from "../../../server/email/log.ts";

/** Words of the send log (/admin/emails). */
export const EMAIL_STATUS_VIEW: Record<EmailStatus, { label: string; tone: "neutral" | "info" | "success" | "warning" | "critical" }> = {
  pending: { label: "En espera", tone: "info" },
  sending: { label: "Enviando", tone: "info" },
  sent: { label: "Enviado", tone: "success" },
  simulated: { label: "Simulado (no se envió)", tone: "neutral" },
  failed: { label: "Falló", tone: "critical" },
  skipped: { label: "No se envió", tone: "neutral" },
  expired: { label: "Venció sin enviarse", tone: "warning" },
};

export const EMAIL_CATEGORY_LABEL: Record<EmailCategory, string> = { account: "Cuenta", transactional: "Pedido o encargo", marketing: "Comercial" };

const KIND_LABEL: Record<string, string> = {
  "account.welcome": "Bienvenida",
  "account.verify": "Confirmar email",
  "account.reset": "Recuperar contraseña",
  "account.password_changed": "Cambio de contraseña",
  "order.received": "Pedido recibido",
  "order.paid": "Pago confirmado",
  "order.review": "Pago en revisión",
  "order.preparing": "En preparación",
  "order.ready": "Listo para retirar",
  "order.shipped": "Despachado",
  "order.tracking_updated": "Seguimiento actualizado",
  "order.fulfilled": "Entregado",
  "order.cancelled": "Pedido cancelado",
  "order.refunded": "Reembolso",
  "payment.pending": "Pago pendiente",
  "payment.rejected": "Pago rechazado",
  "request.received": "Encargo recibido",
  "request.quoted": "Presupuesto disponible",
  "request.accepted": "Presupuesto aceptado",
  "request.declined": "Presupuesto rechazado",
  "request.payment": "Pago de encargo",
  "request.production": "Encargo en producción",
  "request.finished": "Encargo terminado",
  "request.delivered": "Encargo entregado",
  "request.cancelled": "Encargo cancelado",
  "request.converted": "Encargo pasado a pedido",
  "marketing.announcement": "Novedad u oferta",
};

export const emailKindLabel = (kind: string) => KIND_LABEL[kind] ?? kind;

/** The order or request a message is about, when it is about one. */
export function emailSubjectLink(data: Record<string, unknown>): string | null {
  if (typeof data.orderId === "string") return `/admin/pedidos/${data.orderId}`;
  if (typeof data.requestId === "string") return `/admin/encargos/${data.requestId}`;
  return null;
}
