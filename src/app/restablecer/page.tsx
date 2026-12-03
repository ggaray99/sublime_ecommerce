import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { ResetPasswordForm } from "@/components/account/security-forms";
import { AccountsUnavailable } from "@/components/account/unavailable";
import { PageIntro } from "@/components/page-intro";
import { accountsAvailable } from "@/server/customers/session";

export const metadata: Metadata = {
  title: "Contraseña nueva",
  robots: { index: false, follow: false },
  // The URL carries a one-time token: never send it to other sites.
  referrer: "no-referrer",
};

async function Content({ searchParams }: Pick<PageProps<"/restablecer">, "searchParams">) {
  await connection();
  if (!accountsAvailable()) return <AccountsUnavailable />;
  const { token } = await searchParams;
  if (typeof token !== "string" || !token) {
    return (
      <p className="panel panel--muted">
        Este enlace está incompleto. <Link href="/recuperar">Pedí uno nuevo</Link>.
      </p>
    );
  }
  return <ResetPasswordForm token={token} />;
}

export default function RestablecerPage({ searchParams }: PageProps<"/restablecer">) {
  return (
    <main id="contenido" className="page page--light">
      <PageIntro kicker="Mi cuenta" title="CONTRASEÑA NUEVA." tone="light">
        <p>Elegí tu contraseña nueva. Al guardarla se cierran todas las sesiones abiertas.</p>
      </PageIntro>
      <Suspense fallback={<p className="panel panel--muted">Cargando…</p>}>
        <Content searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
