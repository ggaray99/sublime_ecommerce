"use client";

import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { useDeferredValue, useEffect, useId, useMemo, useRef, useState } from "react";
import type { Category } from "@/data/categories";
import type { Product } from "@/data/products";
import { PRODUCT_FILTERS } from "@/lib/catalog-kinds";
import type { TemplateOverrides } from "@/lib/designs/mockups";
import {
  defaultFilters,
  filterProducts,
  filtersToSearch,
  parseFilters,
  sortOptions,
  typeOptions,
  type CatalogFilters,
} from "@/lib/catalog";
import { DesignTile, type DesignCard } from "./designs/design-grid";
import { ProductCard } from "./product-card";

type ShopProps = {
  products: Product[];
  categories: Category[];
  /** The card of every item that is a design, by item id. */
  designs?: Record<string, DesignCard>;
  overrides?: TemplateOverrides;
};

/** Subcategories present in the items, by name. */
const subcategoriesOf = (products: readonly Product[]) =>
  [...new Map(products.flatMap((product) => product.subcategories ?? []).map((s) => [s.slug, s])).values()].sort((a, b) =>
    a.label.localeCompare(b.label, "es"),
  );

/** `products` and `categories` come from the server (database where connected). */
export function Shop({ products, categories, designs = {}, overrides = {} }: ShopProps) {
  const subcategories = useMemo(() => subcategoriesOf(products), [products]);
  const valid = useMemo(
    () => ({ categories: categories.map((category) => category.id), subcategories: subcategories.map((s) => s.slug) }),
    [categories, subcategories],
  );
  const searchParams = useSearchParams();
  const filters = useMemo(() => parseFilters(searchParams, valid), [searchParams, valid]);
  const id = useId();

  // The search box keeps a local draft so typing never waits for the URL.
  // When the URL query changes from elsewhere (links, back button), adopt it.
  const [draft, setDraft] = useState(filters.query);
  const [urlQuery, setUrlQuery] = useState(filters.query);
  if (filters.query !== urlQuery) {
    setUrlQuery(filters.query);
    setDraft(filters.query);
  }

  // The input updates at once; the grid follows as a lower-priority render that
  // React can drop when the next key arrives.
  const query = useDeferredValue(draft);
  const view = useMemo(() => ({ ...filters, query }), [filters, query]);
  const results = useMemo(() => filterProducts(products, view), [products, view]);

  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    const pending = timer;
    return () => clearTimeout(pending.current);
  }, []);

  // Native history updates keep the URL shareable without a server round trip;
  // Next.js syncs useSearchParams with replaceState. Reading the live URL avoids
  // stale closures when the debounced search write lands after another change.
  const writeUrl = (patch: Partial<CatalogFilters>) => {
    if (window.location.pathname !== "/tienda") return;
    const current = parseFilters(new URLSearchParams(window.location.search), valid);
    window.history.replaceState(null, "", `/tienda${filtersToSearch({ ...current, ...patch })}`);
  };

  const update = (patch: Partial<CatalogFilters>) => {
    if (patch.query !== undefined) {
      clearTimeout(timer.current);
      setDraft(patch.query);
    }
    writeUrl(patch);
  };

  const onQueryChange = (value: string) => {
    setDraft(value);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => writeUrl({ query: value }), 300);
  };

  // Only the subcategories of the chosen category.
  const offered = useMemo(
    () => (filters.category === "todas" ? subcategories : subcategoriesOf(products.filter((p) => p.category === filters.category))),
    [filters.category, products, subcategories],
  );

  const active = filtersToSearch({ ...view, sort: defaultFilters.sort }) !== "";

  return (
    <div className="shop">
      <div className="category-chips" role="group" aria-label="Filtrar por categoría">
        <button type="button" aria-pressed={filters.category === "todas"} onClick={() => update({ category: "todas", subcategory: "todas" })}>
          Todo
        </button>
        {categories.map((category) => (
          <button
            type="button"
            key={category.id}
            aria-pressed={filters.category === category.id}
            onClick={() => update({ category: category.id, subcategory: "todas" })}
          >
            {category.label}
          </button>
        ))}
      </div>

      <form className="filters" role="search" aria-label="Filtros del catálogo" onSubmit={(event) => event.preventDefault()}>
        <div className="field field--search">
          <label htmlFor={`${id}-q`}>Buscar</label>
          <input
            id={`${id}-q`}
            type="search"
            value={draft}
            placeholder="Nombre, etiqueta o código: flores, mate, 088…"
            onChange={(event) => onQueryChange(event.target.value)}
            autoComplete="off"
          />
        </div>
        <div className="field">
          <label htmlFor={`${id}-category`}>Categoría</label>
          <select
            id={`${id}-category`}
            value={filters.category}
            onChange={(event) => update({ category: event.target.value as CatalogFilters["category"], subcategory: "todas" })}
          >
            <option value="todas">Todas</option>
            {categories.map((category) => (
              <option key={category.id} value={category.id}>
                {category.label}
              </option>
            ))}
          </select>
        </div>
        {offered.length > 0 && (
          <div className="field">
            <label htmlFor={`${id}-subcategory`}>Subcategoría</label>
            <select id={`${id}-subcategory`} value={filters.subcategory} onChange={(event) => update({ subcategory: event.target.value })}>
              <option value="todas">Todas</option>
              {offered.map((subcategory) => (
                <option key={subcategory.slug} value={subcategory.slug}>
                  {subcategory.label}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className="field">
          <label htmlFor={`${id}-product`}>Producto</label>
          <select
            id={`${id}-product`}
            value={filters.product}
            onChange={(event) => update({ product: event.target.value as CatalogFilters["product"] })}
          >
            <option value="todos">Todos</option>
            {PRODUCT_FILTERS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor={`${id}-type`}>Forma de compra</label>
          <select
            id={`${id}-type`}
            value={filters.type}
            onChange={(event) => update({ type: event.target.value as CatalogFilters["type"] })}
          >
            <option value="todos">Todas</option>
            {typeOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor={`${id}-sort`}>Ordenar por</label>
          <select
            id={`${id}-sort`}
            value={filters.sort}
            onChange={(event) => update({ sort: event.target.value as CatalogFilters["sort"] })}
          >
            {sortOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
      </form>

      <div className="results-bar">
        <p role="status" aria-live="polite">
          {results.length === 1 ? "1 producto" : `${results.length} productos`}
        </p>
        {active && (
          <button type="button" className="link-button" onClick={() => update({ ...defaultFilters, sort: filters.sort })}>
            Limpiar filtros
          </button>
        )}
      </div>

      {results.length ? (
        <ul className="product-grid">
          {results.map((product, index) => (
            <li key={product.id}>
              {designs[product.id] ? (
                <DesignTile card={designs[product.id]} overrides={overrides} preload={index < 2} />
              ) : (
                <ProductCard product={product} headingLevel="h2" preload={index < 2} />
              )}
            </li>
          ))}
        </ul>
      ) : (
        <div className="empty-state">
          <h2>No encontramos coincidencias.</h2>
          <p>Probá con otra palabra o quitá algún filtro. Si no existe lo que buscás, pedinos un encargo a medida.</p>
          <div className="actions">
            <button type="button" className="btn btn--acid" onClick={() => update(defaultFilters)}>
              Ver todo el catálogo
            </button>
            <Link className="btn btn--ghost" href="/encargos">
              Pedir un personalizado
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
