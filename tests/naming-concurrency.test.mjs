// Real-connection races for automatic names (odd/tasks/auto-naming.md, stage 1).
// PGlite has one connection, so these run only against a DISPOSABLE PostgreSQL:
//   CONCURRENCY_DATABASE_URL=postgres://…/sublime_concurrency_test npm run test:concurrency
// The database name must contain "concurrency_test"; the suite drops and recreates
// its public schema, applies every migration and the seed, and leaves it at that.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import pg from "pg";
import { createAdminRepository } from "../src/server/admin/repository.ts";
import { createDesignRepository } from "../src/server/designs/repository.ts";
import { createNamingRepository, nameCtes, nameParams } from "../src/server/naming/repository.ts";

const url = process.env.CONCURRENCY_DATABASE_URL;
const safe = Boolean(url && /concurrency_test/.test(new URL(url).pathname));
const ROUNDS = Number(process.env.CONCURRENCY_ROUNDS ?? 25);
const WRITERS = 8;

const files = (folder) =>
  readdirSync(join("db", folder))
    .filter((name) => name.endsWith(".sql"))
    .sort()
    .map((name) => readFileSync(join("db", folder, name), "utf8"));

describe("automatic names under real concurrency (PostgreSQL)", { skip: safe ? false : "set CONCURRENCY_DATABASE_URL to a *concurrency_test database" }, () => {
  let pool;
  let naming;
  let counter = 0;

  before(async () => {
    pool = new pg.Pool({ connectionString: url, max: WRITERS + 4 });
    await pool.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
    for (const text of [...files("migrations"), ...files("seed")]) await pool.query(text);
    naming = createNamingRepository({ query: async (text, params) => (await pool.query(text, params)).rows });
  });
  after(() => pool?.end());

  const unique = (prefix) => `${prefix}-${process.pid}-${++counter}`;
  const newTheme = async (label) => (await pool.query("INSERT INTO design_themes (slug, label) VALUES ($1, $2) RETURNING id", [unique("tema"), label])).rows[0].id;
  const newCategory = async (label) => (await pool.query("INSERT INTO categories (id, label) VALUES ($1, $2) RETURNING id", [unique("cat"), label])).rows[0].id;

  /** One create statement, as the designs repository will run it: number + design + theme link. */
  const createDesign = async (themeId, label, customName = null) => {
    const p = nameParams(label, customName);
    const { rows } = await pool.query(
      `WITH ${nameCtes("design", { group: "$1", label: "$2", custom: "$3", slugBase: "$4" })},
       created AS (
         INSERT INTO designs (slug, name, name_theme_id, name_number, name_source)
         SELECT slug, name, $1::text::uuid, name_number, name_source FROM named RETURNING id, name, slug, name_number
       ), linked AS (INSERT INTO design_theme_links (design_id, theme_id) SELECT id, $1::text::uuid FROM created)
       SELECT * FROM created`,
      [themeId, p.label, p.custom, p.slugBase],
    );
    return rows[0];
  };
  /** The same for a product, with the columns a product needs. */
  const createProduct = async (categoryId, label) => {
    const p = nameParams(label);
    const { rows } = await pool.query(
      `WITH ${nameCtes("product", { group: "$1", label: "$2", custom: "$3", slugBase: "$4" })}
       INSERT INTO products (legacy_id, slug, name, category_id, theme, name_category_id, name_number, name_source)
       SELECT $5, slug, name, $1, 'grafico', $1, name_number, name_source FROM named RETURNING name, name_number`,
      [categoryId, p.label, p.custom, p.slugBase, unique("x")],
    );
    return rows[0];
  };
  const range = (from, count) => Array.from({ length: count }, (_, i) => from + i);
  const sorted = (results) => results.map((r) => r.name_number).sort((a, b) => a - b);
  const lastNumber = async (entity, group) =>
    (await pool.query("SELECT last_number FROM name_sequences WHERE entity = $1 AND group_key = $2", [entity, String(group)])).rows[0]?.last_number;

  it("simultaneous first designs of a new theme get 01…N, no repeats", async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const id = await newTheme(`Nueva ${round}`);
      const results = await Promise.all(range(0, WRITERS).map(() => createDesign(id, `Nueva ${round}`)));
      assert.deepEqual(sorted(results), range(1, WRITERS), `round ${round}`);
      assert.equal(new Set(results.map((r) => r.name)).size, WRITERS, `round ${round}: distinct names`);
      assert.equal(await lastNumber("design", id), WRITERS);
    }
  });

  it("simultaneous first designs of a theme with designs continue after them", async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const label = `Perros ${round}x`;
      const id = await newTheme(label);
      for (const name of ["Caniche", "Salchicha", "Bulldog"]) {
        const { rows } = await pool.query("INSERT INTO designs (slug, name, status, image_url) VALUES ($1, $2, 'archived', '/x.webp') RETURNING id", [unique("d"), name]);
        await pool.query("INSERT INTO design_theme_links (design_id, theme_id) VALUES ($1, $2)", [rows[0].id, id]);
      }
      const results = await Promise.all(range(0, WRITERS).map(() => createDesign(id, label)));
      assert.deepEqual(sorted(results), range(4, WRITERS), `round ${round}`);
    }
  });

  it("simultaneous first products of a new category get 01…N", async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const id = await newCategory(`Tazas ${round}`);
      const results = await Promise.all(range(0, WRITERS).map(() => createProduct(id, `Tazas ${round}`)));
      assert.deepEqual(sorted(results), range(1, WRITERS), `round ${round}`);
    }
  });

  it("creates racing deletes and archives never reuse a number", async () => {
    const id = await newTheme("Fútbol");
    const seen = [];
    for (let round = 0; round < ROUNDS; round++) {
      const created = await createDesign(id, "Fútbol");
      seen.push(created.name_number);
      const results = await Promise.all([
        createDesign(id, "Fútbol"),
        pool.query("DELETE FROM designs WHERE id = $1", [created.id]).then(() => null),
        createDesign(id, "Fútbol"),
        pool.query("UPDATE designs SET status = 'archived' WHERE name_theme_id = $1 AND status = 'draft'", [id]).then(() => null),
      ]);
      for (const result of results.filter(Boolean)) seen.push(result.name_number);
    }
    assert.equal(new Set(seen).size, seen.length, "no number handed out twice");
    assert.deepEqual([...seen].sort((a, b) => a - b), range(1, 3 * ROUNDS), "consecutive, nothing reused");
    assert.equal(await lastNumber("design", id), 3 * ROUNDS);
  });

  it("failed creates in a race consume nothing; the others stay consecutive", async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const label = `Aves ${round}`;
      const id = await newTheme(label);
      const results = await Promise.allSettled(range(0, WRITERS).map((i) => createDesign(id, label, i % 3 === 0 ? "x".repeat(121) : null)));
      const ok = results.filter((r) => r.status === "fulfilled").map((r) => r.value);
      assert.equal(results.length - ok.length, Math.ceil(WRITERS / 3), `round ${round}: the invalid ones failed`);
      assert.deepEqual(sorted(ok), range(1, ok.length), `round ${round}`);
      assert.equal(await lastNumber("design", id), ok.length);
    }
  });

  it("the same custom name at once: one gets the slug, the other is refused without consuming a number", async () => {
    const id = await newTheme("Caballos");
    const results = await Promise.allSettled([createDesign(id, "Caballos", "Golden"), createDesign(id, "Caballos", "Golden")]);
    const ok = results.filter((r) => r.status === "fulfilled");
    const refused = results.filter((r) => r.status === "rejected");
    // Both may also succeed ("golden" and "golden-2") when the second statement starts after the first commits.
    if (refused.length) {
      assert.equal(refused[0].reason.code, "23505");
      assert.match(refused[0].reason.constraint, /slug/);
    }
    assert.equal(await lastNumber("design", id), ok.length);
    const retry = await createDesign(id, "Caballos", "Golden");
    assert.match(retry.slug, /^golden-\d+$/);
  });

  describe("through the designs repository (stage 2)", () => {
    const admin = { authUserId: "auth-admin", email: "admin@example.com", role: "owner" };
    let designs;
    before(() => {
      designs = createDesignRepository({ query: async (text, params) => (await pool.query(text, params)).rows });
    });
    const input = (themeId, overrides = {}) => ({
      name: "", slug: "", description: "", categoryId: null, kinds: ["tshirt"], colors: {}, themeIds: [], nameMode: "auto", nameThemeId: themeId, ...overrides,
    });
    const create = async (themeId, overrides) => designs.getDesign(await designs.createDesign(admin, input(themeId, overrides)));

    it("simultaneous creates in a new theme get 01…N", async () => {
      for (let round = 0; round < ROUNDS; round++) {
        const id = await newTheme(`Repo ${round}`);
        const results = await Promise.all(range(0, WRITERS).map(() => create(id)));
        assert.deepEqual(results.map((d) => d.nameNumber).sort((a, b) => a - b), range(1, WRITERS), `round ${round}`);
        assert.equal(new Set(results.map((d) => d.slug)).size, WRITERS);
      }
    });

    it("the same custom name at once is saved every time: the retry picks the next free slug", async () => {
      for (let round = 0; round < ROUNDS; round++) {
        const id = await newTheme(`Mismo ${round}`);
        const name = `Golden ${round} retriever`;
        const results = await Promise.all(range(0, 3).map(() => create(id, { nameMode: "custom", name })));
        assert.deepEqual(results.map((d) => d.nameNumber).sort((a, b) => a - b), [1, 2, 3], `round ${round}`);
        const base = `golden-${round}-retriever`;
        assert.deepEqual(results.map((d) => d.slug).sort(), [base, `${base}-2`, `${base}-3`], `round ${round}`);
      }
    });

    it("a failed create in a race consumes nothing", async () => {
      for (let round = 0; round < ROUNDS; round++) {
        const id = await newTheme(`Falla ${round}`);
        const results = await Promise.allSettled(range(0, WRITERS).map((i) => create(id, i % 4 === 0 ? { categoryId: "no-existe" } : {})));
        const ok = results.filter((r) => r.status === "fulfilled").map((r) => r.value.nameNumber);
        assert.equal(results.length - ok.length, WRITERS / 4, `round ${round}`);
        assert.deepEqual(ok.sort((a, b) => a - b), range(1, ok.length), `round ${round}`);
        assert.equal(await lastNumber("design", id), ok.length);
      }
    });
  });

  describe("through the products repository (stage 3)", () => {
    const admin = { authUserId: "auth-admin", email: "admin@example.com", role: "owner" };
    let products;
    before(() => {
      products = createAdminRepository({ query: async (text, params) => (await pool.query(text, params)).rows });
    });
    const input = (categoryId, overrides = {}) => ({
      name: "", slug: "", description: "", categoryId, theme: "grafico", tags: [], details: [], featured: false, catalogCode: null,
      priceMinor: 1000, status: "draft", requiresQuote: false, sku: null, initialStock: 0, nameMode: "auto", ...overrides,
    });
    const create = (categoryId, overrides) => products.createProduct(admin, input(categoryId, overrides));

    it("simultaneous creates in a new category get 01…N, with distinct slugs", async () => {
      for (let round = 0; round < ROUNDS; round++) {
        const id = await newCategory(`Gorras ${round}`);
        const results = await Promise.all(range(0, WRITERS).map(() => create(id)));
        assert.deepEqual(results.map((p) => p.nameNumber).sort((a, b) => a - b), range(1, WRITERS), `round ${round}`);
        assert.equal(new Set(results.map((p) => p.slug)).size, WRITERS);
        assert.equal(await lastNumber("product", id), WRITERS);
      }
    });

    it("simultaneous creates in a category with products continue after them, archived included", async () => {
      for (let round = 0; round < ROUNDS; round++) {
        const id = await newCategory(`Buzos ${round}`);
        for (const status of ["active", "archived", "archived"]) {
          await products.createProduct(admin, { ...input(id, { name: unique("Buzo"), slug: unique("buzo"), status }), nameMode: undefined });
        }
        const results = await Promise.all(range(0, WRITERS).map(() => create(id)));
        assert.deepEqual(results.map((p) => p.nameNumber).sort((a, b) => a - b), range(4, WRITERS), `round ${round}`);
      }
    });

    it("the same custom name at once is saved every time: the retry picks the next free slug", async () => {
      for (let round = 0; round < ROUNDS; round++) {
        const id = await newCategory(`Iguales ${round}`);
        const name = `Taza ${round} cerámica`;
        const results = await Promise.all(range(0, 3).map(() => create(id, { nameMode: "custom", name })));
        assert.deepEqual(results.map((p) => p.nameNumber).sort((a, b) => a - b), [1, 2, 3], `round ${round}`);
        const base = `taza-${round}-ceramica`;
        assert.deepEqual(results.map((p) => p.slug).sort(), [base, `${base}-2`, `${base}-3`], `round ${round}`);
      }
    });

    it("a failed create in a race consumes nothing", async () => {
      for (let round = 0; round < ROUNDS; round++) {
        const id = await newCategory(`Fallas ${round}`);
        const sku = unique("SKU").toUpperCase();
        await products.createProduct(admin, { ...input(id, { name: unique("Ocupa"), slug: unique("ocupa"), sku }), nameMode: undefined });
        // Every fourth create reuses that SKU and is refused by the database.
        const results = await Promise.allSettled(range(0, WRITERS).map((i) => create(id, i % 4 === 0 ? { sku } : {})));
        const ok = results.filter((r) => r.status === "fulfilled").map((r) => r.value.nameNumber);
        assert.equal(results.length - ok.length, WRITERS / 4, `round ${round}`);
        assert.deepEqual(ok.sort((a, b) => a - b), range(2, ok.length), `round ${round}: after the product already there`);
        assert.equal(await lastNumber("product", id), ok.length + 1);
      }
    });
  });

  it("the preview never changes a counter", async () => {
    const before = (await pool.query("SELECT entity, group_key, last_number FROM name_sequences ORDER BY 1, 2")).rows;
    await Promise.all([naming.nextNumbers("design"), naming.nextNumbers("product"), naming.nextNumbers("design")]);
    assert.deepEqual((await pool.query("SELECT entity, group_key, last_number FROM name_sequences ORDER BY 1, 2")).rows, before);
  });
});
