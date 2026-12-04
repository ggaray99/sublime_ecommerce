/**
 * Email texts, in Spanish (Argentina). Pure builders: facts in, subject and body
 * out. Never internal notes, justifications, references or customer free text.
 */
import { formatPrice } from "../../lib/format.ts";
import { renderEmail, type EmailBlock, type EmailContent } from "./layout.ts";

export type Composed = { subject: string; html: string; text: string };

const money = (minor: number) => formatPrice(minor / 100);

/** A short first name. Public forms accept any text here, so links and symbols never make it into an email. */
export function greeting(name: string): string {
  const first = name.trim().split(/\s+/)[0] ?? "";
  return /^[\p{L}'-]{1,30}$/u.test(first) ? `Hola ${first}:` : "Hola:";
}

export const argentinaDate = (value: Date) =>
  new Intl.DateTimeFormat("es-AR", { dateStyle: "short", timeStyle: "short", hourCycle: "h23", timeZone: "America/Argentina/Mendoza" }).format(value);

/** YYYY-MM-DD → DD/MM/YYYY. */
export const dayLabel = (day: string) => day.split("-").reverse().join("/");

const FOOTER = "Sublime · Este es un aviso automático sobre tu cuenta, tu pedido o tu encargo.";

function build(subject: string, name: string, blocks: EmailBlock[], extra: Partial<EmailContent> = {}): Composed {
  return { subject, ...renderEmail({ heading: subject, blocks: [{ text: greeting(name) }, ...blocks], footer: FOOTER, ...extra }) };
}

const link = (label: string, url: string): EmailBlock => ({ button: { label, url } });

// Account (6.1)

export const accountWelcome = (name: string, url: string) =>
  build("Bienvenido a Sublime", name, [
    { text: "Tu cuenta ya está creada. Desde «Mi cuenta» podés ver tus pedidos y encargos y guardar tus direcciones." },
    link("Ir a mi cuenta", url),
  ]);

export const accountVerify = (name: string, url: string) =>
  build("Confirmá tu email en Sublime", name, [
    { text: "Para confirmar que este email es tuyo, tocá el botón. El enlace vence en 24 horas." },
    link("Confirmar mi email", url),
    { note: "Si no creaste una cuenta en Sublime, ignorá este mensaje." },
  ]);

export const accountReset = (name: string, url: string) =>
  build("Recuperá tu contraseña de Sublime", name, [
    { text: "Pediste cambiar tu contraseña. El enlace sirve una sola vez y vence en 1 hora." },
    link("Elegir una contraseña nueva", url),
    { note: "Si no lo pediste, ignorá este mensaje: tu contraseña no cambió." },
  ]);

export const accountPasswordChanged = (name: string, url: string) =>
  build("Cambió tu contraseña de Sublime", name, [
    { text: "Te avisamos que la contraseña de tu cuenta se cambió recién." },
    { text: "Si no fuiste vos, pedí una nueva ahora mismo desde este enlace." },
    link("Recuperar mi contraseña", url),
  ]);

// Orders, payments and logistics (6.2, 6.3)

export type OrderFacts = {
  number: string;
  name: string;
  url: string;
  items: string[];
  totalMinor: number;
  pickup: boolean;
  status: string;
  /** null when nothing expires (an order made from a custom request). */
  expiresAt: Date | null;
  transfer: boolean;
  /** How a pending order gets paid, from the settings at send time (payment-guidance.ts). */
  payment?: { text: string; rows: [string, string][]; notes: string; contacts: string[] };
};

const orderLink = (order: OrderFacts) => link("Ver mi pedido", order.url);
const orderSummary = (order: OrderFacts): EmailBlock[] => [
  { items: order.items },
  { details: [["Total", money(order.totalMinor)], ["Entrega", order.pickup ? "Retiro en persona" : "Envío a domicilio"]] },
];

export function orderReceived(order: OrderFacts): Composed {
  const state =
    order.status === "pending_payment"
      ? `El pago está pendiente${order.expiresAt ? `: reservamos el stock hasta el ${argentinaDate(order.expiresAt)}` : ""}. ${
          order.payment?.text ?? "En la página del pedido vas a ver cómo seguir con el pago."
        }`
      : order.status === "expired"
        ? "La reserva de stock venció sin un pago confirmado. Si ya pagaste, escribinos."
        : "Podés ver el estado actualizado en la página del pedido.";
  const payment = order.status === "pending_payment" ? order.payment : undefined;
  return build(`Recibimos tu pedido ${order.number}`, order.name, [{ text: state }, ...orderSummary(order), ...paymentBlocks(order, payment), orderLink(order)]);
}

/** The shop's own payment data and contact channels; the order number identifies the payment. */
function paymentBlocks(order: OrderFacts, payment: OrderFacts["payment"]): EmailBlock[] {
  if (!payment) return [];
  const blocks: EmailBlock[] = [];
  if (payment.rows.length) blocks.push({ details: order.transfer ? [...payment.rows, ["Referencia", order.number]] : payment.rows });
  if (payment.notes) blocks.push({ text: payment.notes });
  if (payment.contacts.length) blocks.push({ text: "Contacto de la tienda:" }, { items: payment.contacts });
  return blocks;
}

export const orderPaid = (order: OrderFacts) =>
  build(`Confirmamos el pago de tu pedido ${order.number}`, order.name, [
    { text: "El pago quedó confirmado. Te avisamos cuando haya novedades de la preparación y la entrega." },
    ...orderSummary(order),
    orderLink(order),
  ]);

export const orderReview = (order: OrderFacts) =>
  build(`Estamos revisando tu pedido ${order.number}`, order.name, [
    { text: "Registramos tu pago, pero la reserva había vencido y tenemos que revisar el stock. Hay que resolverlo con vos (reposición, demora o devolución): si querés adelantarte, escribinos. No vuelvas a pagar." },
    orderLink(order),
  ]);

export const paymentPending = (order: OrderFacts) =>
  build(`Tu pago del pedido ${order.number} está pendiente`, order.name, [
    { text: "Mercado Pago informa que tu pago todavía está en proceso. El pedido no está pagado hasta que se acredite: te avisamos cuando se confirme. No vuelvas a pagar por ahora." },
    orderLink(order),
  ]);

export const paymentRejected = (order: OrderFacts) =>
  build(`Rechazaron un pago de tu pedido ${order.number}`, order.name, [
    { text: `Mercado Pago rechazó el pago. Podés intentarlo de nuevo con otro medio${order.expiresAt ? ` antes de que venza la reserva (${argentinaDate(order.expiresAt)})` : ""}.` },
    orderLink(order),
  ]);

export const orderPreparing = (order: OrderFacts) =>
  build(`Estamos preparando tu pedido ${order.number}`, order.name, [
    { text: order.pickup ? "Cuando esté listo para retirar te avisamos." : "Cuando lo despachemos te avisamos con los datos del envío." },
    orderLink(order),
  ]);

export const orderReady = (order: OrderFacts) =>
  build(`Tu pedido ${order.number} está listo para retirar`, order.name, [
    { text: "Ya podés pasar a buscarlo. En la página del pedido y en el checkout figuran la dirección y el horario; escribinos si necesitás coordinar." },
    orderLink(order),
  ]);

export type TrackingFacts = { carrier: string; code: string; url: string } | null;

/** Only what was recorded: no link is ever made up for a carrier. */
function trackingBlocks(tracking: TrackingFacts): EmailBlock[] {
  const details: [string, string][] = [];
  if (tracking?.carrier) details.push(["Transportista", tracking.carrier]);
  if (tracking?.code) details.push(["Código de seguimiento", tracking.code]);
  const blocks: EmailBlock[] = details.length ? [{ details }] : [{ text: "Todavía no tenemos un código de seguimiento para este envío." }];
  if (tracking?.url && /^https?:\/\//i.test(tracking.url)) blocks.push(link("Seguir el envío", tracking.url));
  return blocks;
}

export const orderShipped = (order: OrderFacts, tracking: TrackingFacts) =>
  build(`Despachamos tu pedido ${order.number}`, order.name, [{ text: "Tu pedido ya está en camino." }, ...trackingBlocks(tracking), orderLink(order)]);

export const orderTrackingUpdated = (order: OrderFacts, tracking: TrackingFacts) =>
  build(`Actualizamos el seguimiento de tu pedido ${order.number}`, order.name, [
    { text: "Estos son los datos correctos de tu envío." },
    ...trackingBlocks(tracking),
    orderLink(order),
  ]);

export const orderFulfilled = (order: OrderFacts) =>
  build(order.pickup ? `Pedido ${order.number} entregado: ya lo retiraste` : `Pedido ${order.number} entregado`, order.name, [
    { text: "Registramos la entrega. ¡Gracias por tu compra! Si algo no está bien, escribinos." },
    orderLink(order),
  ]);

export const orderCancelled = (order: OrderFacts, unrefundedMinor: number) =>
  build(`Cancelamos tu pedido ${order.number}`, order.name, [
    { text: "El pedido quedó cancelado." },
    ...(unrefundedMinor > 0
      ? [{ text: `Teníamos un pago registrado. La devolución del dinero no es automática: la coordinamos con vos (pendiente: ${money(unrefundedMinor)}).` }]
      : []),
    orderLink(order),
  ]);

export const orderRefunded = (order: OrderFacts, amountMinor: number, methodLabel: string) =>
  build(`Registramos un reembolso del pedido ${order.number}`, order.name, [
    { details: [["Importe", money(amountMinor)], ["Medio", methodLabel]] },
    { text: "Según el medio y tu banco, puede demorar algunos días en verse acreditado." },
    orderLink(order),
  ]);

// Custom Lab (6.4)

export type RequestFacts = { number: string; name: string; url: string };

const requestLink = (request: RequestFacts, label = "Ver mi encargo") => [
  link(label, request.url),
  { note: "El enlace es privado: quien lo tenga puede ver el encargo y responder el presupuesto." },
];

export const requestReceived = (request: RequestFacts) =>
  build(`Recibimos tu encargo ${request.number}`, request.name, [
    { text: "Lo vamos a revisar y publicamos el presupuesto en la página del encargo." },
    ...requestLink(request),
  ]);

export type QuoteFacts = { quoteMinor: number; depositMinor: number | null; validUntil: string | null; etaDays: number | null };

export function requestQuoted(request: RequestFacts, quote: QuoteFacts): Composed {
  const details: [string, string][] = [["Presupuesto", money(quote.quoteMinor)]];
  if (quote.depositMinor) details.push(["Seña", money(quote.depositMinor)]);
  if (quote.validUntil) details.push(["Válido hasta", dayLabel(quote.validUntil)]);
  if (quote.etaDays) details.push(["Plazo estimado", `${quote.etaDays} días`]);
  return build(`Ya está el presupuesto de tu encargo ${request.number}`, request.name, [{ details }, ...requestLink(request, "Ver y responder el presupuesto")]);
}

export const requestAccepted = (request: RequestFacts, depositDueMinor: number) =>
  build(`Aceptaste el presupuesto del encargo ${request.number}`, request.name, [
    { text: depositDueMinor > 0 ? `Para empezar a producir falta la seña de ${money(depositDueMinor)}. Coordinamos el pago con vos.` : "Te avisamos cuando empiece la producción." },
    ...requestLink(request),
  ]);

export const requestDeclined = (request: RequestFacts) =>
  build(`Presupuesto rechazado en el encargo ${request.number}`, request.name, [
    { text: "Registramos que no vas a avanzar con este presupuesto. Si querés cambiar algo del pedido, escribinos." },
    ...requestLink(request),
  ]);

export function requestPayment(request: RequestFacts, kind: string, amountMinor: number, pendingMinor: number): Composed {
  const deposit = kind === "deposit";
  return build(`${deposit ? "Recibimos la seña" : "Recibimos un pago"} del encargo ${request.number}`, request.name, [
    { details: [[deposit ? "Seña" : "Pago de saldo", money(amountMinor)], ["Saldo pendiente", money(pendingMinor)]] },
    ...requestLink(request),
  ]);
}

export const requestProduction = (request: RequestFacts) =>
  build(`Tu encargo ${request.number} entró en producción`, request.name, [{ text: "Ya estamos trabajando en él. Te avisamos cuando esté terminado." }, ...requestLink(request)]);

export const requestFinished = (request: RequestFacts, pendingMinor: number) =>
  build(pendingMinor > 0 ? `Tu encargo ${request.number} está terminado: queda un saldo` : `Tu encargo ${request.number} está terminado`, request.name, [
    { text: "Coordinamos con vos la entrega o el retiro." },
    ...(pendingMinor > 0 ? [{ text: `Saldo pendiente: ${money(pendingMinor)}.` }] : []),
    ...requestLink(request),
  ]);

export const requestDelivered = (request: RequestFacts, pendingMinor: number) =>
  build(`Entregamos tu encargo ${request.number}`, request.name, [
    { text: "Registramos la entrega o el retiro. ¡Gracias!" },
    ...(pendingMinor > 0 ? [{ text: `Queda un saldo pendiente de ${money(pendingMinor)}.` }] : []),
    ...requestLink(request),
  ]);

export const requestCancelled = (request: RequestFacts, paidMinor: number) =>
  build(`Cancelamos tu encargo ${request.number}`, request.name, [
    { text: "El encargo quedó cancelado." },
    ...(paidMinor > 0 ? [{ text: "Tenías pagos registrados: la devolución no es automática, la coordinamos con vos." }] : []),
    ...requestLink(request),
  ]);

export const requestConverted = (request: RequestFacts, orderNumberLabel: string, orderUrl: string) =>
  build(`Tu encargo ${request.number} ya es el pedido ${orderNumberLabel}`, request.name, [
    { text: "Pasamos tu encargo a un pedido para seguir la entrega. Lo que ya pagaste queda registrado: no se cobra de nuevo." },
    link("Ver mi pedido", orderUrl),
    { note: "El enlace es privado: quien lo tenga puede ver el pedido." },
  ]);

// Marketing (6.5): its own footer and always with the way out.

export function announcement(input: { subject: string; body: string; linkUrl: string; unsubscribeUrl: string }): Composed {
  const blocks: EmailBlock[] = input.body
    .split(/\n\s*\n/)
    .map((text) => text.trim())
    .filter(Boolean)
    .map((text) => ({ text }));
  if (input.linkUrl) blocks.push(link("Ver más", input.linkUrl));
  return {
    subject: input.subject,
    ...renderEmail({ heading: input.subject, blocks, footer: "Recibís este email porque pediste novedades de Sublime.", unsubscribeUrl: input.unsubscribeUrl }),
  };
}
