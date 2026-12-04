import { MOCKUP_KIND_LABELS, type MockupKind } from "../../lib/designs/kinds.ts";
import { SUPPORT_CATEGORY } from "../../lib/designs/supports.ts";
import { createVariantRepository } from "../admin/variants-repository.ts";
import { MAX_VALUES_PER_OPTION, MAX_VARIANTS, type OptionDefinition } from "../admin/variants.ts";
import { MAX_PRICE_MINOR, parsePesos } from "../admin/validation.ts";
import type { Admin } from "../admin/repository.ts";
import type { QueryFn } from "../customers/repository.ts";
import { createDesignRepository } from "./repository.ts";

export { SUPPORT_CATEGORY };

/** What the owner sets once per support; every design on it is sold like this. */
export type SupportInput = { priceMinor: number; sizes: string[]; colors: string[] };

export type SupportErrors = Partial<Record<"price" | "sizes" | "colors", string>>;

const SIZE = "Talle";
const COLOR = "Color";

const productId = (kind: MockupKind) => `sop-${kind}`;

function parseValues(raw: unknown, errors: SupportErrors, key: "sizes" | "colors"): string[] {
  const values = String(raw ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  if (values.length > MAX_VALUES_PER_OPTION || values.some((value) => value.length > 30)) {
    errors[key] = `Hasta ${MAX_VALUES_PER_OPTION} valores de 30 caracteres como máximo.`;
  } else if (new Set(values.map((value) => value.toLowerCase())).size !== values.length) {
    errors[key] = "Hay valores repetidos.";
  }
  return values;
}

export function parseSupportInput(data: Record<string, unknown>): { ok: true; value: SupportInput } | { ok: false; errors: SupportErrors } {
  const errors: SupportErrors = {};
  const priceMinor = parsePesos(String(data.price ?? "").trim());
  if (priceMinor === null) errors.price = "Ingresá un precio en pesos, por ejemplo 2500 o 2.500,50.";
  else if (priceMinor <= 0 || priceMinor > MAX_PRICE_MINOR) errors.price = "El precio debe ser mayor a $ 0 y hasta $ 10.000.000.";
  const sizes = parseValues(data.sizes, errors, "sizes");
  const colors = parseValues(data.colors, errors, "colors");
  const combinations = Math.max(1, sizes.length) * Math.max(1, colors.length);
  if (combinations > MAX_VARIANTS) errors.colors ??= `Son ${combinations} combinaciones de talle y color: el máximo es ${MAX_VARIANTS}.`;
  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, value: { priceMinor: priceMinor!, sizes, colors } };
}

export function createSupportRepository(sql: QueryFn) {
  const designs = createDesignRepository(sql);
  const variants = createVariantRepository(sql);

  return {
    /** The settings of a support configured here; null when it has none or uses a hand-picked product. */
    async getSupport(kind: MockupKind): Promise<SupportInput | null> {
      if ((await designs.listMockupBases())[kind]?.legacyId !== productId(kind)) return null;
      const active = (await variants.listVariants(productId(kind))).filter((variant) => variant.active);
      const values = (name: string) => [...new Set(active.flatMap((variant) => (variant.options[name] ? [variant.options[name]] : [])))];
      return { priceMinor: active[0]?.priceMinor ?? 0, sizes: values(SIZE), colors: values(COLOR) };
    },

    /**
     * Creates or updates the internal product of a support and links it to the kind.
     * Every statement is repeatable, so saving again finishes an interrupted save.
     */
    async saveSupport(actor: Admin, kind: MockupKind, input: SupportInput): Promise<void> {
      const id = productId(kind);
      await sql.query(
        `INSERT INTO categories (id, label, description, sort_order) VALUES ($1, 'Soportes', 'Uso interno: lo que se vende con un diseño.', 1000)
         ON CONFLICT (id) DO UPDATE SET active = true`,
        [SUPPORT_CATEGORY],
      );
      // Made to order: the price is set and no stock is counted.
      await sql.query(
        `WITH product AS (
           INSERT INTO products (legacy_id, slug, name, category_id, status)
           VALUES ($1, $2, $3, $4, 'active')
           ON CONFLICT (legacy_id) DO NOTHING
           RETURNING id
         )
         INSERT INTO product_variants (product_id, sku, price_minor, track_stock, is_default)
         SELECT id, $5, $6::bigint, false, true FROM product`,
        [id, `soporte-${kind}`, MOCKUP_KIND_LABELS[kind], SUPPORT_CATEGORY, `SOP-${kind.toUpperCase()}`, input.priceMinor],
      );
      await sql.query("UPDATE products SET status = 'active', category_id = $2, updated_at = now() WHERE legacy_id = $1", [id, SUPPORT_CATEGORY]);

      const definitions: OptionDefinition[] = [
        ...(input.sizes.length ? [{ name: SIZE, values: input.sizes }] : []),
        ...(input.colors.length ? [{ name: COLOR, values: input.colors }] : []),
      ];
      await variants.configureOptions(actor, id, definitions);
      await sql.query(
        `WITH updated AS (
           UPDATE product_variants v SET price_minor = $2::bigint, track_stock = false, updated_at = now()
           FROM products p WHERE p.id = v.product_id AND p.legacy_id = $1 AND v.active
           RETURNING v.id
         )
         INSERT INTO audit_logs (actor_auth_user_id, actor_email, action, entity, entity_id, changes)
         SELECT $3, $4, 'design.support', 'design', $5, $6::jsonb WHERE EXISTS (SELECT 1 FROM updated)`,
        [id, input.priceMinor, actor.authUserId, actor.email, kind, JSON.stringify(input)],
      );
      await designs.setMockupBase(actor, kind, id);
    },
  };
}

export type SupportRepository = ReturnType<typeof createSupportRepository>;
