import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { AdminUnavailable } from "@/components/admin/shared";
import { DeleteThemeForm, ThemeActiveForm, ThemeNameForm } from "@/components/admin/theme-forms";
import { Badge, Card, PageHeader, Stack } from "@/components/admin/ui";
import { AdminDataError } from "@/server/admin/repository";
import { adminAvailable, getCurrentAdmin, getThemeAdminRepository } from "@/server/admin/session";

export const metadata: Metadata = {
  title: "Subcategoría · Administración",
  robots: { index: false, follow: false },
};

async function ThemeDetail({ params }: Pick<PageProps<"/admin/tematicas/[id]">, "params">) {
  await connection();
  if (!adminAvailable()) return <AdminUnavailable />;
  if (!(await getCurrentAdmin())) notFound();
  const { id } = await params;
  const theme = await getThemeAdminRepository()
    .get(id)
    .catch((error) => {
      if (error instanceof AdminDataError) notFound();
      throw error;
    });
  const deletable = !theme.designCount && !theme.numberedCount && !theme.lastNumber;

  return (
    <Stack gap={4}>
      <PageHeader
        title={theme.label}
        back={{ href: "/admin/tematicas", label: "Volver a Subcategorías" }}
        meta={<Badge tone={theme.active ? "success" : "neutral"}>{theme.active ? "Activa" : "Archivada"}</Badge>}
        subtitle={`${theme.designCount} diseños asociados (${theme.publishedCount} publicados) · ${
          theme.lastNumber ? `último número entregado: ${theme.lastNumber}` : "todavía no numeró diseños"
        }`}
      />
      <Card title="Nombre">
        <ThemeNameForm themeId={theme.id} label={theme.label} />
        <p className="field__hint">Cambiar el nombre actualiza el filtro del catálogo. No renombra ni renumera diseños.</p>
      </Card>
      <Card title="Estado">
        <ThemeActiveForm themeId={theme.id} label={theme.label} active={theme.active} />
      </Card>
      <Card title="Eliminar">
        {deletable ? (
          <DeleteThemeForm themeId={theme.id} label={theme.label} />
        ) : (
          <p className="muted">
            {theme.designCount
              ? "No se puede eliminar mientras tenga diseños asociados. Quitales la subcategoría o archivala."
              : "No se puede eliminar: ya numeró diseños y se conserva para no repetir números. Podés archivarla."}
          </p>
        )}
      </Card>
    </Stack>
  );
}

export default function ThemePage({ params }: PageProps<"/admin/tematicas/[id]">) {
  return (
    <Suspense fallback={<p className="muted">Cargando la subcategoría…</p>}>
      <ThemeDetail params={params} />
    </Suspense>
  );
}
