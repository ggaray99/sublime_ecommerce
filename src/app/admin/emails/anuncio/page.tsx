import { randomUUID } from "node:crypto";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { AnnouncementForm } from "@/components/admin/email/announcement-form";
import { argentinaDateTime } from "@/components/admin/orders/detail-helpers";
import { AdminUnavailable } from "@/components/admin/shared";
import { Card, PageHeader, SkeletonBlock, Stack } from "@/components/admin/ui";
import { adminAvailable, getCurrentAdmin } from "@/server/admin/session";
import { getEmailService } from "@/server/email/session";
import { getMarketingRepository } from "@/server/marketing/session";

export const metadata: Metadata = {
  title: "Nuevo anuncio · Administración",
  robots: { index: false, follow: false },
};

/** Owners only, like the action that sends it. */
async function Content() {
  await connection();
  if (!adminAvailable()) return <AdminUnavailable />;
  if ((await getCurrentAdmin())?.role !== "owner") notFound();
  const marketing = getMarketingRepository();
  const [audience, recent] = await Promise.all([marketing.audienceCounts(), marketing.recentAnnouncements()]);
  const { mode, reason } = getEmailService().config;
  return (
    <Stack gap={4}>
      <PageHeader title="Nuevo anuncio" subtitle="Ofertas y novedades para quienes pidieron recibirlas." back={{ href: "/admin/emails", label: "Volver a Emails" }} />
      <Card>
        <p>
          Hoy lo recibirían <strong>{audience.recipients}</strong>. Quedan afuera {audience.unverified} que aceptaron pero todavía no confirmaron su email. Cada mensaje lleva su enlace de baja.
        </p>
        {mode === "held" && <p>Todavía no se puede enviar. {reason}</p>}
        {mode === "log" && <p>Modo de prueba: el envío se simula.</p>}
      </Card>
      <AnnouncementForm id={randomUUID()} />
      {recent.length > 0 && (
        <Card title="Anuncios anteriores">
          <ul>
            {recent.map((item) => (
              <li key={item.id}>
                {argentinaDateTime(item.createdAt)} · {item.subject} · {item.recipients} destinatarios · {item.createdBy}
              </li>
            ))}
          </ul>
        </Card>
      )}
    </Stack>
  );
}

export default function AnuncioPage() {
  return (
    <Suspense fallback={<SkeletonBlock />}>
      <Content />
    </Suspense>
  );
}
