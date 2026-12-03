import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { PageIntro } from "@/components/page-intro";
import { SubmitButton } from "@/components/submit-button";
import { unsubscribeAction } from "./actions";

export const metadata: Metadata = {
  title: "Dejar de recibir novedades",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

/** Asks for a click: mail scanners that open links unsubscribe nobody. */
async function Content({ searchParams }: Pick<PageProps<"/baja">, "searchParams">) {
  await connection();
  const { t, estado } = await searchParams;
  if (estado === "listo") {
    return (
      <p className="panel panel--muted" role="status">
        Listo: no vas a recibir más novedades ni ofertas. Los avisos de tus pedidos y encargos siguen llegando.
      </p>
    );
  }
  if (estado === "invalido" || typeof t !== "string" || !t) {
    return (
      <p className="panel panel--muted" role="status">
        No reconocemos este enlace. Podés cambiar la preferencia en <Link href="/cuenta">Mi cuenta</Link>.
      </p>
    );
  }
  return (
    <form action={unsubscribeAction} className="quote-form account-form">
      <input type="hidden" name="token" value={t} />
      <p>Vas a dejar de recibir novedades y ofertas de Sublime. Los avisos de tus pedidos y encargos siguen llegando.</p>
      <SubmitButton pendingLabel="Procesando…" className="btn btn--coal">
        Darme de baja
      </SubmitButton>
    </form>
  );
}

export default function BajaPage({ searchParams }: PageProps<"/baja">) {
  return (
    <main id="contenido" className="page page--light">
      <PageIntro kicker="Novedades por email" title="DARSE DE BAJA." tone="light">
        <p>Elegí si querés seguir recibiendo novedades.</p>
      </PageIntro>
      <Suspense fallback={<p className="panel panel--muted">Cargando…</p>}>
        <Content searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
