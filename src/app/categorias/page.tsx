import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { shopDesigns } from "@/app/disenos/offer";
import { PageIntro } from "@/components/page-intro";
import { countByCategory } from "@/lib/catalog";
import { getShopProducts, getStorefrontCategories, getStorefrontDesigns, getStorefrontProducts } from "@/server/storefront";

export const metadata: Metadata = {
  title: "Categorías",
  description: "Calcos y stickers, packs, indumentaria, DTF, vinilos y personalizados: los formatos de Sublime.",
  alternates: { canonical: "/categorias" },
};

export default async function CategoriasPage() {
  const [products, categories, designs, catalog] = await Promise.all([getShopProducts(), getStorefrontCategories(), getStorefrontDesigns(), getStorefrontProducts()]);
  // The same items each category page lists.
  const counts = countByCategory([...products, ...shopDesigns(designs, catalog).items]);
  return (
    <main id="contenido" className="page page--light">
      <PageIntro kicker="Formatos" title="CATEGORÍAS." tone="light">
        <p>Distintas maneras de llevar un diseño a un objeto.</p>
      </PageIntro>
      <ul className="category-list">
        {categories.map((category) => {
          const count = counts.get(category.id) ?? 0;
          return (
            <li key={category.id} className="category-row">
              <Image src={category.image} alt="" width={800} height={800} sizes="(max-width: 767px) 100vw, 320px" />
              <div>
                <h2>{category.label}</h2>
                <p>{category.description}</p>
                <p className="muted">
                  {count} {count === 1 ? "producto" : "productos"}
                </p>
                <Link className="btn btn--coal" href={`/categorias/${category.id}`}>
                  Ver {category.label.toLowerCase()}
                </Link>
              </div>
            </li>
          );
        })}
      </ul>
    </main>
  );
}
