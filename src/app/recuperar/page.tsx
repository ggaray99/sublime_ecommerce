import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { ResetRequestForm } from "@/components/account/security-forms";
import { AccountsUnavailable } from "@/components/account/unavailable";
import { PageIntro } from "@/components/page-intro";
import { accountsAvailable } from "@/server/customers/session";
import { emailDeliveryEnabled } from "@/server/email/session";

export const metadata: Metadata = {
  title: "Recuperar contraseña",
  description: "Recuperá el acceso a tu cuenta de Sublime.",
  robots: { index: false, follow: false },
};

/** Read per request: whether email is configured depends on the running environment. */
async function Content() {
  await connection();
  if (!accountsAvailable()) return <AccountsUnavailable />;
  if (!emailDeliveryEnabled()) {
    return <p className="panel panel--muted">La recuperación por email todavía no está disponible en este sitio. Escribinos y te ayudamos a recuperar tu cuenta.</p>;
  }
  return <ResetRequestForm />;
}

export default function RecuperarPage() {
  return (
    <main id="contenido" className="page page--light">
      <PageIntro kicker="Mi cuenta" title="RECUPERAR CONTRASEÑA." tone="light">
        <p>Ingresá el email de tu cuenta para pedir un enlace y elegir una contraseña nueva.</p>
      </PageIntro>
      <Suspense fallback={<p className="panel panel--muted">Cargando…</p>}>
        <Content />
      </Suspense>
    </main>
  );
}
