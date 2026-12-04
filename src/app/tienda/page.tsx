import type { Metadata } from "next";
import { Suspense } from "react";
import { shopDesigns } from "@/app/disenos/offer";
import { DesignTile, type DesignCard } from "@/components/designs/design-grid";
import { PageIntro } from "@/components/page-intro";
import { ProductCard } from "@/components/product-card";
import { Shop } from "@/components/shop";
import type { Product } from "@/data/products";
import type { TemplateOverrides } from "@/lib/designs/mockups";
import { getMockupTemplateOverrides, getShopProducts, getStorefrontCategories, getStorefrontDesigns, getStorefrontProducts } from "@/server/storefront";
import { forClient } from "@/lib/catalog";

export const metadata: Metadata = {
  title: "Tienda",
  description: "Catálogo de Sublime: calcos, packs de stickers, remeras, planchas DTF, vinilos y productos a medida.",
  alternates: { canonical: "/tienda" },
};

/** Static fallback while the URL-driven filters load: the full catalog, unfiltered. */
function CatalogFallback({ products, designs, overrides }: { products: Product[]; designs: Record<string, DesignCard>; overrides: TemplateOverrides }) {
  return (
    <ul className="product-grid">
      {products.map((product) => (
        <li key={product.id}>
          {designs[product.id] ? <DesignTile card={designs[product.id]} overrides={overrides} /> : <ProductCard product={product} headingLevel="h2" />}
        </li>
      ))}
    </ul>
  );
}

export default async function TiendaPage() {
  const [all, categories, designs, catalog, overrides] = await Promise.all([
    getShopProducts(),
    getStorefrontCategories(),
    getStorefrontDesigns(),
    getStorefrontProducts(),
    getMockupTemplateOverrides(),
  ]);
  const { items, cards } = shopDesigns(designs, catalog);
  // The grid and its search only need names, tags, prices and the cover photo.
  const products = [...all.map((product) => forClient(product, { tags: true })), ...items];
  return (
    <main id="contenido" className="page">
      <PageIntro
        kicker="Catálogo"
        title={
          <>
            TIENDA <em>SUBLIME.</em>
          </>
        }
      >
        <p>
          {products.length} productos: calcos, packs, remeras, DTF, vinilos y encargos a medida. Los stickers del catálogo
          también se buscan por código.
        </p>
      </PageIntro>
      <Suspense fallback={<CatalogFallback products={products} designs={cards} overrides={overrides} />}>
        <Shop products={products} categories={categories} designs={cards} overrides={overrides} />
      </Suspense>
    </main>
  );
}
