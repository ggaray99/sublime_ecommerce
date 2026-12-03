import Link from "next/link";
import { contactDiffers } from "@/components/admin/customers/profile-helpers";
import type { CustomRequest } from "@/server/custom-requests/repository";
import type { CustomerSummary } from "@/server/customers/admin";

/**
 * Who owns the request (the signed-in account that sent it) and who it names as
 * contact. They can differ; a guest request has no owner, even if its email
 * matches an account.
 */
export function RequestOwner({ request, account }: { request: CustomRequest; account: CustomerSummary | null }) {
  return (
    <dl className="order-facts">
      <div>
        <dt>Titular de la cuenta</dt>
        <dd>
          {account ? (
            <>
              <Link href={`/admin/clientes/${encodeURIComponent(account.authUserId)}`}>{account.name || account.email}</Link>
              <br />
              <span className="muted">{account.email}</span>
            </>
          ) : (
            <span className="muted">{request.customerId ? "Cuenta no disponible" : "Sin cuenta: se envió sin iniciar sesión"}</span>
          )}
        </dd>
      </div>
      <div>
        <dt>Contacto del encargo</dt>
        <dd>
          {request.contactName}
          <br />
          <a href={`mailto:${request.contactEmail}`}>{request.contactEmail}</a>
          {account && contactDiffers(request.contactEmail, account.email) && (
            <>
              <br />
              <span className="muted">El email de contacto no es el de la cuenta.</span>
            </>
          )}
        </dd>
      </div>
    </dl>
  );
}
