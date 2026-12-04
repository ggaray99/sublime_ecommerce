import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { argentinaDateTime } from "@/components/admin/orders/detail-helpers";
import { AdminUnavailable } from "@/components/admin/shared";
import { Badge, Card, EmptyState, LinkTabs, PageHeader, SkeletonBlock, Stack } from "@/components/admin/ui";
import { WithdrawalHandleForm } from "@/components/legal/withdrawal-handle-form";
import { adminAvailable, getCurrentAdmin } from "@/server/admin/session";
import { orderNumber } from "@/server/orders/repository";
import { withdrawalCode } from "@/server/orders/withdrawals";
import { getWithdrawalRepository } from "@/server/settings/session";

export const metadata: Metadata = {
  title: "Arrepentimientos · Administración",
  robots: { index: false, follow: false },
};

const LIST = "/admin/arrepentimientos";
const LIMIT = 100;
const FILTERS = { pendientes: "pending", atendidos: "handled" } as const;

async function Withdrawals({ searchParams }: { searchParams: PageProps<"/admin/arrepentimientos">["searchParams"] }) {
  await connection();
  if (!adminAvailable()) return <AdminUnavailable />;
  if (!(await getCurrentAdmin())) notFound();

  const { estado } = await searchParams;
  const filter = estado === "pendientes" || estado === "atendidos" ? estado : undefined;
  const entries = await getWithdrawalRepository().list({ status: filter && FILTERS[filter], limit: LIMIT });

  return (
    <Stack gap={4}>
      <PageHeader title="Arrepentimientos" subtitle="Solicitudes del botón de arrepentimiento. Cancelar o devolver dinero se hace desde cada pedido." />
      <Card padding="none">
        <LinkTabs
          label="Estado de la solicitud"
          tabs={[
            { label: "Todas", href: LIST, current: !filter },
            { label: "Pendientes", href: `${LIST}?estado=pendientes`, current: filter === "pendientes" },
            { label: "Atendidas", href: `${LIST}?estado=atendidos`, current: filter === "atendidos" },
          ]}
        />
      </Card>
      {entries.map((entry) => {
        const code = withdrawalCode(entry.number);
        return (
          <Card key={entry.id} title={`${code} · ${entry.name}`} actions={<Badge tone={entry.status === "pending" ? "attention" : "success"}>{entry.status === "pending" ? "Pendiente" : "Atendida"}</Badge>}>
            <p>
              {argentinaDateTime(entry.createdAt)} · <a href={`mailto:${entry.email}`}>{entry.email}</a>
              {entry.phone && ` · ${entry.phone}`}
            </p>
            <p>
              Pedido:{" "}
              {entry.orderId && entry.orderNumber !== null ? (
                <Link href={`/admin/pedidos/${entry.orderId}`}>{orderNumber({ number: entry.orderNumber })}</Link>
              ) : entry.orderReference ? (
                `“${entry.orderReference}” (no coincide con un pedido de ese email)`
              ) : (
                "no indicado"
              )}
            </p>
            {entry.message && <p>{entry.message}</p>}
            {entry.status === "pending" ? (
              <WithdrawalHandleForm id={entry.id} code={code} />
            ) : (
              <p>
                {entry.handledBy}, {entry.handledAt && argentinaDateTime(entry.handledAt)}: {entry.resolutionNote}
              </p>
            )}
          </Card>
        );
      })}
      {!entries.length && (
        <Card>
          <EmptyState heading="No hay solicitudes para mostrar" />
        </Card>
      )}
      {entries.length === LIMIT && <p>Se muestran las {LIMIT} más nuevas.</p>}
    </Stack>
  );
}

export default function WithdrawalsPage({ searchParams }: PageProps<"/admin/arrepentimientos">) {
  return (
    <Suspense fallback={<SkeletonBlock />}>
      <Withdrawals searchParams={searchParams} />
    </Suspense>
  );
}
