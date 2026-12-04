import type { Product } from "../../data/products";
import { SUPPORT_PRODUCT_KIND } from "../catalog-kinds.ts";
import type { MockupKind } from "./kinds.ts";

type ListedDesign = {
  id: string;
  slug: string;
  name: string;
  description: string;
  categoryId: string | null;
  categoryLabel: string | null;
  imageUrl: string;
  themes: { slug: string; label: string }[];
};

/** A design as the shop grid and its filters see it, next to the individual products. */
export function designItem(design: ListedDesign, offer: { kinds: MockupKind[]; from: number | null }): Product {
  return {
    id: `design-${design.id}`,
    slug: design.slug,
    name: design.name,
    description: "",
    category: design.categoryId ?? "",
    ...(design.categoryLabel ? { categoryLabel: design.categoryLabel } : {}),
    theme: "grafico",
    price: offer.from,
    images: [{ src: design.imageUrl, alt: design.name }],
    tags: [],
    featured: false,
    isDemo: true,
    availableForDirectPurchase: offer.from !== null,
    requiresQuote: false,
    details: [],
    subcategories: design.themes,
    design: { kinds: [...new Set(offer.kinds.map((kind) => SUPPORT_PRODUCT_KIND[kind]))] },
  };
}
