// Automatic names for products (odd/tasks/auto-naming.md, stage 3): the admin form
// parser, "Nueva categoría…", the products repository, the category delete guard,
// and what must not change (API v1 / CSV parsing, duplication, variants, base products).
// Simultaneous creates on real PostgreSQL: tests/naming-concurrency.test.mjs.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { automaticLabelOf, NAME_NEEDS_ALPHANUMERIC } from "../src/lib/naming.ts";
import { createCategoryRepository, nextCategoryOrder } from "../src/server/admin/categories-repository.ts";
import { createNewCategory, parseNewCategory } from "../src/server/admin/new-category.ts";
import { AdminDataError, createAdminRepository } from "../src/server/admin/repository.ts";
import { parseCategoryCreate, parseProductCreate, parseProductUpdate } from "../src/server/admin/validation.ts";
import { createVariantRepository } from "../src/server/admin/variants-repository.ts";

const files = (folder) =>
  readdirSync(join("db", folder))
    .filter((name) => name.endsWith(".sql"))
    .sort()
    .map((name) => readFileSync(join("db", folder, name), "utf8"));

const admin = { authUserId: "auth-admin", email: "admin@example.com", role: "owner" };

/** What the create form posts, before the server adds anything. */
const form = (overrides = {}) => ({
  categoryId: "indumentaria",
  nameMode: "auto",
  name: "",
  slug: "",
  description: "",
  theme: "grafico",
  tags: "",
  details: "",
  price: "2500",
  status: "draft",
  sku: "",
  initialStock: "0",
  ...overrides,
});

describe("product form input with automatic names", () => {
  it("an automatic create leaves the name and slug to the database", () => {
    const result = parseProductCreate(form({ name: "Indumentaria 04 (vista previa)" }), { adminForm: true });
    assert.equal(result.ok, true);
    assert.deepEqual([result.value.name, result.value.slug, result.value.nameMode, result.value.categoryId], ["", "", "auto", "indumentaria"]);
  });

  it("a custom name is kept as written; a blank slug is left for the final name", () => {
    const result = parseProductCreate(form({ nameMode: "custom", name: " Remera Ruido " }), { adminForm: true });
    assert.deepEqual([result.value.name, result.value.slug, result.value.nameMode], ["Remera Ruido", "", "custom"]);
  });

  it("refuses an empty name or one without letters or numbers, creating and editing", () => {
    assert.equal(parseProductCreate(form({ nameMode: "custom", name: "  " }), { adminForm: true }).errors.name, "Completá el nombre.");
    assert.equal(parseProductCreate(form({ nameMode: "custom", name: "¡¡!!" }), { adminForm: true }).errors.name, NAME_NEEDS_ALPHANUMERIC);
    const edit = { ...form(), name: "—·—", slug: "remera-x" };
    assert.equal(parseProductUpdate(edit, false, { adminForm: true }).errors.name, NAME_NEEDS_ALPHANUMERIC);
  });

  it("a custom name with letters no URL can use needs a slug written by hand", () => {
    assert.equal(
      parseProductCreate(form({ nameMode: "custom", name: "日本" }), { adminForm: true }).errors.slug,
      "Escribí la URL: el nombre no tiene letras que sirvan para armarla.",
    );
    assert.equal(parseProductCreate(form({ nameMode: "custom", name: "日本", slug: "japon" }), { adminForm: true }).ok, true);
  });

  it("requires a category", () => {
    assert.equal(parseProductCreate(form({ categoryId: "" }), { adminForm: true }).errors.categoryId, "Elegí una categoría.");
  });

  it("a custom name shaped like an automatic one passes; the form only warns", () => {
    assert.equal(parseProductCreate(form({ nameMode: "custom", name: "Indumentaria 09" }), { adminForm: true }).ok, true);
    assert.equal(automaticLabelOf("indumentaria 09", ["Indumentaria", "Packs"]), "Indumentaria");
  });

  it("API v1 and CSV parsing are unchanged: no name mode, same rules as before", () => {
    const api = parseProductCreate({ name: "¡¡!!", slug: "signos", categoryId: "indumentaria", theme: "grafico", priceMinor: 1000 });
    assert.equal(api.ok, true, "the API never had the alphanumeric rule");
    assert.equal("nameMode" in api.value, false);
    assert.equal(parseProductCreate({ name: "", categoryId: "indumentaria", theme: "grafico", priceMinor: 1000 }).errors.name, "Completá el nombre.");
    assert.equal(parseProductUpdate({ ...form(), name: "¡¡!!", slug: "signos" }, false).ok, true, "bulk changes and API updates");
  });
});

