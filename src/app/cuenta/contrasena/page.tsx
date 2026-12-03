import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { ChangePasswordForm } from "@/components/account/security-forms";
import { AccountsUnavailable } from "@/components/account/unavailable";
import { PageIntro } from "@/components/page-intro";
import { accountsAvailable, getCurrentCustomer } from "@/server/customers/session";

export const metadata: Metadata = {
  title: "Cambiar contraseña",
  robots: { index: false, follow: false },
};

async function Content() {
  await connection();
  if (!accountsAvailable()) return <AccountsUnavailable />;
  if (!(await getCurrentCustomer())) redirect("/cuenta/ingresar");
  return <ChangePasswordForm />;
}

export default function ContrasenaPage() {
  return (
    <main id="contenido" className="page page--light">
      <PageIntro kicker="Mi cuenta" title="CAMBIAR CONTRASEÑA." tone="light">
        <p>Al cambiarla se cierran las sesiones de tus otros dispositivos.</p>
      </PageIntro>
      <Suspense fallback={<p className="panel panel--muted">Cargando…</p>}>
        <Content />
      </Suspense>
    </main>
  );
}
