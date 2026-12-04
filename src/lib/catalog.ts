import { categoryById, type CategoryId } from "../data/categories.ts";
import type { Product } from "../data/products";
import { PRODUCT_FILTERS, type ProductFilter } from "./catalog-kinds.ts";

export type ProductType = "estandar" | "personalizado" | "oferta";
export type SortOption = "destacados" | "nombre-asc" | "nombre-desc" | "precio-asc" | "precio-desc";

export type CatalogFilters = {
  query: string;
  category: CategoryId | "todas";
  type: ProductType | "todos";
  product: ProductFilter | "todos";
  /** A subcategory slug. */
  subcategory: string;
  sort: SortOption;
};

export const defaultFilters: CatalogFilters = {
  query: "",
  category: "todas",
  type: "todos",
  product: "todos",
  subcategory: "todas",
  sort: "destacados",
};

export const sortOptions: { value: SortOption; label: string }[] = [
  { value: "destacados", label: "Destacados primero" },
  { value: "nombre-asc", label: "Nombre: A → Z" },
  { value: "nombre-desc", label: "Nombre: Z → A" },
  { value: "precio-asc", label: "Precio: menor a mayor" },
  { value: "precio-desc", label: "Precio: mayor a menor" },
];

export const typeOptions: { value: ProductType; label: string }[] = [
  { value: "estandar", label: "Estándar (al carrito)" },
  { value: "personalizado", label: "Personalizado (a presupuestar)" },
  { value: "oferta", label: "En oferta" },
];

/** A product sale is running: the store shows the regular price crossed out. */
export const isOnSale = (product: Pick<Product, "price" | "regularPrice">) =>
  product.price !== null && product.regularPrice !== undefined && product.regularPrice > product.price;

/** URL keys used by /tienda. Kept in Spanish so shared links read naturally. */
const keys = { query: "q", category: "categoria", type: "tipo", product: "producto", subcategory: "subcategoria", sort: "orden" } as const;

type ParamReader = { get(name: string): string | null };

export function parseFilters(
  params: ParamReader,
  valid: { categories: readonly string[]; subcategories: readonly string[] },
): CatalogFilters {
  const pick = <T extends string>(value: string | null, allowed: readonly string[], fallback: T): T =>
    value !== null && allowed.includes(value) ? (value as T) : fallback;

  return {
    query: (params.get(keys.query) ?? "").slice(0, 80),
    category: pick(params.get(keys.category), valid.categories, defaultFilters.category),
    type: pick(params.get(keys.type), typeOptions.map((option) => option.value), defaultFilters.type),
    product: pick(params.get(keys.product), PRODUCT_FILTERS.map((option) => option.value), defaultFilters.product),
    subcategory: pick(params.get(keys.subcategory), valid.subcategories, defaultFilters.subcategory),
    sort: pick(params.get(keys.sort), sortOptions.map((option) => option.value), defaultFilters.sort),
  };
}

/** Serializes filters to a query string, omitting default values. */
export function filtersToSearch(filters: CatalogFilters): string {
  const params = new URLSearchParams();
  const query = filters.query.trim();
  if (query) params.set(keys.query, query);
  if (filters.category !== defaultFilters.category) params.set(keys.category, filters.category);
  if (filters.type !== defaultFilters.type) params.set(keys.type, filters.type);
  if (filters.product !== defaultFilters.product) params.set(keys.product, filters.product);
  if (filters.subcategory !== defaultFilters.subcategory) params.set(keys.subcategory, filters.subcategory);
  if (filters.sort !== defaultFilters.sort) params.set(keys.sort, filters.sort);
  const search = params.toString();
  return search ? `?${search}` : "";
}

/** Lowercases and strips accents so "futbol" matches "fútbol". */
export function normalize(text: string): string {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
}

const byName = (a: Product, b: Product) => a.name.localeCompare(b.name, "es");

