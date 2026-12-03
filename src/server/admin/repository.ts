import { randomBytes } from "node:crypto";
import type { QueryFn } from "../customers/repository.ts";
import type { NameSource } from "../../lib/naming.ts";
import { autoNameSql, createNamingRepository, nameCtes, nameParams } from "../naming/repository.ts";
import { LOW_STOCK, PAGE_SIZE, type ProductSearch } from "./product-search.ts";
import type { ProductCreateInput, ProductStatus, ProductUpdateInput, StockCountInput } from "./validation.ts";

export type AdminRole = "owner" | "editor";
export type Admin = { authUserId: string; email: string; role: AdminRole };

export type AdminProduct = {
  id: string;
  name: string;
  slug: string;
  description: string;
  categoryId: string;
  theme: string;
  tags: string[];
  details: string[];
  featured: boolean;
  catalogCode: string | null;
  sku: string;
  status: ProductStatus;
  requiresQuote: boolean;
  priceMinor: number | null;
  trackStock: boolean;
  onHand: number;
  reserved: number;
  /** First image, or the category image when the product has none. */
  coverUrl: string;
  /** Latest change to the product, its price or its stock. */
  updatedAt: Date;
  /** Option names (e.g. ["Talle"]); empty for single-variant products. */
  optionNames: string[];
  variantCount: number;
  /**
   * The category the product was numbered in and its number (odd/tasks/auto-naming.md);
   * both null for products created without a number. Historical: they never change,
   * whatever the current category or name. API v1 does not expose them.
   */
  nameCategoryId: string | null;
  /** The current label of `nameCategoryId`. */
  nameCategoryLabel: string | null;
  nameNumber: number | null;
  nameSource: NameSource;
};

export type StockMovement = { id: string; sku: string; deltaOnHand: number; reason: string; actor: string; note: string; createdAt: Date };
export type AuditEntry = {
  id: string;
  actorEmail: string;
  action: string;
  entity: string;
  entityId: string;
  changes: Record<string, unknown>;
  createdAt: Date;
  /** Page of the record, when the entry links to one (order events). */
  href?: string;
};

export type AuditEntity = "product" | "order" | "inventory" | "admin" | "category" | "integration" | "shipping" | "point" | "home" | "settings" | "promotion" | "design" | "customer";
const AUDIT_ENTITY_ID = /^[a-z0-9-]{1,40}$/;

/**
 * A row of the admin list: the product plus what the list shows and the
 * product page does not need. API v1 maps fields one by one (toApiProduct),
 * so these never reach its responses.
 */
export type AdminProductListItem = AdminProduct & {
  /** The product's own "stock bajo" threshold; null = LOW_STOCK. */
  lowStockThreshold: number | null;
  /** Lowest and highest price over the active variants (null when none has one). */
  minPriceMinor: number | null;
  maxPriceMinor: number | null;
};

export type ProductSearchResult = { items: AdminProductListItem[]; total: number; page: number; pageSize: number; pages: number };

/** Option counts for the filter sidebar, over the whole catalog. */
export type ProductFacets = {
  total: number;
  status: Record<ProductStatus, number>;
  stock: { con: number; sin: number; bajo: number; pedido: number };
  images: { con: number; sin: number };
  featured: { si: number; no: number };
  categories: Record<string, number>;
  themes: Record<string, number>;
};

/** Whitelisted ORDER BY clauses; user input never reaches SQL text. */
const SORTS: Record<ProductSearch["sort"], string> = {
  orden: "p.sort_order, p.name",
  nombre: "p.name, p.legacy_id",
  "precio-asc": "v.price_minor ASC NULLS LAST, p.name",
  "precio-desc": "v.price_minor DESC NULLS LAST, p.name",
  "stock-asc": "v.track_stock DESC, (coalesce(i.on_hand, 0) - coalesce(i.reserved, 0)), p.name",
  modificado: "p.updated_at DESC, p.legacy_id",
};

const AVAILABLE = "(coalesce(i.on_hand, 0) - coalesce(i.reserved, 0))";
const HAS_IMAGES = "EXISTS (SELECT 1 FROM product_images im WHERE im.product_id = p.id)";

type AdminDataErrorCode = "not_found" | "untracked" | "below_reserved" | "conflict" | "restock_decrease";

export class AdminDataError extends Error {
  readonly code: AdminDataErrorCode;