describe("numbered products (PGlite)", () => {
  let db;
  let repo;
  let categories;
  let variants;
  let seq = 0;

  before(async () => {
    db = new PGlite();
    for (const text of [...files("migrations"), ...files("seed")]) await db.exec(text);
    const query = { query: async (text, params) => (await db.query(text, params)).rows };
    repo = createAdminRepository(query);
    categories = createCategoryRepository(query);
    variants = createVariantRepository(query);
  });
  after(() => db.close());

  const one = async (text, params) => (await db.query(text, params)).rows[0];
  const input = (categoryId, overrides = {}) => ({
    name: "", slug: "", description: "", categoryId, theme: "grafico", tags: [], details: [], featured: false, catalogCode: null,
    priceMinor: 2500, status: "draft", requiresQuote: false, sku: null, initialStock: 0, nameMode: "auto", ...overrides,
  });
  const create = (categoryId, overrides) => repo.createProduct(admin, input(categoryId, overrides));
  /** A product created as API v1 / before stage 3: no number. */
  const legacy = (categoryId, name, overrides = {}) => repo.createProduct(admin, { ...input(categoryId, { name, slug: `legacy-${++seq}`, ...overrides }), nameMode: undefined });
  const category = async (label) => (await categories.createCategory(admin, { id: `cat-${++seq}`, label, tagline: "", description: "", sortOrder: 50, active: true })).id;
  const counter = async (categoryId) => (await one("SELECT last_number FROM name_sequences WHERE entity = 'product' AND group_key = $1", [categoryId]))?.last_number;
  const update = (product, overrides) =>
    repo.updateProduct(admin, product.id, {
      name: product.name, slug: product.slug, description: product.description, categoryId: product.categoryId, theme: product.theme,
      tags: product.tags, details: product.details, featured: product.featured, catalogCode: product.catalogCode, status: product.status,
      priceMinor: product.priceMinor, ...overrides,
    });

  it("1-2. the first product of a new category is 01, then 02, each category on its own", async () => {
    const tazas = await category("Tazas");
    const remeras = await category("Remeras");
    const first = await create(tazas);
    assert.deepEqual(
      [first.name, first.slug, first.nameNumber, first.nameSource, first.nameCategoryId, first.nameCategoryLabel, first.categoryId],
      ["Tazas 01", "tazas-01", 1, "auto", tazas, "Tazas", tazas],
    );
    assert.equal((await create(remeras)).name, "Remeras 01");
    assert.equal((await create(tazas)).name, "Tazas 02");
    assert.equal(await counter(tazas), 2);
  });

  it("3-4. continues after the category's products, archived included, and after existing numbered names", async () => {
    const buzos = await category("Buzos");
    await legacy(buzos, "Buzo canguro", { status: "active" });
    await legacy(buzos, "Buzo liso", { status: "archived" });
    await legacy(buzos, "Buzo viejo", { status: "archived" });
    assert.equal((await create(buzos)).name, "Buzos 04", "three products, one archived twice over");

    const gorras = await category("Gorras");
    await legacy("packs", "gorras 07"); // a numbered-looking name in another category counts too
    assert.equal((await create(gorras)).name, "Gorras 08");
  });

  it("5. a custom name takes the next number and keeps its own slug", async () => {
    const llaveros = await category("Llaveros");
    const custom = await create(llaveros, { nameMode: "custom", name: "Llavero Messi" });
    assert.deepEqual([custom.name, custom.slug, custom.nameNumber, custom.nameSource], ["Llavero Messi", "llavero-messi", 1, "custom"]);
    assert.equal((await create(llaveros)).name, "Llaveros 02");
  });

  it("6. a custom name shaped like an automatic one is saved as written and still takes its number", async () => {
    const pines = await category("Pines");
    const custom = await create(pines, { nameMode: "custom", name: "Pines 09" });
    assert.deepEqual([custom.name, custom.slug, custom.nameNumber, custom.nameSource], ["Pines 09", "pines-09", 1, "custom"]);
    assert.equal((await create(pines)).nameNumber, 2);
  });

  it("7. renaming keeps the number, category and slug; the generated name makes it automatic again", async () => {
    const vasos = await category("Vasos");
    const product = await create(vasos);
    const renamed = await update(product, { name: "Vaso térmico" });
    assert.deepEqual([renamed.name, renamed.slug, renamed.nameNumber, renamed.nameCategoryId, renamed.nameSource], ["Vaso térmico", "vasos-01", 1, vasos, "custom"]);
    assert.equal((await update(renamed, { description: "Otro texto" })).nameSource, "custom", "an untouched name keeps its source");
    assert.equal((await update(renamed, { name: "Vasos 01" })).nameSource, "auto");
  });

  it("8-9. changing the category keeps the number and its historical category; both sequences go on", async () => {
    const mates = await category("Mates");
    const termos = await category("Termos");
    const product = await create(mates);
    const moved = await update(product, { categoryId: termos });
    assert.deepEqual(
      [moved.categoryId, moved.nameCategoryId, moved.nameCategoryLabel, moved.nameNumber, moved.name, moved.slug, moved.nameSource],
      [termos, mates, "Mates", 1, "Mates 01", "mates-01", "auto"],
    );
    assert.equal((await create(mates)).name, "Mates 02", "the historical category keeps counting");
    assert.equal((await create(termos)).name, "Termos 02", "the moved product counts in its new category's first number");
    await categories.updateCategory(admin, mates, { label: "Mates y bombillas", tagline: "", description: "", sortOrder: 50, active: true });
    const relabeled = await repo.getProduct(product.id);
    assert.deepEqual([relabeled.name, relabeled.nameCategoryLabel, relabeled.nameNumber], ["Mates 01", "Mates y bombillas", 1], "renaming a category renames nothing");
  });

  it("10. slug collisions get a suffix; a slug written by hand is refused if taken, consuming nothing", async () => {
    const posters = await category("Posters");
    await legacy("packs", "Ocupa", { slug: "posters-01" });
    await legacy("packs", "Ocupa 2", { slug: "poster-mundial" });
    const auto = await create(posters);
    assert.deepEqual([auto.name, auto.slug], ["Posters 01", "posters-01-2"]);
    const custom = await create(posters, { nameMode: "custom", name: "Poster Mundial" });
    assert.equal(custom.slug, "poster-mundial-2");
    await assert.rejects(create(posters, { slug: "poster-mundial" }), (error) => error instanceof AdminDataError && error.message === "Ya existe un producto con esa URL (slug).");
    assert.equal(await counter(posters), 2, "the refused create consumed nothing");
  });

  it("12. a category from the form is created exactly like /admin/categorias would create it", async () => {
    const before = await categories.listCategories();
    const parsed = parseNewCategory("Tazas Grandes");
    const created = await createNewCategory(categories, admin, parsed.value);
    const saved = await categories.getCategory(created.id);
    // What the create form of /admin/categorias sends with its defaults.
    const page = parseCategoryCreate({ label: "Tazas Grandes", tagline: "", description: "", sortOrder: String(nextCategoryOrder(before)), active: "on" }).value;
    assert.deepEqual(
      { id: saved.id, label: saved.label, tagline: saved.tagline, description: saved.description, sortOrder: saved.sortOrder, active: saved.active },
      page,
    );
    assert.equal(saved.sortOrder, Math.max(...before.map((c) => c.sortOrder)) + 1);
    const product = await create(created.id);
    assert.equal(product.name, "Tazas Grandes 01");
    const { action } = await one("SELECT action FROM audit_logs WHERE entity = 'category' AND entity_id = $1", [created.id]);
    assert.equal(action, "category.create");
  });

  it("12b. the form never reuses or duplicates an existing category, and asks for a name", async () => {
    assert.deepEqual(await createNewCategory(categories, admin, parseNewCategory("tazas grandes").value), {
      error: "Ya existe una categoría «tazas grandes» (o con el mismo identificador): elegila de la lista.",
    });
    assert.deepEqual(parseNewCategory("  ").errors, { newCategory: "Escribí el nombre de la nueva categoría." });
    assert.equal(parseNewCategory("!!!").ok, false);
  });

  it("13. a base product of a mockup kind keeps its link when renamed or moved", async () => {
    const bases = await category("Bases");
    const base = await create(bases);
    const { id } = await one("SELECT id FROM products WHERE legacy_id = $1", [base.id]);
    await db.query("INSERT INTO mockup_bases (kind, product_id) VALUES ('mug', $1) ON CONFLICT (kind) DO UPDATE SET product_id = $1", [id]);
    const moved = await update(base, { name: "Taza base", categoryId: "packs" });
    assert.equal((await one("SELECT product_id FROM mockup_bases WHERE kind = 'mug'")).product_id, id);
    assert.deepEqual([moved.nameNumber, moved.nameCategoryId, moved.slug], [1, bases, "bases-01"]);
  });

  it("14. variants and their SKUs are untouched by the name", async () => {
    const remeras = await category("Remeras talle");
    const product = await create(remeras, { sku: "REM-TALLE" });
    await variants.configureOptions(admin, product.id, [{ name: "Talle", values: ["S", "M"] }]);
    const skus = (await variants.listVariants(product.id)).map((v) => v.sku).sort();
    const renamed = await update(await repo.getProduct(product.id), { name: "Remera lisa" });
    assert.deepEqual((await variants.listVariants(product.id)).map((v) => v.sku).sort(), skus);
    assert.deepEqual([renamed.nameNumber, renamed.variantCount, renamed.sku], [1, skus.length, "REM-TALLE"]);
  });

  it("15. a category that numbered products cannot be deleted, with a clear message", async () => {
    const stickers = await category("Stickers grandes");
    const product = await create(stickers);
    await update(product, { categoryId: "packs" });
    await assert.rejects(
      categories.deleteCategory(admin, stickers),
      (error) =>
        error instanceof AdminDataError &&
        error.code === "conflict" &&
        error.message ===
          "1 producto se numeró con esta categoría (nombres «Stickers grandes NN») y la conservan como historial de su nombre, aunque ya estén en otra categoría: no se puede eliminar. Podés ocultarla.",
    );
    // A product that lands between the checks and the delete: refused, never a false "eliminada".
    const raced = await category("Carrera");
    const racing = createCategoryRepository({
      query: async (text, params) => {
        if (text.includes("DELETE FROM categories")) await create(raced);
        return (await db.query(text, params)).rows;
      },
    });
    await assert.rejects(racing.deleteCategory(admin, raced), (error) => error instanceof AdminDataError && error.message === "La categoría tiene productos o diseños.");
    assert.equal((await categories.getCategory(raced)).id, raced, "still there");
    const empty = await category("Vacía");
    await categories.deleteCategory(admin, empty);
    await assert.rejects(categories.getCategory(empty), AdminDataError);
  });

  it("17. failed creates consume no number", async () => {
    const pads = await category("Mousepads");
    await legacy("packs", "Ocupa SKU", { sku: "PAD-1" });
    await assert.rejects(create(pads, { sku: "PAD-1" }), (error) => error.message === "Ya existe un producto con ese SKU.");
    await assert.rejects(create("no-existe"), (error) => error instanceof AdminDataError && error.message === "La categoría elegida no existe.");
    assert.equal(await counter(pads), undefined);
    assert.equal((await create(pads)).name, "Mousepads 01");
  });

  it("18. API v1-style creates and duplication keep their behavior: no number, no counter", async () => {
    const parches = await category("Parches");
    const original = await create(parches);
    const api = await legacy(parches, "Parche API");
    assert.deepEqual([api.name, api.nameNumber, api.nameCategoryId, api.nameSource], ["Parche API", null, null, "custom"]);
    const copy = await repo.duplicateProduct(admin, original.id);
    assert.deepEqual([copy.name, copy.nameNumber, copy.nameCategoryId, copy.status], ["Parches 01 (copia)", null, null, "draft"]);
    assert.match(copy.slug, /^parches-01-copia-x[a-z0-9]{8}$/);
    assert.equal(await counter(parches), 1, "neither the API create nor the copy took a number");
  });
});
