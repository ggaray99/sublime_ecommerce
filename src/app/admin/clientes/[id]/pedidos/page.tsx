import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { accountOrdersHref } from "@/components/admin/customers/profile-helpers";
import { CustomerOrdersTable } from "@/components/admin/customers/profile-cards";
import profile from "@/components/admin/customers/profile.module.css";
import styles from "@/components/admin/orders/detail.module.css";
import { AdminUnavailable } from "@/components/admin/shared";
import { Breadcrumbs, Card, EmptyState, PageHeader, Skeleton, SkeletonBlock, Stack } from "@/components/admin/ui";
import { adminAvailable, getCurrentAdmin } from "@/server/admin/session";
import { accountOrders } from "@/server/customers/account-records";
import { getCustomerAdminRepository } from "@/server/customers/session";
import { getOrderRepository } from "@/server/orders/session";

export const metadata: Metadata = {
  title: "Pedidos del cliente · Administración",
  robots: { index: false, follow: false },
};

type Props = PageProps<"/admin/clientes/[id]/pedidos">;

async function AccountOrders({ params }: Pick<Props, "params">) {
  await connection();
  if (!adminAvailable()) return <AdminUnavailable />;
  if (!(await getCurrentAdmin())) notFound();

  const { id } = await params;
  const { account, orders } = await accountOrders({ customers: getCustomerAdminRepository(), orders: getOrderRepository() }, id);
  if (!account) notFound();
  if (account.authUserId !== id) redirect(accountOrdersHref(account.authUserId));
  const name = account.name || account.email;
  const profileHref = `/admin/clientes/${encodeURIComponent(account.authUserId)}`;

  return (
    <Stack gap={4}>
      <PageHeader
        breadcrumbs={<Breadcrumbs items={[{ label: "Clientes", href: "/admin/clientes" }, { label: name, href: profileHref }, { label: "Pedidos" }]} />}
        back={{ href: profileHref, label: `Volver a ${name}` }}
        title={`Pedidos de ${name}`}
        subtitle="Todos los pedidos hechos con esta cuenta, aunque se haya escrito otro email de contacto."
      />
      <Card padding={orders.length ? "none" : "md"}>
        {orders.length ? (
          <CustomerOrdersTable orders={orders} />
        ) : (
          <EmptyState heading="Sin pedidos con esta cuenta">Los pedidos hechos como invitado no se vinculan a la cuenta.</EmptyState>
        )}
      </Card>
      <p className={styles.meta}>
        Las compras como invitado con el mismo email no están en esta lista.{" "}
        <Link className={profile.textLink} href={`/admin/pedidos?q=${encodeURIComponent(account.email)}`}>
          Buscar el email en Pedidos
        </Link>{" "}
        muestra unas y otras juntas.
      </p>
    </Stack>
  );
}

export default function AdminCustomerOrdersPage({ params }: Props) {
  return (
    <main id="contenido" className={styles.page}>
      <Suspense
        fallback={
          <Skeleton label="Cargando los pedidos…">
            <SkeletonBlock height={260} />
          </Skeleton>
        }
      >
        <AccountOrders params={params} />
      </Suspense>
    </main>
  );
}
