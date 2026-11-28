// Automatic names "<group> NN" (odd/tasks/auto-naming.md, stage 1): counter, start,
// no reuse, custom names, slugs. Real races: tests/naming-concurrency.test.mjs.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { autoName, formatNameNumber } from "../src/lib/naming.ts";
import { AdminDataError } from "../src/server/admin/repository.ts";
import { createNamingRepository, nameCtes, nameParams } from "../src/server/naming/repository.ts";

const files = (folder) =>
  readdirSync(join("db", folder))
    .filter((name) => name.endsWith(".sql"))
    .sort()
    .map((name) => readFileSync(join("db", folder, name), "utf8"));

describe("name format", () => {
  it("pads to two digits and never cuts longer numbers", () => {
    assert.deepEqual([1, 9, 10, 99, 100, 1234].map(formatNameNumber), ["01", "09", "10", "99", "100", "1234"]);
    assert.equal(autoName("Selección Argentina", 1), "Selección Argentina 01");
  });

  it("derives the slug from the label for automatic names and from the name for custom ones", () => {
    assert.deepEqual(nameParams("Selección Argentina"), { label: "Selección Argentina", custom: null, slugBase: "seleccion-argentina" });
    assert.deepEqual(nameParams("Perros", "  Golden Retriever "), { label: "Perros", custom: "Golden Retriever", slugBase: "golden-retriever" });
    assert.equal(nameParams("Perros", "   ").custom, null, "a blank name is automatic");
  });
});

