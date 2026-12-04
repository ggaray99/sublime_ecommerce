// Shared categories and subcategories, and the store filter by product type (individual products and designs).
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { countByCategory, defaultFilters, filterProducts, filtersToSearch, parseFilters } from "../src/lib/catalog.ts";
import { designItem } from "../src/lib/designs/shop-items.ts";
import { createProductMetaRepository, parseProductMeta } from "../src/server/catalog/product-meta.ts";
import { listStorefrontProducts } from "../src/server/catalog/postgres-storefront.ts";
import { createDesignRepository } from "../src/server/designs/repository.ts";
import { createThemeAdminRepository } from "../src/server/designs/themes-admin.ts";

const dbDir = join(import.meta.dirname, "..", "db");
const sqlFiles = (folder) =>
  readdirSync(join(dbDir, folder))
    .filter((name) => name.endsWith(".sql"))
    .sort()
    .map((name) => readFileSync(join(dbDir, folder, name), "utf8"));
const admin = { authUserId: "auth-admin", email: "admin@example.com", role: "owner" };

const item = (id, patch = {}) => ({ id, slug: id, name: id, category: "boca", price: 100, tags: [], featured: false, requiresQuote: false, ...patch });
const paredes = [{ slug: "paredes", label: "Paredes" }];
const design = designItem(
  { id: "d1", slug: "diseno-paredes", name: "Diseño Paredes", description: "", categoryId: "boca", categoryLabel: "Boca", imageUrl: "/media/disenos/x.webp", themes: paredes },
  { kinds: ["tshirt", "mug"], from: 30000 },
);
const items = [
  item("sticker-escudo", { productType: "sticker", subcategories: [{ slug: "escudos", label: "Escudos Boca" }] }),
  item("remera-paredes", { productType: "remera", subcategories: paredes }),
  item("taza-sol", { productType: "taza", category: "otros" }),
  design,
];
const ids = (patch) => filterProducts(items, { ...defaultFilters, ...patch }).map((p) => p.id).sort();

describe("store filters", () => {
  it("shows individual products and designs under a shared category and subcategory", () => {
    assert.deepEqual(ids({ category: "boca" }), ["design-d1", "remera-paredes", "sticker-escudo"]);
    assert.deepEqual(ids({ subcategory: "paredes" }), ["design-d1", "remera-paredes"]);
  });

  it("counts a category like the store lists it: products and designs", () => {
    const count = countByCategory(items);
    assert.equal(count.get("boca"), ids({ category: "boca" }).length);
    assert.equal(count.get("otros"), 1);
    assert.equal(count.get("vacia"), undefined);
  });

  it("filters by product: a type also lists the designs that can be ordered as it", () => {
    assert.deepEqual(ids({ product: "remera" }), ["design-d1", "remera-paredes"]);
    assert.deepEqual(ids({ product: "taza" }), ["design-d1", "taza-sol"]);
    assert.deepEqual(ids({ product: "sticker" }), ["sticker-escudo"]);
    assert.deepEqual(ids({ product: "diseno" }), ["design-d1"]);
  });

  it("keeps the filters in the URL and finds a subcategory by search", () => {
    const filters = { ...defaultFilters, product: "remera", subcategory: "paredes" };
    const search = filtersToSearch(filters);
    assert.equal(search, "?producto=remera&subcategoria=paredes");
    assert.deepEqual(parseFilters(new URLSearchParams(search), { categories: ["boca"], subcategories: ["paredes"] }), filters);
    assert.deepEqual(ids({ query: "escudos" }), ["sticker-escudo"]);
  });
});

describe("product type and subcategories", () => {
  let db;
  let sql;
  let meta;
  let theme;
  let productId;
  before(async () => {
    db = new PGlite();
    for (const file of [...sqlFiles("migrations"), ...sqlFiles("seed")]) await db.exec(file);
    sql = { query: async (text, params) => (await db.query(text, params)).rows };
    meta = createProductMetaRepository(sql);
    theme = await createDesignRepository(sql).createTheme(admin, "Paredes");
    [{ legacy_id: productId }] = await sql.query("SELECT legacy_id FROM products WHERE status = 'active' ORDER BY sort_order LIMIT 1");
  });
  after(() => db.close());

  const shown = async () => (await listStorefrontProducts(sql)).find((p) => p.id === productId);

  it("validates the type and accepts none or several subcategories", () => {
    assert.deepEqual(parseProductMeta({ productType: "taza", themeIds: "", newTheme: " " }).value, { productType: "taza", themeIds: [], newTheme: "" });
    assert.ok(parseProductMeta({ productType: "gorra" }).errors.productType);
    assert.ok(parseProductMeta({ productType: "taza", themeIds: "x" }).errors.themeIds);
  });

  it("saves them, adds a new subcategory and shows them in the store", async () => {
    await meta.save(admin, productId, { productType: "taza", themeIds: [theme.id], newTheme: "Escudos Boca" });
    const saved = await meta.get(productId);
    assert.equal(saved.productType, "taza");
    assert.equal(saved.themeIds.length, 2);
    const product = await shown();
    assert.equal(product.productType, "taza");
    assert.deepEqual(product.subcategories.map((s) => s.label).sort(), ["Escudos Boca", "Paredes"]);
  });

  it("keeps a subcategory that a product uses", async () => {
    await assert.rejects(createThemeAdminRepository(sql).remove(admin, theme.id), /producto/);
    await meta.save(admin, productId, { productType: "taza", themeIds: [], newTheme: "" });
    assert.deepEqual((await shown()).subcategories ?? [], []);
    await createThemeAdminRepository(sql).remove(admin, theme.id);
  });

  it("refuses a product that does not exist", async () => {
    await assert.rejects(meta.save(admin, "no-existe", { productType: "otro", themeIds: [], newTheme: "" }), /no existe/);
  });
});
