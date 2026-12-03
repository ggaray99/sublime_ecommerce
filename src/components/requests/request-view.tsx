import { argentinaTime } from "@/components/orders/order-view";
import { eventActorLabel, type Audience } from "@/server/custom-requests/history";
import { formatMinor } from "@/server/custom-requests/money";
import {
  depositDueMinor,
  PAYABLE_STATUSES,
  PAYMENT_KIND_LABEL,
  paymentMethodLabel,
  pendingMinor,
  requestNumber,
  requestStage,
  type CustomRequestDetail,
  type RequestStage,
} from "@/server/custom-requests/repository";

export const requestStatusLabel: Record<RequestStage, string> = {
  received: "Recibido",
  quoted: "Presupuestado",
  accepted: "Aceptado",
  declined: "Rechazado",
  in_production: "En producción",
  ready: "Terminado",
  delivered: "Entregado",
  cancelled: "Cancelado",
};

const kb = (bytes: number) => (bytes > 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.round(bytes / 1024)} KB`);
export const dateAr = (iso: string) => iso.split("-").reverse().join("/");

/** Badge class: a finished request shares the "in production" color. */
const badgeClass = (stage: RequestStage) => `badge request-status request-status--${stage === "ready" ? "in_production" : stage}`;

/** Request details shared by the customer page and the admin. `fileHref` builds the protected download link. */
const FILE_LABEL = { reference: "Archivo", original: "Original", preview: "Vista previa", production: "Archivo para el plotter" } as const;

export function RequestSummary({
  request,
  fileHref,
  production = false,
}: {
  request: CustomRequestDetail;
  fileHref: (fileId: string) => string;
  /** Admin view: also lists the production files (plotter PSDs). */
  production?: boolean;
}) {
  const stage = requestStage(request);
  const previews = request.files.filter((file) => file.role === "preview");
  const listed = request.files.filter((file) => file.role === "reference" || file.role === "original" || (production && file.role === "production"));
  return (
    <div className="order-summary">
      <dl className="order-facts">
        <div>
          <dt>Encargo</dt>
          <dd>{requestNumber(request)}</dd>
        </div>
        <div>
          <dt>Estado</dt>
          <dd>
            <span className={badgeClass(stage)}>{requestStatusLabel[stage]}</span>
          </dd>
        </div>
        <div>
          <dt>Fecha</dt>
          <dd>{argentinaTime(request.createdAt)}</dd>
        </div>
        <div>
          <dt>Producto</dt>
          <dd>
            {request.productType} · {request.quantity} unidades aprox.
          </dd>
        </div>
      </dl>
      <div>
        <h3 className="account__subtitle">La idea</h3>
        <p className="request-idea">{request.idea}</p>
        {request.reference && <p className="muted">Referencia: {request.reference}</p>}
        {request.kind !== "free" && previews.length > 0 && (
          <ul className="lab-previews" aria-label="Vista previa del diseño">
            {previews.map((file) => (
              <li key={file.id}>
                {/* Served by the protected route: only this customer and admins can load it. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={fileHref(file.id)} alt={file.originalName} loading="lazy" />
                <span className="muted">{file.originalName.replace(/\.png$/, "").replace(/-/g, " ")}</span>
              </li>
            ))}
          </ul>
        )}
        {listed.map((file) => (
          <p key={file.id}>
            {FILE_LABEL[file.role]}:{" "}
            <a href={fileHref(file.id)} rel="nofollow">
              {file.originalName}
            </a>{" "}
            <span className="muted">({kb(file.sizeBytes)})</span>
          </p>
        ))}
        {production && !request.files.length && <p className="muted">Sin archivos adjuntos.</p>}
      </div>
      {request.quoteMinor !== null && (
        <div className="request-quote">
          <h3 className="account__subtitle">Presupuesto</h3>
          <p className="request-quote__amount">{formatMinor(request.quoteMinor)}</p>
          <ul className="muted">
            {request.depositMinor !== null && (
              <li>
                Seña: {formatMinor(request.depositMinor)} (necesaria para empezar a producir) · Saldo:{" "}
                {formatMinor(request.quoteMinor - request.depositMinor)}
              </li>
            )}
            {request.quoteEtaDays !== null && <li>Producción: {request.quoteEtaDays} días hábiles desde la aprobación</li>}
            {request.quoteValidUntil && <li>Válido hasta el {dateAr(request.quoteValidUntil)}</li>}
          </ul>
          {request.quoteMessage && <p className="request-idea">{request.quoteMessage}</p>}
        </div>
      )}
    </div>
  );
}

/** Whether there is money to show: an accepted quote, or payments already written down. */
export const hasPaymentInfo = (request: CustomRequestDetail) => request.payments.length > 0 || PAYABLE_STATUSES.includes(request.status);

/** Quoted total, paid and pending, with every payment. References, internal notes and staff names are for admins only. */
export function RequestBalance({ request, audience }: { request: CustomRequestDetail; audience: Audience }) {
  const cancelled = request.status === "cancelled";
  const due = request.status === "accepted" ? depositDueMinor(request) : 0;
  return (
    <>
      <dl className="order-facts">
        <div>
          <dt>Total</dt>
          <dd>{formatMinor(request.quoteMinor ?? 0)}</dd>
        </div>
        <div>
          <dt>Pagado</dt>
          <dd>{formatMinor(request.paidMinor)}</dd>
        </div>
        {!cancelled && (
          <div>
            <dt>Saldo pendiente</dt>
            <dd>{formatMinor(pendingMinor(request))}</dd>
          </div>
        )}
        {due > 0 && (
          <div>
            <dt>Seña pendiente</dt>
            <dd>{formatMinor(due)}</dd>
          </div>
        )}
      </dl>
      {request.payments.length ? (
        <ul className="audit-list">
          {request.payments.map((payment) => (
            <li key={payment.id}>
              <p>
                <strong>{PAYMENT_KIND_LABEL[payment.kind]}</strong> · {formatMinor(payment.amountMinor)} · {paymentMethodLabel(payment.method)}
              </p>
              {audience === "admin" && (payment.reference || payment.note) && (
                <p className="request-idea">
                  {payment.reference && `Referencia: ${payment.reference}`}
                  {payment.reference && payment.note && "\n"}
                  {payment.note}
                </p>
              )}
              <p className="muted">
                {argentinaTime(payment.createdAt)}
                {audience === "admin" && ` · ${payment.recordedBy}`}
              </p>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">Todavía no hay pagos registrados.</p>
      )}
    </>
  );
}

/** Status changes and payments. The audience decides how people are named; the default never names staff. */
export function RequestHistory({ request, audience = "customer" }: { request: CustomRequestDetail; audience?: Audience }) {
  return (
    <ol className="audit-list">
      {request.events.map((event, index) => (
        <li key={index}>
          <p>
            <strong>{requestStatusLabel[event.toStatus as RequestStage] ?? event.toStatus}</strong>
            {event.note && ` · ${event.note}`}
          </p>
          <p className="muted">
            {eventActorLabel(event.actor, audience)} · {argentinaTime(event.createdAt)}
          </p>
        </li>
      ))}
    </ol>
  );
}