describe("numbering (PGlite)", () => {
  let db;
  let sql;
  let naming;

  before(async () => {
    db = new PGlite();
    for (const text of [...files("migrations"), ...files("seed")]) await db.exec(text);
    sql = { query: async (text, params) => (await db.query(text, params)).rows };
    naming = createNamingRepository(sql);
  });
  after(() => db.close());

  const one = async (text, params) => (await db.query(text, params)).rows[0];
  const theme = async (label) => (await one("INSERT INTO design_themes (slug, label) VALUES ($1, $2) RETURNING id", [label.toLowerCase().replace(/[^a-z0-9]+/g, "-"), label])).id;
  /** A design from before automatic names: hand-written name, no number. */
  const legacyDesign = async (name, slug, themeId, status = "draft") => {
    const { id } = await one("INSERT INTO designs (slug, name, status, image_url) VALUES ($1, $2, $3, '/x.webp') RETURNING id", [slug, name, status]);
    if (themeId) await db.query("INSERT INTO design_theme_links (design_id, theme_id) VALUES ($1, $2)", [id, themeId]);
    return id;
  };
  /** Creates a numbered design the way the create statement will: one statement, number + record + theme link. */
  const createDesign = async (themeId, customName = null) => {
    const p = nameParams(await naming.groupLabel("design", themeId), customName);
    return one(
      `WITH ${nameCtes("design", { group: "$1", label: "$2", custom: "$3", slugBase: "$4" })},
       created AS (
         INSERT INTO designs (slug, name, name_theme_id, name_number, name_source)
         SELECT slug, name, $1::text::uuid, name_number, name_source FROM named RETURNING id, slug, name, name_number, name_source
       ), linked AS (INSERT INTO design_theme_links (design_id, theme_id) SELECT id, $1::text::uuid FROM created)
       SELECT * FROM created`,
      [themeId, p.label, p.custom, p.slugBase],
    );
  };
  const counter = async (entity, group) => (await one("SELECT last_number FROM name_sequences WHERE entity = $1 AND group_key = $2", [entity, group]))?.last_number;

  it("leaves every existing record unnumbered and unrenamed", async () => {
    const { numbered, custom, total } = await one(
      "SELECT count(*) FILTER (WHERE name_number IS NOT NULL)::int AS numbered, count(*) FILTER (WHERE name_source = 'custom')::int AS custom, count(*)::int AS total FROM products",
    );
    assert.equal(numbered, 0);
    assert.equal(custom, total);
  });

  it("starts a new theme at 01 and goes on in order", async () => {
    const id = await theme("Selección Argentina");
    const names = [];
    for (let i = 0; i < 3; i++) names.push((await createDesign(id)).name);
    assert.deepEqual(names, ["Selección Argentina 01", "Selección Argentina 02", "Selección Argentina 03"]);
    const created = await createDesign(id);
    assert.deepEqual([created.slug, created.name_number, created.name_source], ["seleccion-argentina-04", 4, "auto"]);
  });

  it("continues after the existing designs of the theme, archived included: three Perros → Perros 04", async () => {
    const id = await theme("Perros");
    await legacyDesign("Caniche", "caniche", id);
    await legacyDesign("Salchicha", "salchicha", id, "published");
    await legacyDesign("Bulldog", "bulldog", id, "archived");
    assert.equal((await naming.nextNumbers("design"))[id].name, "Perros 04", "preview");
    assert.equal((await naming.nextNumbers("design"))[id].next, 4, "the preview reserves nothing");
    assert.equal((await createDesign(id)).name, "Perros 04");
  });

  it("continues after the highest existing name in the numbered format, in any theme and case", async () => {
    const id = await theme("Gatos");
    await legacyDesign("gatos 07", "gatos-viejo-7", null);
    await legacyDesign("Gatos 3", "gatos-viejo-3", id);
    await legacyDesign("Gatos 0012x", "gatos-raro", null); // not the numbered format
    assert.equal((await createDesign(id)).name, "Gatos 08");
  });

  it("never reuses a number: archived, deleted or renamed records keep theirs consumed", async () => {
    const id = await theme("Fútbol");
    const first = await createDesign(id);
    const second = await createDesign(id);
    await db.query("UPDATE designs SET status = 'archived' WHERE id = $1", [second.id]);
    await db.query("DELETE FROM designs WHERE id = $1", [second.id]);
    await db.query("UPDATE designs SET name = 'Messi', name_source = 'custom' WHERE id = $1", [first.id]);
    assert.equal((await createDesign(id)).name, "Fútbol 03");
    assert.equal(await counter("design", id), 3);
  });

  it("a custom name consumes the next number and keeps its own slug", async () => {
    const id = await theme("Caballos");
    const custom = await createDesign(id, "Golden Retriever");
    assert.deepEqual([custom.name, custom.slug, custom.name_number, custom.name_source], ["Golden Retriever", "golden-retriever", 1, "custom"]);
    assert.equal((await createDesign(id)).name, "Caballos 02");
  });

  it("adds a suffix when the slug already exists", async () => {
    const id = await theme("Motos");
    await legacyDesign("Vieja", "motos-01", null);
    await legacyDesign("Más vieja", "motos-01-2", null);
    assert.equal((await createDesign(id)).slug, "motos-01-3");
    await legacyDesign("Retro", "retro", null);
    assert.equal((await createDesign(id, "Retro")).slug, "retro-2");
  });

  it("keeps long labels inside the slug limit", async () => {
    const label = "Selección ".repeat(6).trim(); // 59 characters
    const id = await theme(label);
    const created = await createDesign(id);
    assert.equal(created.name, `${label} 01`);
    assert.ok(created.slug.length <= 80 && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(created.slug), created.slug);
  });

  it("uses three digits from 100 on", async () => {
    const id = await theme("Autos");
    await db.query("INSERT INTO name_sequences (entity, group_key, last_number) VALUES ('design', $1, 99)", [id]);
    assert.equal((await createDesign(id)).name, "Autos 100");
  });

  it("a failed create does not consume its number", async () => {
    const id = await theme("Aves");
    await createDesign(id);
    await assert.rejects(createDesign(id, "x".repeat(121)), /check constraint/);
    assert.equal(await counter("design", id), 1);
    assert.equal((await createDesign(id)).name, "Aves 02");
  });

  it("the database refuses a repeated number in a group", async () => {
    const id = await theme("Peces");
    await createDesign(id);
    await assert.rejects(
      db.query("INSERT INTO designs (slug, name, name_theme_id, name_number) VALUES ('peces-otro', 'Otro', $1, 1)", [id]),
      /designs_name_number_uq/,
    );
    await assert.rejects(db.query("INSERT INTO designs (slug, name, name_number) VALUES ('sin-grupo', 'Sin grupo', 5)"), /designs_name_number_group/);
  });

  it("products are numbered per category, apart from designs with the same label", async () => {
    await db.exec("INSERT INTO categories (id, label) VALUES ('remeras', 'Remeras')");
    const themeId = await theme("Remeras");
    await legacyDesign("Remeras 05", "remeras-viejo", themeId);
    const product = await naming.reserve("product", "remeras");
    assert.deepEqual([product.name, product.number, product.slug], ["Remeras 01", 1, "remeras-01"]);
    assert.equal((await createDesign(themeId)).name, "Remeras 06");
    assert.equal((await naming.reserve("product", "remeras")).name, "Remeras 02");
  });

  it("a product category with products continues after them, archived included", async () => {
    const { total } = await one("SELECT count(*)::int AS total FROM products WHERE category_id = 'stickers'");
    assert.ok(total > 0);
    await db.query("UPDATE products SET status = 'archived' WHERE id = (SELECT id FROM products WHERE category_id = 'stickers' LIMIT 1)");
    assert.equal((await naming.reserve("product", "stickers")).number, total + 1);
  });

  it("refuses unknown or malformed groups without touching any counter", async () => {
    const before = await one("SELECT count(*)::int AS n FROM name_sequences");
    for (const [entity, group] of [["design", "00000000-0000-4000-8000-000000000000"], ["design", "perros"], ["product", "no-existe"], ["product", "NO VALE"]]) {
      await assert.rejects(naming.reserve(entity, group), (error) => error instanceof AdminDataError && error.code === "not_found");
    }
    assert.deepEqual(await one("SELECT count(*)::int AS n FROM name_sequences"), before);
  });
});
