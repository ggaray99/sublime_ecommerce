import type { Metadata } from "next";
import { Suspense } from "react";
import { AuthForm } from "@/components/account/forms";
import { AccountsUnavailable } from "@/components/account/unavailable";
import { PageIntro } from "@/components/page-intro";
import { accountsAvailable } from "@/server/customers/session";

export const metadata: Metadata = {
  title: "Ingresar",
  description: "Ingresá a tu cuenta de Sublime.",
  alternates: { canonical: "/cuenta/ingresar" },
};

/** Shown after a password reset (/restablecer). */
async function Notice({ searchParams }: Pick<PageProps<"/cuenta/ingresar">, "searchParams">) {
  if ((await searchParams).aviso !== "clave") return null;
  return (
    <p className="panel panel--muted" role="status">
      Tu contraseña quedó cambiada. Ingresá con la nueva.
    </p>
  );
}

export default function IngresarPage({ searchParams }: PageProps<"/cuenta/ingresar">) {
  return (
    <main id="contenido" className="page page--light">
      <PageIntro kicker="Mi cuenta" title="INGRESAR." tone="light">
        <p>Entrá para guardar tus datos y direcciones de entrega.</p>
      </PageIntro>
      <Suspense fallback={null}>
        <Notice searchParams={searchParams} />
      </Suspense>
      {accountsAvailable() ? <AuthForm mode="signin" /> : <AccountsUnavailable />}
    </main>
  );
}
