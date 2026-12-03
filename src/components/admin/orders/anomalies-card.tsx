import { Badge, Card } from "@/components/admin/ui";
import { formatPrice } from "@/lib/format";
import { ANOMALY_TEXT, RESOLUTION_NOTE_MAX, type PaymentAnomaly } from "@/server/payments/anomalies";
import { ArgentinaTime } from "./detail-cards";
import styles from "./detail.module.css";
import { ResolveAnomaly } from "./resolve-anomaly";

/** Payment problems of the order that need a person, then the resolved ones. */
export function OrderAnomaliesCard({ anomalies }: { anomalies: PaymentAnomaly[] }) {
  if (!anomalies.length) return null;
  const open = anomalies.filter((anomaly) => !anomaly.resolvedAt).length;
  return (
    <Card
      section
      id="anomalias"
      title="Problemas de pago"
      actions={<Badge tone={open ? "critical" : "neutral"}>{open ? `${open} sin resolver` : "Resueltos"}</Badge>}
    >
      <ul className={styles.payments}>
        {anomalies.map((anomaly) => {
          const text = ANOMALY_TEXT[anomaly.kind];
          return (
            <li key={anomaly.id}>
              <div className={anomaly.resolvedAt ? styles.stack : styles.callout}>
                <div className={styles.paymentRow}>
                  <p className={anomaly.resolvedAt ? styles.text : styles.calloutTitle}>{text.label}</p>
                  <span className={styles.amount}>
                    {formatPrice(anomaly.amountMinor / 100)}
                    {anomaly.currency && anomaly.currency !== "ARS" && ` ${anomaly.currency}`}
                  </span>
                </div>
                {!anomaly.resolvedAt && <p className={styles.text}>{text.action}</p>}
                <p className={styles.meta}>
                  Detectado <ArgentinaTime date={anomaly.detectedAt} /> · Mercado Pago ID <code className={styles.code}>{anomaly.externalId}</code>
                </p>
                {anomaly.resolvedAt && (
                  <p className={styles.meta}>
                    Resuelto por {anomaly.resolvedBy} el <ArgentinaTime date={anomaly.resolvedAt} />: {anomaly.resolutionNote}
                  </p>
                )}
              </div>
              {!anomaly.resolvedAt && <ResolveAnomaly orderId={anomaly.orderId} anomalyId={anomaly.id} maxLength={RESOLUTION_NOTE_MAX} />}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
