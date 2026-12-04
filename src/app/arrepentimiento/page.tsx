import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { WithdrawalForm } from "@/components/legal/withdrawal-form";
import { PageIntro } from "@/components/page-intro";
import { hasDatabase } from "@/server/db/client";

export const metadata: Metadata = {
  title: "Botón de arrepentimiento",
  description: "Pedí la revocación de una compra hecha en Sublime.",
};

/** Read per request: whether requests can be recorded depends on the running environment. */
async function Content() {
  await connection();
  if (!hasDatabase()) return <p className="panel panel--muted">El formulario no está disponible en este sitio.</p>;
  return <WithdrawalForm />;
}

export default function ArrepentimientoPage() {
  return (
    <main id="contenido" className="page page--light">
      <PageIntro kicker="Compras" title="BOTÓN DE ARREPENTIMIENTO." tone="light">
        <p>Si compraste en la tienda y querés arrepentirte, completá el formulario. Te damos un código para seguir la solicitud.</p>
      </PageIntro>
      <Suspense fallback={<p className="panel panel--muted">Cargando…</p>}>
        <Content />
      </Suspense>
    </main>
  );
}
