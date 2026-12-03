import Link from "next/link";
import { Card } from "@/components/admin/ui";
import { formatMinor } from "@/server/custom-requests/money";
import { PAYMENT_KIND_LABEL, paymentMethodLabel, pendingMinor, requestNumber, type CustomRequestDetail } from "@/server/custom-requests/repository";
import { ArgentinaTime } from "./detail-cards";
import styles from "./detail.module.css";

/**
 * The custom request an order was converted from, read where it lives (nothing
 * is copied): description, accepted quote version, files and payments.
 */
export function OrderRequestCard({ request }: { request: CustomRequestDetail }) {
  const href = `/admin/encargos/${request.id}`;
  const quote = request.quotes.find((item) => item.version === request.acceptedQuoteVersion);
  const pending = request.status === "cancelled" ? 0 : pendingMinor(request);
  return (
    <Card section id="encargo" title="Encargo de origen" actions={<Link href={href}>Ver {requestNumber(request)} y su historial</Link>}>
      <div className={styles.stack}>
        <p className={styles.text}>{request.idea}</p>
        {request.reference && <p className={styles.muted}>Referencia: {request.reference}</p>}
        {quote && (
          <p className={styles.text}>
            Presupuesto aceptado (versión {quote.version}): {formatMinor(quote.quoteMinor)}
            {quote.depositMinor !== null && ` · seña ${formatMinor(quote.depositMinor)}`}
            {quote.etaDays !== null && ` · ${quote.etaDays} días hábiles de producción`}
          </p>
        )}
        {quote?.message && <p className={styles.muted}>{quote.message}</p>}
      </div>
      <div className={styles.block}>
        <h3 className={styles.subtitle}>Archivos</h3>
        {request.files.length ? (
          <ul className={styles.payments}>
            {request.files.map((file) => (
              <li key={file.id}>
                <a href={`/api/encargos/${request.id}/archivos/${file.id}`}>{file.originalName}</a>
              </li>
            ))}
          </ul>
        ) : (
          <p className={styles.muted}>Sin archivos adjuntos.</p>
        )}
      </div>
      <div className={styles.block}>
        <h3 className={styles.subtitle}>
          Pagos: {formatMinor(request.paidMinor)} registrados{pending > 0 && ` · saldo ${formatMinor(pending)}`}
        </h3>
        {request.payments.length > 0 && (
          <ul className={styles.payments}>
            {request.payments.map((payment) => (
              <li key={payment.id}>
                <div className={styles.paymentRow}>
                  <span>
                    {PAYMENT_KIND_LABEL[payment.kind]} · {paymentMethodLabel(payment.method)}
                  </span>
                  <span className={styles.amount}>{formatMinor(payment.amountMinor)}</span>
                </div>
                <p className={styles.meta}>
                  <ArgentinaTime date={payment.createdAt} /> · {payment.recordedBy}
                  {payment.reference && ` · Referencia ${payment.reference}`}
                </p>
              </li>
            ))}
          </ul>
        )}
        {pending > 0 && (
          <p className={styles.text}>
            <Link href={href}>Registrar un pago en el encargo</Link>
          </p>
        )}
      </div>
    </Card>
  );
}