  constructor(code: AdminDataErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

type ProductRow = {
  legacy_id: string;
  name: string;
  slug: string;
  description: string;
  category_id: string;
  theme: string;
  tags: string[];
  details: string[];
  featured: boolean;
  catalog_code: string | null;
  sku: string;
  status: ProductStatus;
  requires_quote: boolean;
  price_minor: string | number | null;
  track_stock: boolean;
  on_hand: number | null;
  reserved: number | null;
  cover_url: string | null;
  updated_at: Date;
  option_names: string[];
  variant_count: number;
  name_category_id: string | null;
  name_category_label: string | null;
  name_number: number | null;
  name_source: NameSource;
};

const toProduct = (row: ProductRow): AdminProduct => ({
  id: row.legacy_id,
  name: row.name,
  slug: row.slug,
  description: row.description,
  categoryId: row.category_id,
  theme: row.theme,
  tags: row.tags,
  details: row.details,
  featured: row.featured,
  catalogCode: row.catalog_code,
  sku: row.sku,
  status: row.status,
  requiresQuote: row.requires_quote,
  // bigint arrives as a string; prices stay far below Number.MAX_SAFE_INTEGER.
  priceMinor: row.price_minor === null ? null : Number(row.price_minor),
  trackStock: row.track_stock,
  onHand: row.on_hand ?? 0,
  reserved: row.reserved ?? 0,
  coverUrl: row.cover_url || "/demo/categories/stickers.webp",
  updatedAt: new Date(row.updated_at),
  optionNames: row.option_names,
  variantCount: row.variant_count,
  nameCategoryId: row.name_category_id,
  nameCategoryLabel: row.name_category_label,
  nameNumber: row.name_number,
  nameSource: row.name_source,
});

type ProductListRow = ProductRow & {
  low_stock_threshold: number | null;
  min_price_minor: string | number | null;
  max_price_minor: string | number | null;
};

const toListItem = (row: ProductListRow): AdminProductListItem => ({
  ...toProduct(row),
  lowStockThreshold: row.low_stock_threshold,
  minPriceMinor: row.min_price_minor === null ? null : Number(row.min_price_minor),
  maxPriceMinor: row.max_price_minor === null ? null : Number(row.max_price_minor),
});

/** Stock summed over the product's active variants (one row per product). */
const ACTIVE_STOCK = `
  SELECT sum(inv.on_hand)::int AS on_hand, sum(inv.reserved)::int AS reserved, max(inv.updated_at) AS updated_at
  FROM product_variants pv JOIN inventory inv ON inv.variant_id = pv.id
  WHERE pv.product_id = p.id AND pv.active`;

/** `extra` adds read-only columns for one caller (the list); every other query selects the same columns as before. */
const selectProducts = (extra = "") => `
  SELECT p.legacy_id, p.name, p.slug, p.description, p.category_id, p.theme, p.tags, p.details, p.featured,
         p.catalog_code, v.sku, p.status, p.requires_quote, v.price_minor, v.track_stock, i.on_hand, i.reserved,
         p.option_names, p.name_category_id, p.name_number, p.name_source,
         (SELECT nc.label FROM categories nc WHERE nc.id = p.name_category_id) AS name_category_label,${extra}
         (SELECT count(*)::int FROM product_variants pv WHERE pv.product_id = p.id AND pv.active) AS variant_count,
         coalesce(
           (SELECT im.url FROM product_images im WHERE im.product_id = p.id ORDER BY im.sort_order LIMIT 1),
           nullif((SELECT c.image_url FROM categories c WHERE c.id = p.category_id), '')
         ) AS cover_url,
         greatest(p.updated_at, v.updated_at, coalesce(i.updated_at, p.updated_at)) AS updated_at
  FROM products p
  JOIN product_variants v ON v.product_id = p.id AND v.is_default
  LEFT JOIN LATERAL (${ACTIVE_STOCK}) i ON true`;

const SELECT_PRODUCTS = selectProducts();

const SELECT_LIST_PRODUCTS = selectProducts(`
         p.low_stock_threshold,
         (SELECT min(pv.price_minor) FROM product_variants pv WHERE pv.product_id = p.id AND pv.active) AS min_price_minor,
         (SELECT max(pv.price_minor) FROM product_variants pv WHERE pv.product_id = p.id AND pv.active) AS max_price_minor,`);

/** Public product ids look like p13, c088, x1a2b3c4d or base-remera (same shape as the products.legacy_id values); anything else never reaches SQL. */
const PRODUCT_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;

function assertProductId(productId: string) {
  if (!PRODUCT_ID.test(productId)) throw new AdminDataError("not_found", "El producto no existe.");
}

/** Public ids for new products: "x" + 8 base-36 characters (never collides with p13/c088). */
const newProductId = () => `x${[...randomBytes(8)].map((byte) => (byte % 36).toString(36)).join("")}`;

/** Escapes LIKE wildcards so a search for "50%" means the literal text. */
const likePattern = (value: string) => `%${value.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;

type PgError = { code?: string; constraint?: string; detail?: string } | null;
const isCheckViolation = (error: unknown) => (error as PgError)?.code === "23514";

/** Unique violations (slug, SKU, catalog code) become messages people can act on. */
function conflictError(error: unknown): AdminDataError | null {
  const pg = error as PgError;
  if (pg?.code === "23503" && `${pg.constraint ?? ""} ${pg.detail ?? ""}`.includes("category")) {
    return new AdminDataError("not_found", "La categoría elegida no existe.");
  }
  if (pg?.code !== "23505") return null;
  const where = `${pg.constraint ?? ""} ${pg.detail ?? ""}`;
  if (where.includes("slug")) return new AdminDataError("conflict", "Ya existe un producto con esa URL (slug).");
  if (where.includes("sku")) return new AdminDataError("conflict", "Ya existe un producto con ese SKU.");
  if (where.includes("catalog_code")) return new AdminDataError("conflict", "Ya existe un producto con ese código de catálogo.");
  return new AdminDataError("conflict", "Ya existe un producto con esos datos.");
}

const EDITABLE = [
  "name",
  "slug",
  "description",
  "categoryId",
  "theme",
  "tags",
  "details",
  "featured",
  "catalogCode",
  "status",
  "priceMinor",
] as const satisfies readonly (keyof ProductUpdateInput & keyof AdminProduct)[];

/** Only the fields that actually change, as { field: { before, after } }. */
export function productChanges(current: AdminProduct, next: ProductUpdateInput) {
  const changes: Record<string, { before: unknown; after: unknown }> = {};
  for (const key of EDITABLE) {
    if (JSON.stringify(current[key]) !== JSON.stringify(next[key])) changes[key] = { before: current[key], after: next[key] };
  }
  return changes;
}

/**
 * The rest of a product create, after the `product` CTE: the default variant, the
 * initial stock and its movement, and the audit entry (`changes` is its SQL).
 * Placeholders: $1 id, $7 requires quote, $13 SKU, $14 price, $15 initial stock,
 * $16/$17 actor, $18 the input as JSON (see createParams).
 */
const createTail = (changes: string) => `variant AS (
             INSERT INTO product_variants (product_id, sku, price_minor, track_stock, is_default)
             SELECT id, $13, $14::bigint, NOT $7::boolean, true FROM product
             RETURNING id, track_stock
           ),
           stock AS (
             INSERT INTO inventory (variant_id, on_hand) SELECT id, $15::int FROM variant WHERE track_stock
             RETURNING variant_id
           ),
           movement AS (
             INSERT INTO inventory_movements (variant_id, delta_on_hand, reason, actor, note)
             SELECT variant_id, $15::int, 'initial_count', $17, 'Alta del producto' FROM stock WHERE $15::int > 0
             RETURNING id
           )
           INSERT INTO audit_logs (actor_auth_user_id, actor_email, action, entity, entity_id, changes)
           SELECT $16, $17, 'product.create', 'product', $1, ${changes} FROM product`;

/** $1…$18 of a product create, in the order `createTail` and the `product` CTEs read them. */
const createParams = (actor: Admin, input: ProductCreateInput, productId: string, sku: string) => [
  productId,
  input.slug,
  input.name,
  input.description,
  input.categoryId,
  input.catalogCode,
  input.requiresQuote,
  input.status,
  input.tags,
  input.theme,
  input.featured,
  input.details,
  sku,
  input.requiresQuote ? null : input.priceMinor,
  input.initialStock,
  actor.authUserId,
  actor.email,
  JSON.stringify({ ...input, sku }),
];

/**
 * Catalog administration over the 0001/0003/0004 schema. Every change is a
 * single SQL statement (data-modifying CTEs), so the change, its stock movement
 * and its audit entry are committed together or not at all.
 */
export function createAdminRepository(sql: QueryFn) {
  async function getProduct(productId: string): Promise<AdminProduct> {
    assertProductId(productId);
    const [row] = (await sql.query(`${SELECT_PRODUCTS} WHERE p.legacy_id = $1`, [productId])) as ProductRow[];
    if (!row) throw new AdminDataError("not_found", "El producto no existe.");
    return toProduct(row);
  }

  /**
   * A product numbered in its category (odd/tasks/auto-naming.md): one statement
   * takes the number (src/server/naming), writes the product with its generated or
   * hand-written name, its variant, stock and audit entry. The category it is
   * numbered in is its category at create; later changes of category or name keep
   * the number. A blank slug comes from the final name; if another create takes that
   * slug at the same moment the statement is refused without consuming the number,
   * and it is retried (twice at most) so that it picks the next suffix.
   */
  async function createNumbered(actor: Admin, input: ProductCreateInput): Promise<AdminProduct> {
    const label = await createNamingRepository(sql).groupLabel("product", input.categoryId);
    if (label === null) throw new AdminDataError("not_found", "La categoría elegida no existe.");
    const name = nameParams(label, input.nameMode === "custom" ? input.name : null);
    const productId = newProductId();
    const sku = input.sku ?? `SUB-${productId.toUpperCase()}`;
    const params = createParams(actor, input, productId, sku);
    // $2 = the slug written by hand or NULL; $3 = the custom name or NULL (automatic).
    params[1] = input.slug || null;
    params[2] = name.custom;
    for (let attempt = 1; ; attempt++) {
      try {
        await sql.query(
          `WITH ${nameCtes("product", { group: "$5", label: "$19", custom: "$3", slugBase: "$20" })},
           product AS (
             INSERT INTO products (legacy_id, slug, name, description, category_id, catalog_code, requires_quote,
                                   status, tags, theme, featured, details, sort_order, name_category_id, name_number, name_source)
             SELECT $1, coalesce($2::text, named.slug), named.name, $4, $5, $6, $7, $8, $9::text[], $10, $11, $12::text[],
                    coalesce((SELECT max(sort_order) FROM products), 0) + 1, $5, named.name_number, named.name_source
             FROM named
             RETURNING id, name, slug, name_number
           ),
           ${createTail("$18::jsonb || jsonb_build_object('name', name, 'slug', slug, 'nameNumber', name_number)")}`,
          [...params, name.label, name.slugBase],
        );
        return getProduct(productId);
      } catch (error) {
        const pg = error as PgError;
        const slugTaken = pg?.code === "23505" && `${pg.constraint ?? ""}`.includes("slug");
        if (slugTaken && !input.slug && attempt < 3) continue;
        throw conflictError(error) ?? error;
      }
    }
  }

  /**
   * Writes a stock count: inventory, movement and audit in one statement. The
   * caller checked that the SKU tracks stock and the count covers its
   * reservations; the database still refuses a count below what is reserved.
   */
  /**
   * Sets a variant's physical stock to a counted value and records the difference
   * (docs/inventory-stabilization.md, 2-3). The row is locked (FOR UPDATE) and the
   * difference is computed against that locked value, so a concurrent count, sale or
   * reservation is never lost from the ledger; stock, movement and audit entry are
   * one statement (all or nothing). A restock can only add units.
   */
  async function recordCount(actor: Admin, productId: string, input: StockCountInput, sku: string): Promise<void> {
    // A variant counted for the first time gets its inventory row (0 units, no movement)
    // so the next statement always has a row to lock.
    await sql.query(
      `INSERT INTO inventory (variant_id, on_hand)
       SELECT v.id, 0 FROM products p JOIN product_variants v ON v.product_id = p.id AND v.sku = $2 AND v.track_stock
       WHERE p.legacy_id = $1
       ON CONFLICT (variant_id) DO NOTHING`,
      [productId, sku],
    );
    let rows: { previous: number | null; changed: number }[];
    try {
      rows = (await sql.query(
        `WITH target AS (
           SELECT v.id AS variant_id
           FROM products p
           JOIN product_variants v ON v.product_id = p.id AND v.sku = $7 AND v.track_stock
           WHERE p.legacy_id = $1
         ),
         locked AS (
           SELECT i.variant_id, i.on_hand AS previous FROM inventory i JOIN target t ON t.variant_id = i.variant_id FOR UPDATE OF i
         ),
         allowed AS (SELECT * FROM locked WHERE previous <> $2::int AND ($3::text <> 'restock' OR $2::int > previous)),
         counted AS (
           UPDATE inventory i SET on_hand = $2::int, updated_at = now() FROM allowed a WHERE i.variant_id = a.variant_id RETURNING i.variant_id
         ),
         movement AS (
           INSERT INTO inventory_movements (variant_id, delta_on_hand, reason, actor, note)
           SELECT variant_id, $2::int - previous, $3::text, $5::text, $4::text FROM allowed
           RETURNING id
         ),
         audit AS (
           INSERT INTO audit_logs (actor_auth_user_id, actor_email, action, entity, entity_id, changes)
           SELECT $6, $5::text, 'inventory.count', 'inventory', $1,
                  jsonb_build_object('before', previous, 'after', $2::int, 'reason', $3::text, 'note', $4::text, 'sku', $7::text)
           FROM allowed
         )
         SELECT (SELECT previous FROM locked) AS previous, (SELECT count(*) FROM allowed)::int AS changed`,
        [productId, input.onHand, input.reason, input.note, actor.email, actor.authUserId, sku],
      )) as { previous: number | null; changed: number }[];
    } catch (error) {
      // Below the reserved units (also when a reservation landed meanwhile): nothing was written.
      if (isCheckViolation(error)) throw new AdminDataError("below_reserved", "Hay unidades reservadas: el stock no puede ser menor.");
      throw error;
    }
    const [row] = rows;
    if (input.reason === "restock" && row?.previous !== null && row?.previous !== undefined && input.onHand < row.previous) {
      throw new AdminDataError("restock_decrease", `La reposición solo suma unidades (hay ${row.previous}). Para restar, usá Ajuste con un motivo.`);
    }
  }

  return {
    recordCount,

    /** Products behind many SKUs (product or variant SKUs) in two queries, keyed by SKU. */
    async getProductsBySkus(skus: readonly string[]): Promise<Map<string, AdminProduct>> {
      const valid = [...new Set(skus.filter((sku) => /^[A-Z0-9][A-Z0-9-]{1,39}$/.test(sku)))];
      if (!valid.length) return new Map();
      const owners = (await sql.query(
        "SELECT v.sku, p.legacy_id FROM product_variants v JOIN products p ON p.id = v.product_id WHERE v.sku = ANY ($1::text[])",
        [valid],
      )) as { sku: string; legacy_id: string }[];
      if (!owners.length) return new Map();
      const rows = (await sql.query(`${SELECT_PRODUCTS} WHERE p.legacy_id = ANY ($1::text[])`, [[...new Set(owners.map((owner) => owner.legacy_id))]])) as ProductRow[];
      const products = new Map(rows.map((row) => [row.legacy_id, toProduct(row)]));
      return new Map(owners.flatMap((owner) => (products.has(owner.legacy_id) ? [[owner.sku, products.get(owner.legacy_id)!] as const] : [])));
    },

    async findAdmin(authUserId: string): Promise<Admin | null> {
      const [row] = (await sql.query("SELECT auth_user_id, email, role FROM admin_users WHERE auth_user_id = $1", [
        authUserId,
      ])) as { auth_user_id: string; email: string; role: AdminRole }[];
      return row ? { authUserId: row.auth_user_id, email: row.email, role: row.role } : null;
    },

    /** Grants (or changes) a role. Used by scripts/admin-grant.mjs, never from the web. */
    async grantAdmin(target: { authUserId: string; email: string }, role: AdminRole, grantedBy: string): Promise<void> {
      await sql.query(
        `WITH upsert AS (
           INSERT INTO admin_users (auth_user_id, email, role, granted_by) VALUES ($1, $2, $3, $4)
           ON CONFLICT (auth_user_id) DO UPDATE SET role = EXCLUDED.role, email = EXCLUDED.email
           RETURNING auth_user_id
         )
         INSERT INTO audit_logs (actor_auth_user_id, actor_email, action, entity, entity_id, changes)
         SELECT 'script', $4, 'admin.grant', 'admin', auth_user_id, jsonb_build_object('email', $2::text, 'role', $3::text)
         FROM upsert`,
        [target.authUserId, target.email, role, grantedBy],
      );
    },

    getProduct,

    /** The API identifies products by SKU (stable and readable). */
    async getProductBySku(sku: string): Promise<AdminProduct> {
      if (!/^[A-Z0-9][A-Z0-9-]{1,39}$/.test(sku)) throw new AdminDataError("not_found", "El producto no existe.");
      const [row] = (await sql.query(
        `${SELECT_PRODUCTS} WHERE EXISTS (SELECT 1 FROM product_variants sv WHERE sv.product_id = p.id AND sv.sku = $1)`,
        [sku],
      )) as ProductRow[];
      if (!row) throw new AdminDataError("not_found", "El producto no existe.");
      return toProduct(row);
    },

    /** Filtered, sorted and paginated list for the admin; the database does the work. */
    async searchProducts(search: ProductSearch): Promise<ProductSearchResult> {
      const params = [
        search.query || null,
        search.query ? likePattern(search.query) : null,
        search.status ?? null,
        search.categoryId ?? null,
        search.theme ?? null,
        search.stock ?? null,
        search.images ?? null,
        search.featured ?? null,
        LOW_STOCK,
        search.updatedSince?.toISOString() ?? null,
      ];
      const pageSize = Math.min(Math.max(search.pageSize ?? PAGE_SIZE, 1), 200);
      const where = `
        WHERE ($1::text IS NULL OR p.name ILIKE $2 OR EXISTS (SELECT 1 FROM product_variants sv WHERE sv.product_id = p.id AND sv.sku ILIKE $2) OR p.catalog_code = $1 OR $1 = ANY (p.tags))
          AND ($3::text IS NULL OR p.status = $3)
          AND ($4::text IS NULL OR p.category_id = $4)
          AND ($5::text IS NULL OR p.theme = $5)
          AND ($6::text IS NULL
               OR ($6 = 'pedido' AND NOT v.track_stock)
               OR ($6 = 'con' AND v.track_stock AND ${AVAILABLE} > 0)
               OR ($6 = 'sin' AND v.track_stock AND ${AVAILABLE} <= 0)
               OR ($6 = 'bajo' AND v.track_stock AND ${AVAILABLE} BETWEEN 1 AND coalesce(p.low_stock_threshold, $9::int)))
          AND ($7::text IS NULL OR ($7 = 'con') = ${HAS_IMAGES})
          AND ($8::text IS NULL OR ($8 = 'si') = p.featured)
          AND ($10::timestamptz IS NULL OR greatest(p.updated_at, v.updated_at, coalesce(i.updated_at, p.updated_at)) >= $10::timestamptz)`;
      const [countRow] = (await sql.query(
        `SELECT count(*)::int AS total FROM products p
         JOIN product_variants v ON v.product_id = p.id AND v.is_default
         LEFT JOIN LATERAL (${ACTIVE_STOCK}) i ON true ${where}`,
        params,
      )) as { total: number }[];
      const total = countRow?.total ?? 0;
      const pages = Math.max(1, Math.ceil(total / pageSize));
      const page = Math.min(search.page, pages);
      const rows = (await sql.query(
        `${SELECT_LIST_PRODUCTS} ${where} ORDER BY ${SORTS[search.sort]} LIMIT $11::int OFFSET $12::int`,
        [...params, pageSize, (page - 1) * pageSize],
      )) as ProductListRow[];
      return { items: rows.map(toListItem), total, page, pageSize, pages };
    },

    async productFacets(): Promise<ProductFacets> {
      const [[summary], categories, themes] = (await Promise.all([
        sql.query(
          `SELECT count(*)::int AS total,
                  count(*) FILTER (WHERE p.status = 'active')::int AS active,
                  count(*) FILTER (WHERE p.status = 'draft')::int AS draft,
                  count(*) FILTER (WHERE p.status = 'archived')::int AS archived,
                  count(*) FILTER (WHERE v.track_stock AND ${AVAILABLE} > 0)::int AS stock_con,
                  count(*) FILTER (WHERE v.track_stock AND ${AVAILABLE} <= 0)::int AS stock_sin,
                  count(*) FILTER (WHERE v.track_stock AND ${AVAILABLE} BETWEEN 1 AND coalesce(p.low_stock_threshold, $1::int))::int AS stock_bajo,
                  count(*) FILTER (WHERE NOT v.track_stock)::int AS stock_pedido,
                  count(*) FILTER (WHERE ${HAS_IMAGES})::int AS images_con,
                  count(*) FILTER (WHERE NOT ${HAS_IMAGES})::int AS images_sin,
                  count(*) FILTER (WHERE p.featured)::int AS featured_si
           FROM products p
           JOIN product_variants v ON v.product_id = p.id AND v.is_default
           LEFT JOIN LATERAL (${ACTIVE_STOCK}) i ON true`,
          [LOW_STOCK],
        ),
        sql.query("SELECT category_id AS key, count(*)::int AS n FROM products GROUP BY category_id"),
        sql.query("SELECT theme AS key, count(*)::int AS n FROM products GROUP BY theme"),
      ])) as [Record<string, number>[], { key: string; n: number }[], { key: string; n: number }[]];
      const byKey = (rows: { key: string; n: number }[]) => Object.fromEntries(rows.map((row) => [row.key, row.n]));
      return {
        total: summary.total,
        status: { active: summary.active, draft: summary.draft, archived: summary.archived },
        stock: { con: summary.stock_con, sin: summary.stock_sin, bajo: summary.stock_bajo, pedido: summary.stock_pedido },
        images: { con: summary.images_con, sin: summary.images_sin },
        featured: { si: summary.featured_si, no: summary.total - summary.featured_si },
        categories: byKey(categories),
        themes: byKey(themes),
      };
    },

    /**
     * Updates content, price and status in one statement with an audit entry
     * listing only what changed. Saving without changes writes nothing.
     */
    async updateProduct(actor: Admin, productId: string, input: ProductUpdateInput): Promise<AdminProduct> {
      const current = await getProduct(productId);
      const next = { ...input, priceMinor: current.requiresQuote ? null : input.priceMinor };
      const changes = productChanges(current, next);
      if (!Object.keys(changes).length) return current;
      try {
        await sql.query(
          `WITH target AS (
             SELECT p.id, v.id AS variant_id FROM products p
             JOIN product_variants v ON v.product_id = p.id AND v.is_default
             WHERE p.legacy_id = $1
           ),
           product_update AS (
             UPDATE products SET name = $2, slug = $3, description = $4, category_id = $5, theme = $6,
                    tags = $7::text[], details = $8::text[], featured = $9, catalog_code = $10, status = $11,
                    updated_at = now(),
                    -- The number and its category never change; the name is "auto" again only when it is the generated one.
                    name_source = CASE
                      WHEN products.name_number IS NULL THEN products.name_source
                      WHEN $2 = (SELECT ${autoNameSql("nc.label", "products.name_number")} FROM categories nc WHERE nc.id = products.name_category_id) THEN 'auto'
                      WHEN $2 = products.name THEN products.name_source
                      ELSE 'custom' END
             FROM target WHERE products.id = target.id
             RETURNING products.id
           ),
           variant_update AS (
             UPDATE product_variants SET price_minor = $12::bigint, updated_at = now() FROM target
             WHERE product_variants.id = target.variant_id AND product_variants.price_minor IS DISTINCT FROM $12::bigint
             RETURNING product_variants.id
           )
           INSERT INTO audit_logs (actor_auth_user_id, actor_email, action, entity, entity_id, changes)
           SELECT $13, $14, 'product.update', 'product', $1, $15::jsonb FROM target`,
          [
            productId,
            next.name,
            next.slug,
            next.description,
            next.categoryId,
            next.theme,
            next.tags,
            next.details,
            next.featured,
            next.catalogCode,
            next.status,
            next.priceMinor,
            actor.authUserId,
            actor.email,
            JSON.stringify(changes),
          ],
        );
      } catch (error) {
        throw conflictError(error) ?? error;
      }
      return getProduct(productId);
    },

    /**
     * Creates a product with its default variant, the initial stock count (as an
     * inventory movement) and an audit entry, all in one statement. With `nameMode`
     * (the admin form) the product also takes the next number of its category in
     * that statement (see createNumbered).
     */
    async createProduct(actor: Admin, input: ProductCreateInput): Promise<AdminProduct> {
      if (input.nameMode) return createNumbered(actor, input);
      const productId = newProductId();
      const sku = input.sku ?? `SUB-${productId.toUpperCase()}`;
      try {
        await sql.query(
          `WITH product AS (
             INSERT INTO products (legacy_id, slug, name, description, category_id, catalog_code, requires_quote,
                                   status, tags, theme, featured, details, sort_order)
             SELECT $1, $2, $3, $4, $5, $6, $7, $8, $9::text[], $10, $11, $12::text[],
                    coalesce((SELECT max(sort_order) FROM products), 0) + 1
             RETURNING id
           ),
           ${createTail("$18::jsonb")}`,
          createParams(actor, input, productId, sku),
        );
      } catch (error) {
        throw conflictError(error) ?? error;
      }
      return getProduct(productId);
    },

    /**
     * Copies a product as a draft: texts, category, options, logistics, sale and
     * every variant with its price and cost. Not copied: stock (counted again),
     * photos (uploaded again) and the catalog code (unique).
     */
    async duplicateProduct(actor: Admin, sourceId: string): Promise<AdminProduct> {
      assertProductId(sourceId);
      const productId = newProductId();
      const base = `SUB-${productId.toUpperCase()}`;
      const rows = (await sql.query(
        `WITH source AS (SELECT * FROM products WHERE legacy_id = $1),
         product AS (
           INSERT INTO products (legacy_id, slug, name, description, category_id, catalog_code, requires_quote, status, tags,
                                 theme, featured, details, sort_order, option_names, weight_g, length_mm, width_mm, height_mm,
                                 low_stock_threshold, sale_percent, sale_price_minor, sale_starts_at, sale_ends_at)
           SELECT $2, regexp_replace(left(slug, 60), '-+$', '') || '-copia-' || $2, left(name || ' (copia)', 120), description, category_id, NULL, requires_quote,
                  'draft', tags, theme, false, details, coalesce((SELECT max(sort_order) FROM products), 0) + 1, option_names,
                  weight_g, length_mm, width_mm, height_mm, low_stock_threshold, sale_percent, sale_price_minor, sale_starts_at, sale_ends_at
           FROM source
           RETURNING id, name
         ),
         variants AS (
           INSERT INTO product_variants (product_id, sku, options, price_minor, currency, track_stock, is_default, active, sort_order, cost_minor)
           SELECT product.id,
                  CASE WHEN v.is_default THEN $3 ELSE $3 || '-' || row_number() OVER (ORDER BY v.sort_order, v.id) END,
                  v.options, v.price_minor, v.currency, v.track_stock, v.is_default, v.active, v.sort_order, v.cost_minor
           FROM product, source JOIN product_variants v ON v.product_id = source.id
         ),
         logged AS (
           INSERT INTO audit_logs (actor_auth_user_id, actor_email, action, entity, entity_id, changes)
           SELECT $4, $5, 'product.duplicate', 'product', $2, jsonb_build_object('name', product.name, 'from', $1::text) FROM product
         )
         SELECT id FROM product`,
        [sourceId, productId, base, actor.authUserId, actor.email],
      )) as { id: string }[];
      if (!rows.length) throw new AdminDataError("not_found", "El producto no existe.");
      return getProduct(productId);
    },

    /**
     * Records a physical count: on_hand becomes the counted quantity, and the
     * difference is logged as a stock movement plus an audit entry.
     */
    /** `variantSku` targets one variant (size, color…); without it, the default variant. */
    async countStock(actor: Admin, productId: string, input: StockCountInput, variantSku?: string): Promise<AdminProduct> {
      assertProductId(productId);
      const [variant] = (await sql.query(
        `SELECT v.sku, v.track_stock, coalesce(i.reserved, 0) AS reserved
         FROM products p
         JOIN product_variants v ON v.product_id = p.id AND (CASE WHEN $2::text IS NULL THEN v.is_default ELSE v.sku = $2 END)
         LEFT JOIN inventory i ON i.variant_id = v.id
         WHERE p.legacy_id = $1`,
        [productId, variantSku ?? null],
      )) as { sku: string; track_stock: boolean; reserved: number }[];
      if (!variant) throw new AdminDataError("not_found", variantSku ? "La variante no existe." : "El producto no existe.");
      if (!variant.track_stock) throw new AdminDataError("untracked", "Este producto se hace a pedido y no lleva stock.");
      if (input.onHand < variant.reserved) {
        throw new AdminDataError("below_reserved", `Hay ${variant.reserved} unidades reservadas: el stock no puede ser menor.`);
      }
      await recordCount(actor, productId, input, variant.sku);
      return getProduct(productId);
    },

    async listMovements(productId: string, limit = 20): Promise<StockMovement[]> {
      assertProductId(productId);
      const rows = (await sql.query(
        `SELECT m.id, v.sku, m.delta_on_hand, m.reason, m.actor, m.note, m.created_at
         FROM inventory_movements m
         JOIN product_variants v ON v.id = m.variant_id
         JOIN products p ON p.id = v.product_id
         WHERE p.legacy_id = $1
         ORDER BY m.created_at DESC, m.id DESC
         LIMIT $2`,
        [productId, limit],
      )) as { id: string | number; sku: string; delta_on_hand: number; reason: string; actor: string; note: string; created_at: Date }[];
      return rows.map((row) => ({
        id: String(row.id),
        sku: row.sku,
        deltaOnHand: row.delta_on_hand,
        reason: row.reason,
        actor: row.actor,
        note: row.note,
        createdAt: new Date(row.created_at),
      }));
    },

    /** `entity` narrows ids shared by different kinds (a product and a category could both be "stickers"). */
    /** `before` pages back: entries older than that id (the activity page's "ver anteriores"). */
    async listAudit(options: { entity?: AuditEntity; entityId?: string; limit?: number; before?: string } = {}): Promise<AuditEntry[]> {
      if (options.entityId && !AUDIT_ENTITY_ID.test(options.entityId)) return [];
      const rows = (await sql.query(
        `SELECT id, actor_email, action, entity, entity_id, changes, created_at
         FROM audit_logs
         WHERE ($1::text IS NULL OR entity_id = $1) AND ($3::text IS NULL OR entity = $3) AND ($4::bigint IS NULL OR id < $4)
         ORDER BY id DESC
         LIMIT $2`,
        [options.entityId ?? null, options.limit ?? 50, options.entity ?? null, options.before && /^\d{1,18}$/.test(options.before) ? options.before : null],
      )) as {
        id: string | number;
        actor_email: string;
        action: string;
        entity: string;
        entity_id: string;
        changes: Record<string, unknown>;
        created_at: Date;
      }[];
      return rows.map((row) => ({
        id: String(row.id),
        actorEmail: row.actor_email,
        action: row.action,
        entity: row.entity,
        entityId: row.entity_id,
        changes: row.changes,
        createdAt: new Date(row.created_at),
      }));
    },

    /**
     * Admin › Actividad: the audit log and the order history (order_events)
     * together, newest first (docs/admin-orders-rules.md, 3). Order events are
     * read where they already live, never copied. `before` is the last entry's
     * id: "<epoch microseconds>.<source>.<id>" (source a = audit, o = order);
     * a bare number is an old audit_logs id and keeps working.
     */
    async listActivity(options: { entity?: AuditEntity; limit?: number; before?: string } = {}): Promise<AuditEntry[]> {
      const cursor = parseActivityCursor(options.before);
      const rows = (await sql.query(
        `WITH legacy AS (SELECT (extract(epoch FROM created_at) * 1000000)::bigint AS micros FROM audit_logs WHERE id = $5),
         -- Compared as whole microseconds on both sides: no float rounding between pages.
         bound AS (
           SELECT coalesce((SELECT micros FROM legacy), $3::bigint) AS micros,
                  CASE WHEN $5::bigint IS NOT NULL THEN 'a' ELSE $4::text END AS source,
                  coalesce($5::bigint, $6::bigint) AS id
         ),
         merged AS (
           SELECT 'a' AS source, a.id, a.actor_email AS actor, a.action, a.entity, a.entity_id, a.changes, a.created_at, NULL::uuid AS order_id
           FROM audit_logs a WHERE ($1::text IS NULL OR a.entity = $1)
           UNION ALL
           SELECT 'o', e.id, e.actor, 'order.status', 'order', 'SUB-' || o.number,
                  jsonb_build_object('number', o.number, 'from', e.from_status, 'to', e.to_status, 'note', e.note), e.created_at, o.id
           FROM order_events e JOIN orders o ON o.id = e.order_id WHERE ($1::text IS NULL OR $1 = 'order')
         )
         SELECT m.*, (extract(epoch FROM m.created_at) * 1000000)::bigint AS micros
         FROM merged m, bound b
         WHERE b.micros IS NULL OR ((extract(epoch FROM m.created_at) * 1000000)::bigint, m.source, m.id) < (b.micros, b.source, b.id)
         ORDER BY micros DESC, m.source DESC, m.id DESC
         LIMIT $2`,
        [options.entity ?? null, options.limit ?? 50, cursor?.micros ?? null, cursor?.source ?? null, cursor?.legacyId ?? null, cursor?.id ?? null],
      )) as {
        source: "a" | "o";
        id: string | number;
        actor: string;
        action: string;
        entity: string;
        entity_id: string;
        changes: Record<string, unknown>;
        created_at: Date;
        order_id: string | null;
        micros: string | number;
      }[];
      return rows.map((row) => ({
        id: `${row.micros}.${row.source}.${row.id}`,
        actorEmail: row.actor,
        action: row.action,
        entity: row.entity,
        entityId: row.entity_id,
        changes: row.changes,
        createdAt: new Date(row.created_at),
        ...(row.order_id ? { href: `/admin/pedidos/${row.order_id}` } : {}),
        ...(row.entity === "customer" ? { href: `/admin/clientes/${encodeURIComponent(row.entity_id)}` } : {}),
      }));
    },
  };
}

/** "<micros>.<a|o>.<id>", or an old bare audit id; anything else is ignored. */
function parseActivityCursor(value: string | undefined): { micros?: string; source?: string; id?: string; legacyId?: string } | null {
  if (!value) return null;
  if (/^\d{1,18}$/.test(value)) return { legacyId: value };
  // 18 digits always fit a bigint (epoch microseconds have 16 today); longer values are ignored.
  const match = /^(\d{1,18})\.([ao])\.(\d{1,18})$/.exec(value);
  return match ? { micros: match[1], source: match[2], id: match[3] } : null;
}

export type AdminRepository = ReturnType<typeof createAdminRepository>;
