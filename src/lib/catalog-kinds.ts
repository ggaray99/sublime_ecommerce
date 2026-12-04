import type { MockupKind } from "./designs/kinds.ts";

/** What an item is, as the buyer filters it. The database keeps the same list (0037). */
export const PRODUCT_KINDS = ["sticker", "remera", "taza", "pack", "otro"] as const;
export type ProductKind = (typeof PRODUCT_KINDS)[number];

export const PRODUCT_KIND_LABELS: Record<ProductKind, string> = {
  sticker: "Sticker",
  remera: "Remera",
  taza: "Taza",
  pack: "Pack",
  otro: "Otro",
};

/** The product filter: the types, plus designs as their own group. */
export type ProductFilter = ProductKind | "diseno";

export const PRODUCT_FILTERS: { value: ProductFilter; label: string }[] = [
  { value: "sticker", label: "Stickers" },
  { value: "remera", label: "Remeras" },
  { value: "taza", label: "Tazas" },
  { value: "pack", label: "Packs" },
  { value: "diseno", label: "Diseños" },
  { value: "otro", label: "Otros" },
];

/** The product type a design counts as on each support. */
export const SUPPORT_PRODUCT_KIND: Record<MockupKind, ProductKind> = {
  tshirt: "remera",
  oversize: "remera",
  tank: "remera",
  mug: "taza",
  sticker: "sticker",
};
