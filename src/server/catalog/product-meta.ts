import { PRODUCT_KINDS, type ProductKind } from "../../lib/catalog-kinds.ts";
import { AdminDataError, type Admin } from "../admin/repository.ts";
import type { QueryFn } from "../customers/repository.ts";
import { createDesignRepository } from "../designs/repository.ts";
import { parseThemeLabel } from "../designs/themes.ts";

/** A product's type and subcategories (the themes it shares with designs). */
export type ProductMeta = { productType: ProductKind; themeIds: string[]; newTheme: string };

export type ProductMetaErrors = Partial<Record<"productType" | "themeIds" | "newTheme", string>>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** `themeIds` arrives as the checked boxes joined with commas. */
export function parseProductMeta(data: Record<string, unknown>): { ok: true; value: ProductMeta } | { ok: false; errors: ProductMetaErrors } {
  const errors: ProductMetaErrors = {};
  const productType = String(data.productType ?? "") as ProductKind;
  if (!PRODUCT_KINDS.includes(productType)) errors.productType = "Elegí qué producto es.";
  const themeIds = [...new Set(String(data.themeIds ?? "").split(",").filter(Boolean))];
  if (!themeIds.every((id) => UUID.test(id))) errors.themeIds = "Elegí subcategorías de la lista.";
  const newTheme = String(data.newTheme ?? "").trim();
  if (newTheme) {
    const label = parseThemeLabel(newTheme);
    if (!label.ok) errors.newTheme = label.error;
  }
  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, value: { productType, themeIds, newTheme } };
}

export function createProductMetaRepository(sql: QueryFn) {
  return {
    async get(productId: string): Promise<{ productType: ProductKind; themeIds: string[] }> {
      const [row] = (await sql.query(
        `SELECT p.product_type, ARRAY(SELECT l.theme_id::text FROM product_theme_links l WHERE l.product_id = p.id) AS theme_ids
         FROM products p WHERE p.legacy_id = $1`,
        [productId],
      )) as { product_type: ProductKind; theme_ids: string[] }[];
      if (!row) throw new AdminDataError("not_found", "El producto no existe.");
      return { productType: row.product_type, themeIds: row.theme_ids };
    },

    /** Replaces both, with their audit entry, in one statement; a new subcategory is created first (or reused). */
    async save(actor: Admin, productId: string, input: ProductMeta): Promise<void> {
      const themeIds = [...input.themeIds];
      if (input.newTheme) {
        const created = await createDesignRepository(sql).createTheme(actor, input.newTheme);
        if (!themeIds.includes(created.id)) themeIds.push(created.id);
      }
      const saved = await sql.query(
        `WITH product AS (
           UPDATE products SET product_type = $2, updated_at = now() WHERE legacy_id = $1 RETURNING id
         ),
         removed AS (
           DELETE FROM product_theme_links WHERE product_id IN (SELECT id FROM product) AND NOT (theme_id = ANY ($3::uuid[]))
         ),
         added AS (
           INSERT INTO product_theme_links (product_id, theme_id)
           SELECT product.id, t.id FROM product, design_themes t WHERE t.id = ANY ($3::uuid[])
           ON CONFLICT DO NOTHING
         )
         INSERT INTO audit_logs (actor_auth_user_id, actor_email, action, entity, entity_id, changes)
         SELECT $4, $5, 'product.classify', 'product', $1, jsonb_build_object('productType', $2::text, 'subcategories', $3::uuid[]) FROM product
         RETURNING entity_id`,
        [productId, input.productType, themeIds, actor.authUserId, actor.email],
      );
      if (!saved.length) throw new AdminDataError("not_found", "El producto no existe.");
    },
  };
}

export type ProductMetaRepository = ReturnType<typeof createProductMetaRepository>;
