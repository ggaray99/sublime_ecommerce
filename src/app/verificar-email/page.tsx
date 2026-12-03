import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { VerifyEmailForm } from "@/components/account/security-forms";
import { AccountsUnavailable } from "@/components/account/unavailable";
import { PageIntro } from "@/components/page-intro";
import { accountsAvailable } from "@/server/customers/session";

export const metadata: Metadata = {
  title: "Confirmar email",
  robots: { index: false, follow: false },
  // The URL carries a token: never send it to other sites.
  referrer: "no-referrer",
};

async function Content({ searchParams }: Pick<PageProps<"/verificar-email">, "searchParams">) {
  await connection();
  if (!accountsAvailable()) return <AccountsUnavailable />;
  const { token } = await searchParams;
  if (typeof token !== "string" || !token) {
    return (
      <p className="panel panel--muted">
        Este enlace está incompleto. Podés pedir uno nuevo desde <Link href="/cuenta">Mi cuenta</Link>.
      </p>
    );
  }
  return <VerifyEmailForm token={token} />;
}

export default function VerificarEmailPage({ searchParams }: PageProps<"/verificar-email">) {
  return (
    <main id="contenido" className="page page--light">
      <PageIntro kicker="Mi cuenta" title="CONFIRMAR EMAIL." tone="light">
        <p>Confirmá que este email es tuyo.</p>
      </PageIntro>
      <Suspense fallback={<p className="panel panel--muted">Cargando…</p>}>
        <Content searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
