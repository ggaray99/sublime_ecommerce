import type { DesignCard } from "@/components/designs/design-grid";
import type { Product } from "@/data/products";
import { garmentColors } from "@/lib/designs/mockups";
import { designItem } from "@/lib/designs/shop-items";
import type { MockupKind } from "@/lib/designs/kinds";
import { colorEnabled, type StorefrontDesign } from "@/server/designs/repository";

export type DesignBase = { kind: MockupKind; product: Product };

/** Lowest price a product sells at: its cheapest variant, or its own price. */
export function lowestPrice(product: Product): number | null {
  const prices = (product.variants ?? []).map((variant) => variant.price).filter((price): price is number => price !== null);
  return prices.length ? Math.min(...prices) : product.price;
}

/**
 * The base products a design is sold on, in kind order, resolved against the
 * store catalog (which keeps the blanks), and the lowest price among them. Each
 * product keeps only the variants in a color enabled for the design; a product
 * whose variants are all in disabled colors is left out.
 */
export function designOffer(design: StorefrontDesign, products: Product[]): { bases: DesignBase[]; from: number | null } {
  const byId = new Map(products.map((product) => [product.id, product]));
  const bases = design.bases.flatMap(({ kind, productId, colors }) => {
    const product = byId.get(productId);
    if (!product) return [];
    if (!product.variants?.length) return [{ kind, product }];
    const variants = product.variants.filter((variant) => colorEnabled(colors, variant.options));
    return variants.length ? [{ kind, product: { ...product, variants } }] : [];
  });
  const prices = bases.map(({ product }) => lowestPrice(product)).filter((price): price is number => price !== null);
  return { bases, from: prices.length ? Math.min(...prices) : null };
}

/** The published designs that can be bought now, as catalog cards. */
export function designCards(designs: StorefrontDesign[], products: Product[]): DesignCard[] {
  return designs.flatMap((design) => {
    const { bases, from } = designOffer(design, products);
    if (!bases.length) return [];
    return [
      {
        id: design.id,
        slug: design.slug,
        name: design.name,
        categoryLabel: design.categoryLabel,
        imageUrl: design.imageUrl,
        width: design.width,
        height: design.height,
        from,
        // designOffer keeps only the variants in colors enabled for the design.
        bases: bases.map(({ kind, product }) => ({ kind, colors: garmentColors(product.variants ?? []) })),
        themes: design.themes,
      },
    ];
  });
}

/** The designs as shop items, with the card of each by item id. */
export function shopDesigns(designs: StorefrontDesign[], products: Product[]): { items: Product[]; cards: Record<string, DesignCard> } {
  const byId = new Map(designs.map((design) => [design.id, design]));
  const cards = designCards(designs, products);
  const items = cards.map((card) => designItem(byId.get(card.id)!, { kinds: card.bases.map((base) => base.kind), from: card.from }));
  return { items, cards: Object.fromEntries(cards.map((card, index) => [items[index].id, card])) };
}
