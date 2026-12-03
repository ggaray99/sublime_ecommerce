import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { EMAIL_CATEGORY_LABEL, EMAIL_STATUS_VIEW, emailKindLabel, emailSubjectLink } from "@/components/admin/email/labels";
import { RetryEmailForm } from "@/components/admin/email/retry-form";
import { argentinaDateTime } from "@/components/admin/orders/detail-helpers";
import { AdminUnavailable } from "@/components/admin/shared";
import { Badge, Button, Card, DataTable, EmptyState, LinkTabs, PageHeader, Pagination, SkeletonBlock, Stack } from "@/components/admin/ui";
import { adminAvailable, getCurrentAdmin } from "@/server/admin/session";
import { EMAIL_STATUSES, RETRIABLE_STATUSES, type EmailMessage, type EmailStatus } from "@/server/email/log";
import { getEmailService } from "@/server/email/session";

export const metadata: Metadata = {
  title: "Emails · Administración",
  robots: { index: false, follow: false },
};

const LIST = "/admin/emails";
const TABS: EmailStatus[] = ["failed", "pending", "sent", "skipped", "expired", "simulated"];

const MODE_NOTE = {
  held: "El envío está en pausa: los avisos quedan en espera y no se marcan como enviados.",
  log: "Modo de prueba (EMAIL_PROVIDER=log): nada se envía de verdad.",
  resend: "Envío real con Resend.",
} as const;

async function EmailLogList({ searchParams }: { searchParams: PageProps<"/admin/emails">["searchParams"] }) {
  await connection();
  if (!adminAvailable()) return <AdminUnavailable />;
  const admin = await getCurrentAdmin();
  if (!admin) notFound();

  const query = await searchParams;
  const status = EMAIL_STATUSES.find((value) => value === query.estado);
  const service = getEmailService();
  const [result, counts] = await Promise.all([service.log.list({ status, page: Number(query.pagina) || 1 }), service.log.counts()]);
  const { mode, reason, production } = service.config;

  return (
    <Stack gap={4}>
      <PageHeader
        title="Emails"
        subtitle="Registro de los avisos de cuenta, pedidos, encargos y novedades."
        primaryAction={
          admin.role === "owner" ? (
            <Button href={`${LIST}/anuncio`} variant="primary">
              Nuevo anuncio
            </Button>
          ) : undefined
        }
      />

      <Card>
        <p>
          <strong>{MODE_NOTE[mode]}</strong> {reason}
          {mode === "resend" && !production && " En este entorno de prueba solo reciben las direcciones de EMAIL_ALLOWLIST."}
        </p>
      </Card>

      <Card padding="none">
        <LinkTabs
          label="Estado del envío"
          tabs={[
            { label: "Todos", href: LIST, current: !status },
            ...TABS.map((value) => ({ label: EMAIL_STATUS_VIEW[value].label, href: `${LIST}?estado=${value}`, current: status === value, count: counts[value] })),
          ]}
        />
        {result.items.length ? (
          <DataTable<EmailMessage>
            caption="Emails registrados"
            captionHidden
            rows={result.items}
            rowKey={(message) => message.id}
            columns={[
              {
                key: "kind",
                header: "Aviso",
                rowHeader: true,
                cell: (message) => {
                  const href = emailSubjectLink(message.data);
                  return (
                    <>
                      {href ? <Link href={href}>{emailKindLabel(message.kind)}</Link> : emailKindLabel(message.kind)}
                      <br />
                      <small>{EMAIL_CATEGORY_LABEL[message.category]}</small>
                    </>
                  );
                },
              },
              {
                key: "recipient",
                header: "Para",
                cell: (message) => (
                  <>
                    {message.recipient}
                    {message.subject && (
                      <>
                        <br />
                        <small>{message.subject}</small>
                      </>
                    )}
                  </>
                ),
              },
              {
                key: "status",
                header: "Estado",
                cell: (message) => (
                  <>
                    <Badge tone={EMAIL_STATUS_VIEW[message.status].tone}>{EMAIL_STATUS_VIEW[message.status].label}</Badge>
                    {message.lastError && (
                      <>
                        <br />
                        <small>{message.lastError}</small>
                      </>
                    )}
                  </>
                ),
              },
              { key: "attempts", header: "Intentos", align: "end", cell: (message) => message.attempts },
              { key: "date", header: "Fecha", nowrap: true, cell: (message) => argentinaDateTime(message.sentAt ?? message.createdAt) },
              {
                key: "actions",
                header: "Acciones",
                headerHidden: true,
                cell: (message) =>
                  message.retriable && RETRIABLE_STATUSES.includes(message.status) ? (
                    <RetryEmailForm id={message.id} label={`${emailKindLabel(message.kind)} a ${message.recipient}`} />
                  ) : null,
              },
            ]}
          />
        ) : (
          <EmptyState heading={status ? "No hay emails con este estado" : "Todavía no hay emails registrados"} />
        )}
      </Card>

      <Pagination page={result.page} pageSize={result.pageSize} total={result.total} baseHref={LIST} searchParams={status ? { estado: status } : {}} />

      <p>Los enlaces de confirmación de email y de contraseña no se guardan: si fallan, la persona tiene que pedir uno nuevo.</p>
    </Stack>
  );
}

export default function EmailsPage({ searchParams }: PageProps<"/admin/emails">) {
  return (
    <Suspense fallback={<SkeletonBlock />}>
      <EmailLogList searchParams={searchParams} />
    </Suspense>
  );
}