/** Quoted products (price null) always go last when sorting by price. */
const byPrice = (direction: 1 | -1) => (a: Product, b: Product) => {
  if (a.price === null && b.price === null) return byName(a, b);
  if (a.price === null) return 1;
  if (b.price === null) return -1;
  return (a.price - b.price) * direction || byName(a, b);
};

/** Normalized search text per product, computed once (products are immutable props). */
const searchText = new WeakMap<Product, string>();
const haystackOf = (product: Product) => {
  let text = searchText.get(product);
  if (text === undefined) {
    text = normalize(`${product.name} ${product.tags.join(" ")} ${(product.subcategories ?? []).map((s) => s.label).join(" ")} ${product.code ?? ""}`);
    searchText.set(product, text);
  }
  return text;
};

/** A design belongs to "Diseños" and to every product type it can be ordered as. */
const isProduct = (product: Product, filter: ProductFilter) =>
  product.design ? filter === "diseno" || product.design.kinds.includes(filter as never) : (product.productType ?? "otro") === filter;

export function filterProducts(products: readonly Product[], filters: CatalogFilters): Product[] {
  const terms = normalize(filters.query).split(/\s+/).filter(Boolean);

  const result = products.filter((product) => {
    if (filters.category !== "todas" && product.category !== filters.category) return false;
    if (filters.subcategory !== "todas" && !product.subcategories?.some((s) => s.slug === filters.subcategory)) return false;
    if (filters.product !== "todos" && !isProduct(product, filters.product)) return false;
    if (filters.type === "estandar" && product.requiresQuote) return false;
    if (filters.type === "personalizado" && !product.requiresQuote) return false;
    if (filters.type === "oferta" && !isOnSale(product)) return false;
    if (!terms.length) return true;
    const haystack = haystackOf(product);
    return terms.every((term) => haystack.includes(term));
  });

  switch (filters.sort) {
    case "nombre-asc":
      return result.sort(byName);
    case "nombre-desc":
      return result.sort((a, b) => byName(b, a));
    case "precio-asc":
      return result.sort(byPrice(1));
    case "precio-desc":
      return result.sort(byPrice(-1));
    default:
      return result.sort((a, b) => Number(b.featured) - Number(a.featured));
  }
}

/** How many shop items (products and designs) each category has. */
export function countByCategory(items: readonly Pick<Product, "category">[]): Map<string, number> {
  const count = new Map<string, number>();
  for (const item of items) count.set(item.category, (count.get(item.category) ?? 0) + 1);
  return count;
}

export function relatedProducts(products: readonly Product[], product: Product, limit = 4): Product[] {
  const others = products.filter((candidate) => candidate.id !== product.id);
  const score = (candidate: Product) =>
    (candidate.category === product.category ? 2 : 0) + (candidate.theme === product.theme ? 1 : 0);
  return others
    .map((candidate, index) => ({ candidate, index, score: score(candidate) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, limit)
    .map((entry) => entry.candidate);
}

/** True when the product tracks stock and none is available (database catalog only). */
export const isOutOfStock = (product: Pick<Product, "stock">) => product.stock === 0;

/** Category name: from the database when available, otherwise from the static list. */
export const categoryLabelOf = (product: Pick<Product, "category" | "categoryLabel">) =>
  product.categoryLabel ?? categoryById(product.category)?.label ?? product.category;

/** True when the product comes in variants whose prices differ (shown as "desde $ X"). */
export const hasPriceRange = (product: Pick<Product, "variants">) =>
  new Set((product.variants ?? []).map((variant) => variant.price)).size > 1;

/**
 * A product as client components need it (shop grid, cart, checkout): no
 * description, details or extra photos. Keeps the page payload small; `tags`
 * stay only where the shop search uses them.
 */
export const forClient = (product: Product, options: { tags?: boolean } = {}): Product => ({
  ...product,
  description: "",
  details: [],
  images: product.images.slice(0, 1),
  tags: options.tags ? product.tags : [],
  ...(options.tags || !product.subcategories ? {} : { subcategories: [] }),
});
