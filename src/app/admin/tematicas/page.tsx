import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { AdminUnavailable } from "@/components/admin/shared";
import { ThemeNameForm } from "@/components/admin/theme-forms";
import { Badge, Button, Card, DataTable, EmptyState, Inline, PageHeader, Stack } from "@/components/admin/ui";
import { adminAvailable, getCurrentAdmin, getThemeAdminRepository } from "@/server/admin/session";
import { moveThemeAction } from "./actions";

export const metadata: Metadata = {
  title: "Subcategorías · Administración",
  robots: { index: false, follow: false },
};

const LIST = "/admin/tematicas";

async function ThemeList() {
  await connection();
  if (!adminAvailable()) return <AdminUnavailable />;
  if (!(await getCurrentAdmin())) notFound();
  const themes = await getThemeAdminRepository().list();

  return (
    <Stack gap={4}>
      <PageHeader title="Subcategorías" subtitle="Agrupan los diseños, numeran sus nombres automáticos y filtran el catálogo. El orden de esta lista es el de la tienda." />

      <Card padding="none">
        {themes.length ? (
          <DataTable
            caption="Subcategorías"
            captionHidden
            rows={themes}
            rowKey={(theme) => theme.id}
            columns={[
              {
                key: "label",
                header: "Nombre",
                rowHeader: true,
                cell: (theme) => (
                  <Button href={`${LIST}/${theme.id}`} variant="tertiary" size="sm">
                    {theme.label}
                  </Button>
                ),
              },
              { key: "designs", header: "Diseños", align: "end", cell: (theme) => theme.designCount },
              { key: "published", header: "Publicados", align: "end", cell: (theme) => theme.publishedCount },
              {
                key: "status",
                header: "Estado",
                cell: (theme) => <Badge tone={theme.active ? "success" : "neutral"}>{theme.active ? "Activa" : "Archivada"}</Badge>,
              },
              {
                key: "order",
                header: "Orden",
                align: "end",
                nowrap: true,
                cell: (theme, index) => (
                  <form action={moveThemeAction}>
                    <input type="hidden" name="themeId" value={theme.id} />
                    <Inline gap={1}>
                      <Button type="submit" name="direction" value="up" size="sm" disabled={index === 0} aria-label={`Subir ${theme.label}`}>
                        ↑
                      </Button>
                      <Button type="submit" name="direction" value="down" size="sm" disabled={index === themes.length - 1} aria-label={`Bajar ${theme.label}`}>
                        ↓
                      </Button>
                    </Inline>
                  </form>
                ),
              },
            ]}
          />
        ) : (
          <EmptyState heading="Todavía no hay subcategorías">Creá la primera con el formulario de abajo.</EmptyState>
        )}
      </Card>

      <Card title="Nueva subcategoría">
        <ThemeNameForm />
      </Card>
    </Stack>
  );
}

export default function ThemesPage() {
  return (
    <Suspense fallback={<p className="muted">Cargando subcategorías…</p>}>
      <ThemeList />
    </Suspense>
  );
}
