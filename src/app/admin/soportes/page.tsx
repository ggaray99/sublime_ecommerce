import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { AdminUnavailable, productStatusLabel } from "@/components/admin/shared";
import { PageIntro } from "@/components/page-intro";
import { MOCKUP_KIND_LABELS, MOCKUP_KINDS } from "@/lib/designs/kinds";
import { mockupTemplate, slotKey, TEMPLATE_SLOTS, type TemplateOverrides } from "@/lib/designs/mockups";
import type { AdminProduct } from "@/server/admin/repository";
import type { ProductStatus } from "@/server/admin/validation";
import { adminAvailable, getAdminRepository, getCurrentAdmin, getDesignRepository, getMockupTemplateRepository, getSupportRepository } from "@/server/admin/session";
import { SUPPORT_CATEGORY } from "@/lib/designs/supports";
import { MockupBaseForm, SupportForm, type BaseOption, type SupportValues } from "./base-form";

export const metadata: Metadata = {
  title: "Soportes · Administración",
  robots: { index: false, follow: false },
};

/** Every product, by name, for the base pickers (the admin search pages through 200 at a time). */
async function allProducts(): Promise<AdminProduct[]> {
  const repository = getAdminRepository();
  const products: AdminProduct[] = [];
  for (let page = 1; ; page++) {
    const result = await repository.searchProducts({ query: "", sort: "nombre", page, pageSize: 200 });
    products.push(...result.items);
    if (page >= result.pages) return products;
  }
}

const statusLabel = (status: string) => productStatusLabel[status as ProductStatus] ?? status;

async function MockupBases() {
  await connection();
  if (!adminAvailable()) return <AdminUnavailable />;
  if (!(await getCurrentAdmin())) notFound();
  const [bases, products, templates, supports] = await Promise.all([
    getDesignRepository().listMockupBases(),
    allProducts(),
    getMockupTemplateRepository().listTemplates(),
    Promise.all(MOCKUP_KINDS.map(async (kind) => [kind, await getSupportRepository().getSupport(kind)] as const)),
  ]);
  const settings = new Map(supports);
  const overrides: TemplateOverrides = Object.fromEntries(
    templates.map((template) => [slotKey(template), { src: template.imageUrl, area: template.area, ...(template.warp ? { warp: template.warp } : {}) }]),
  );
  const options: BaseOption[] = products.filter((product) => product.categoryId !== SUPPORT_CATEGORY).map((product) => ({ value: product.id, label: `${product.name} (${statusLabel(product.status)})` }));

  return (
    <div className="account">
      <section className="account__section" aria-labelledby="soportes-title">
        <h2 id="soportes-title">Soportes</h2>
        <p>
          Configurá una sola vez cada soporte: su precio, talles y colores. Todos los diseños que lo ofrezcan se venden así, por
          pedido y sin contar stock.
        </p>
        <p className="muted">
          Cada soporte trae imágenes de demostración; podés reemplazar cada color y lado por una foto propia y marcar dónde va la estampa.
        </p>
        <ul className="address-list soportes-list">
          {MOCKUP_KINDS.map((kind) => {
            const base = bases[kind];
            const template = mockupTemplate(kind, "light", "front", overrides);
            const slots = TEMPLATE_SLOTS.filter((slot) => slot.kind === kind).length;
            const own = templates.filter((stored) => stored.kind === kind).length;
            const support = settings.get(kind);
            const custom = base && !support;
            const current: SupportValues = {
              price: support ? String(support.priceMinor / 100).replace(".", ",") : "",
              sizes: support?.sizes.join(", ") ?? "",
              colors: support?.colors.join(", ") ?? "",
            };
            return (
              <li key={kind} className="address-card">
                <Image src={template.src} alt="" width={240} height={240} className="image-admin__thumb" />
                <p className="address-card__title">
                  {MOCKUP_KIND_LABELS[kind]}
                  {!base && <span className="badge badge--pending">Sin configurar</span>}
                  <span className={`badge ${own ? "badge--ok" : "badge--pending"}`}>
                    {own ? `${own} de ${slots} ${slots === 1 ? "imagen propia" : "imágenes propias"}` : "Imágenes originales"}
                  </span>
                </p>
                {!base && <p className="muted">Los diseños no se pueden comprar en este soporte hasta que le pongas precio.</p>}
                {custom && (
                  <p className="muted">
                    Hoy usa el producto <Link href={`/admin/productos/${base.legacyId}`}>{base.name}</Link> · {statusLabel(base.status)}. Si guardás un
                    precio acá, ese producto vuelve a venderse suelto en la tienda.
                  </p>
                )}
                <SupportForm kind={kind} current={current} />
                <details>
                  <summary>Avanzado: vender con un producto propio (con stock)</summary>
                  <MockupBaseForm kind={kind} label={MOCKUP_KIND_LABELS[kind]} current={custom ? base.legacyId : ""} options={options} />
                </details>
                <p>
                  <Link className="btn btn--ghost" href={`/admin/soportes/${kind}`}>
                    Editar imágenes
                  </Link>
                </p>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}

export default function AdminMockupBasesPage() {
  return (
    <main id="contenido" className="page page--light">
      <PageIntro kicker="Administración" title="Soportes" tone="light">
        <p>Precio, talles y colores de cada soporte de los diseños. Cada cambio queda registrado con quién lo hizo.</p>
      </PageIntro>
      <Suspense fallback={<p className="panel panel--muted">Cargando…</p>}>
        <MockupBases />
      </Suspense>
    </main>
  );
}
