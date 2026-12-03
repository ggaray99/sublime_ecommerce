import { argentinaTime } from "@/components/orders/order-view";
import { dateAr } from "@/components/requests/request-view";
import { formatMinor } from "@/server/custom-requests/money";
import type { CustomRequestDetail } from "@/server/custom-requests/repository";

/** Every quote sent for the request, newest first, marking the accepted one. */
export function QuoteVersions({ request }: { request: CustomRequestDetail }) {
  return (
    <ol className="audit-list" reversed>
      {[...request.quotes].reverse().map((quote) => (
        <li key={quote.version}>
          <p>
            <strong>Versión {quote.version}</strong> · {formatMinor(quote.quoteMinor)}
            {quote.depositMinor !== null && ` · seña ${formatMinor(quote.depositMinor)}`}
            {quote.validUntil && ` · válido hasta el ${dateAr(quote.validUntil)}`}
            {quote.etaDays !== null && ` · ${quote.etaDays} días de producción`}
            {quote.version === request.acceptedQuoteVersion && " · aceptada"}
          </p>
          {quote.message && <p className="request-idea">{quote.message}</p>}
          <p className="muted">
            {quote.createdBy} · {argentinaTime(quote.createdAt)}
          </p>
        </li>
      ))}
    </ol>
  );
}
