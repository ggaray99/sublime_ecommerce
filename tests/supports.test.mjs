// Design supports configured once (price, sizes, colors): no base product to load by hand.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { listStorefrontCategories, listStorefrontProducts } from "../src/server/catalog/postgres-storefront.ts";
import { createPostgresDesignOffers } from "../src/server/designs/offers.ts";
import { createDesignRepository, listStorefrontDesigns } from "../src/server/designs/repository.ts";
import { createSupportRepository, parseSupportInput, SUPPORT_CATEGORY } from "../src/server/designs/supports.ts";

const dbDir = join(import.meta.dirname, "..", "db");
const sqlFiles = (folder) =>
  readdirSync(join(dbDir, folder))
    .filter((name) => name.endsWith(".sql"))
    .sort()
    .map((name) => readFileSync(join(dbDir, folder, name), "utf8"));

const admin = { authUserId: "auth-admin", email: "admin@example.com", role: "owner" };
const parsed = (data) => {
  const result = parseSupportInput(data);
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  return result.value;
};

describe("support settings", () => {
  it("reads price, sizes and colors; sizes and colors are optional", () => {
    assert.deepEqual(parsed({ price: "30.000", sizes: "S, M ,L", colors: "Blanco, Negro" }), { priceMinor: 3000000, sizes: ["S", "M", "L"], colors: ["Blanco", "Negro"] });
    assert.deepEqual(parsed({ price: "9000" }), { priceMinor: 900000, sizes: [], colors: [] });
  });

  it("rejects a missing price, repeated values and too many combinations", () => {
    assert.ok(parseSupportInput({ price: "" }).errors.price);
    assert.ok(parseSupportInput({ price: "100", sizes: "M, m" }).errors.sizes);
    assert.ok(parseSupportInput({ price: "100", sizes: "1,2,3,4,5,6,7,8", colors: "a,b,c,d" }).errors.colors);
  });
});

describe("support repository", () => {
  let db;
  let sql;
  let supports;
  let designs;
  before(async () => {
    db = new PGlite();
    for (const file of [...sqlFiles("migrations"), ...sqlFiles("seed")]) await db.exec(file);
    sql = { query: async (text, params) => (await db.query(text, params)).rows };
    supports = createSupportRepository(sql);
    designs = createDesignRepository(sql);
  });
  after(() => db.close());

  const product = async (id) => (await listStorefrontProducts(sql)).find((p) => p.id === id);
  const publish = async (slug, kinds, colors = {}) => {
    const id = await designs.createDesign(admin, { name: slug, slug, description: "", categoryId: null, kinds, colors, themeIds: [] });
    await designs.setDesignImage(admin, id, { imageUrl: `/media/disenos/${slug}.webp`, sourcePath: `disenos/${slug}.png`, width: 3000, height: 3000, opaque: false });
    await designs.setDesignStatus(admin, id, "published");
    return id;
  };

  it("sells a design on a support without loading a product by hand", async () => {
    assert.equal(await supports.getSupport("tshirt"), null);
    await supports.saveSupport(admin, "tshirt", parsed({ price: "30000", sizes: "S, M", colors: "Blanco, Negro" }));
    assert.deepEqual(await supports.getSupport("tshirt"), { priceMinor: 3000000, sizes: ["S", "M"], colors: ["Blanco", "Negro"] });

    const id = await publish("paredes", ["tshirt"], { tshirt: ["negro"] });
    const [listed] = (await listStorefrontDesigns(sql)).filter((d) => d.slug === "paredes");
    assert.deepEqual(listed.bases.map((b) => b.kind), ["tshirt"]);
    assert.ok((await createPostgresDesignOffers(sql).findOffers([id])).has(id));

    const sold = await product(listed.bases[0].productId);
    assert.equal(sold.price, 30000);
    assert.equal(sold.stock, null, "made to order: no stock to count");
    assert.equal(sold.variants.length, 4);
    assert.ok(!(await listStorefrontCategories(sql)).some((c) => c.id === SUPPORT_CATEGORY), "the internal category is not shown");
  });

  it("applies one price to every combination and retires the removed ones", async () => {
    await supports.saveSupport(admin, "tshirt", parsed({ price: "35000", sizes: "M, L", colors: "Negro" }));
    assert.deepEqual(await supports.getSupport("tshirt"), { priceMinor: 3500000, sizes: ["M", "L"], colors: ["Negro"] });
    const sold = await product((await designs.listMockupBases()).tshirt.legacyId);
    assert.deepEqual(sold.variants.map((v) => [v.options.Talle, v.options.Color, v.price, v.stock]), [
      ["M", "Negro", 35000, null],
      ["L", "Negro", 35000, null],
    ]);
  });

  it("brings back a retired size and works without sizes or colors", async () => {
    await supports.saveSupport(admin, "tshirt", parsed({ price: "35000", sizes: "S, M, L", colors: "Negro" }));
    assert.deepEqual((await supports.getSupport("tshirt")).sizes, ["S", "M", "L"]);
    await supports.saveSupport(admin, "mug", parsed({ price: "9000" }));
    await supports.saveSupport(admin, "mug", parsed({ price: "9500" }));
    assert.deepEqual(await supports.getSupport("mug"), { priceMinor: 950000, sizes: [], colors: [] });
  });

  it("replaces a hand-picked base product and leaves that product untouched", async () => {
    const [own] = (await db.query("SELECT legacy_id FROM products ORDER BY sort_order LIMIT 1")).rows;
    const before = await product(own.legacy_id);
    await designs.setMockupBase(admin, "sticker", own.legacy_id);
    assert.equal(await supports.getSupport("sticker"), null, "a hand-picked product is not a configured support");
    await supports.saveSupport(admin, "sticker", parsed({ price: "1500" }));
    assert.notEqual((await designs.listMockupBases()).sticker.legacyId, own.legacy_id);
    assert.deepEqual(await product(own.legacy_id), before);
  });
});
