// Automatic names for designs (odd/tasks/auto-naming.md, stage 2): the create and
// edit rules through the form parser, the repository and the admin file flow.
// Simultaneous creates on real PostgreSQL: tests/naming-concurrency.test.mjs.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import sharp from "sharp";
import { automaticLabelOf, hasAlphanumeric, NAME_NEEDS_ALPHANUMERIC } from "../src/lib/naming.ts";
import { AdminDataError } from "../src/server/admin/repository.ts";
import { createDesignWithFile } from "../src/server/designs/admin-flow.ts";
import { prepareDesignFile } from "../src/server/designs/files.ts";
import { createDesignRepository } from "../src/server/designs/repository.ts";
import { parseDesignInput } from "../src/server/designs/validation.ts";

const files = (folder) =>
  readdirSync(join("db", folder))
    .filter((name) => name.endsWith(".sql"))
    .sort()
    .map((name) => readFileSync(join("db", folder, name), "utf8"));

const admin = { authUserId: "auth-admin", email: "admin@example.com", role: "owner" };
const THEME = "11111111-1111-4111-8111-111111111111";
const known = [{ id: THEME }];

describe("name helpers", () => {
  it("tells names with letters or numbers from the rest, in any alphabet", () => {
    assert.deepEqual(["Perros 04", "Ñandú", "42", "日本", "¡¡!!", "  ", "—·—"].map(hasAlphanumeric), [true, true, true, true, false, false, false]);
  });

  it("spots a hand-written name shaped like an automatic one", () => {
    const labels = ["Perros", "Selección Argentina"];
    assert.equal(automaticLabelOf("perros 09", labels), "Perros");
    assert.equal(automaticLabelOf("  Selección   Argentina 1 ", labels), "Selección Argentina");
    assert.equal(automaticLabelOf("Perros grandes 2", labels), null);
    assert.equal(automaticLabelOf("Perros 09b", labels), null);
    assert.equal(automaticLabelOf("Golden Retriever", labels), null);
  });
});

describe("design form input with automatic names", () => {
  const base = { kinds: ["tshirt"], themes: [THEME] };

  it("automatic: ignores the posted name and leaves name and slug to the database", () => {
    const result = parseDesignInput({ ...base, nameMode: "auto", nameTheme: THEME, name: "Perros 04 (vista previa)" }, {}, known);
    assert.equal(result.ok, true, JSON.stringify(result.errors));
    assert.deepEqual([result.value.name, result.value.slug, result.value.nameMode, result.value.nameThemeId], ["", "", "auto", THEME]);
  });

  it("custom: keeps the written name and a blank slug for the database to derive", () => {
    const result = parseDesignInput({ ...base, nameMode: "custom", nameTheme: THEME, name: " Golden Retriever " }, {}, known);
    assert.deepEqual([result.value.name, result.value.slug, result.value.nameMode], ["Golden Retriever", "", "custom"]);
  });

  it("requires the name theme, or a new one, when creating", () => {
    assert.equal(parseDesignInput({ ...base, nameMode: "auto" }, {}, known).errors.nameThemeId, "Elegí la subcategoría que numera el diseño.");
    assert.equal(parseDesignInput({ ...base, nameMode: "auto", nameTheme: "22222222-2222-4222-8222-222222222222" }, {}, known).errors.nameThemeId, "Elegí una subcategoría de la lista.");
    const typed = parseDesignInput({ ...base, nameMode: "auto", nameTheme: "nueva" }, {}, known);
    assert.equal(typed.ok, true);
    assert.equal(typed.value.nameThemeId, null, "created by the action on save");
  });

  it("refuses an empty name or one without letters or numbers, creating and editing", () => {
    assert.equal(parseDesignInput({ ...base, nameMode: "custom", nameTheme: THEME, name: "  " }, {}, known).errors.name, "Poné un nombre para el diseño.");
    assert.equal(parseDesignInput({ ...base, nameMode: "custom", nameTheme: THEME, name: "¡¡!!" }, {}, known).errors.name, NAME_NEEDS_ALPHANUMERIC);
    assert.equal(parseDesignInput({ ...base, name: "—·—", slug: "otro" }, {}, known).errors.name, NAME_NEEDS_ALPHANUMERIC);
  });

  it("asks for the URL when a custom name has nothing to build it from", () => {
    const result = parseDesignInput({ ...base, nameMode: "custom", nameTheme: THEME, name: "日本" }, {}, known);
    assert.equal(result.errors.slug, "Escribí la URL: el nombre no tiene letras que sirvan para armarla.");
    assert.equal(parseDesignInput({ ...base, nameMode: "custom", nameTheme: THEME, name: "日本", slug: "japon" }, {}, known).ok, true);
  });

  it("keeps the edit form as before: no naming fields, the slug from the name", () => {
    const result = parseDesignInput({ ...base, name: "Gato astronauta" }, {}, known);
    assert.deepEqual([result.value.slug, "nameMode" in result.value, "nameThemeId" in result.value], ["gato-astronauta", false, false]);
  });
});

describe("creating and editing numbered designs (PGlite)", () => {
  let db;
  let repo;

  before(async () => {
    db = new PGlite();
    for (const text of [...files("migrations"), ...files("seed")]) await db.exec(text);
    repo = createDesignRepository({ query: async (text, params) => (await db.query(text, params)).rows });
  });
  after(() => db.close());

  const one = async (text, params) => (await db.query(text, params)).rows[0];
  const theme = async (label) => (await repo.createTheme(admin, label)).id;
  const input = (themeId, overrides = {}) => ({ name: "", slug: "", description: "", categoryId: null, kinds: ["tshirt"], colors: {}, themeIds: [], nameMode: "auto", nameThemeId: themeId, ...overrides });
  const create = async (themeId, overrides) => repo.getDesign(await repo.createDesign(admin, input(themeId, overrides)));
  const legacy = async (name, slug, themeId, status = "draft") => {
    const { id } = await one("INSERT INTO designs (slug, name, status, image_url) VALUES ($1, $2, $3, '/x.webp') RETURNING id", [slug, name, status]);
    if (themeId) await db.query("INSERT INTO design_theme_links (design_id, theme_id) VALUES ($1, $2)", [id, themeId]);
    return id;
  };
  const counter = async (themeId) => (await one("SELECT last_number FROM name_sequences WHERE entity = 'design' AND group_key = $1", [themeId]))?.last_number;

  it("the first design of a new theme is 01, then 02, with its slug and the theme linked", async () => {
    const id = await theme("Selección Argentina");
    const first = await create(id);
    assert.deepEqual(
      [first.name, first.slug, first.nameNumber, first.nameSource, first.nameThemeId, first.nameThemeLabel, first.themeIds],
      ["Selección Argentina 01", "seleccion-argentina-01", 1, "auto", id, "Selección Argentina", [id]],
    );
    assert.equal((await create(id)).name, "Selección Argentina 02");
  });

  it("continues after the theme's designs, archived included", async () => {
    const id = await theme("Perros");
    await legacy("Caniche", "caniche", id);
    await legacy("Salchicha", "salchicha", id, "published");
    await legacy("Bulldog", "bulldog", id, "archived");
    assert.equal((await create(id)).name, "Perros 04");
  });

  it("a custom name takes the next number and keeps its own slug; the other themes stay linked", async () => {
    const id = await theme("Caballos");
    const other = await theme("Campo");
    const custom = await create(id, { nameMode: "custom", name: "Golden Retriever", themeIds: [other] });
    assert.deepEqual([custom.name, custom.slug, custom.nameNumber, custom.nameSource], ["Golden Retriever", "golden-retriever", 1, "custom"]);
    assert.deepEqual(new Set(custom.themeIds), new Set([id, other]));
    assert.equal((await create(id)).name, "Caballos 02");
  });

  it("a custom name shaped like an automatic one is saved as written", async () => {
    const id = await theme("Gatos");
    const custom = await create(id, { nameMode: "custom", name: "Gatos 09" });
    assert.deepEqual([custom.name, custom.slug, custom.nameNumber, custom.nameSource], ["Gatos 09", "gatos-09", 1, "custom"]);
    // The sequence may produce the same name later: allowed, with its own slug.
    await db.query("UPDATE name_sequences SET last_number = 8 WHERE entity = 'design' AND group_key = $1", [id]);
    const later = await create(id);
    assert.deepEqual([later.name, later.slug], ["Gatos 09", "gatos-09-2"]);
  });

  it("adds a suffix when the slug is taken, and respects a slug typed by hand", async () => {
    const id = await theme("Motos");
    await legacy("Vieja", "motos-01", null);
    assert.equal((await create(id)).slug, "motos-01-2");
    assert.equal((await create(id, { slug: "mi-moto" })).slug, "mi-moto");
    await assert.rejects(create(id, { slug: "mi-moto" }), (error) => error instanceof AdminDataError && /slug/.test(error.message));
  });

  it("a failed create consumes no number", async () => {
    const id = await theme("Aves");
    await create(id);
    await assert.rejects(create(id, { categoryId: "no-existe" }), (error) => error instanceof AdminDataError && error.code === "not_found");
    assert.equal(await counter(id), 1);
    assert.equal((await create(id)).name, "Aves 02");
  });

  it("refuses an unknown name theme without touching any counter", async () => {
    const before = await one("SELECT count(*)::int AS n FROM name_sequences");
    await assert.rejects(create("33333333-3333-4333-8333-333333333333"), (error) => error instanceof AdminDataError && error.code === "not_found");
    await assert.rejects(create("perros"), (error) => error instanceof AdminDataError && error.code === "not_found");
    assert.deepEqual(await one("SELECT count(*)::int AS n FROM name_sequences"), before);
  });

  it("renaming keeps the number, theme and slug; the generated name makes it automatic again", async () => {
    const id = await theme("Fútbol");
    const design = await create(id);
    const edit = (name) => repo.updateDesign(admin, design.id, { ...input(id), name, slug: design.slug, themeIds: design.themeIds, nameMode: undefined, nameThemeId: undefined });
    await edit("Messi");
    let saved = await repo.getDesign(design.id);
    assert.deepEqual([saved.name, saved.slug, saved.nameNumber, saved.nameThemeId, saved.nameSource], ["Messi", design.slug, 1, id, "custom"]);
    await edit("Messi");
    assert.equal((await repo.getDesign(design.id)).nameSource, "custom", "an unchanged custom name stays custom");
    await edit("Fútbol 01");
    saved = await repo.getDesign(design.id);
    assert.deepEqual([saved.name, saved.nameSource], ["Fútbol 01", "auto"]);
    assert.equal((await create(id)).name, "Fútbol 02", "renaming never frees or moves a number");
  });

  it("unticking the numbering theme keeps the name, number, theme and slug, and never links it back", async () => {
    const id = await theme("Autos");
    const other = await theme("Rutas");
    const design = await create(id);
    const edit = (themeIds) =>
      repo.updateDesign(admin, design.id, { ...input(id), name: design.name, slug: design.slug, themeIds, nameMode: undefined, nameThemeId: undefined });
    await edit([other]);
    await edit([other]); // a later save does not bring the numbering theme back
    const saved = await repo.getDesign(design.id);
    assert.deepEqual(
      [saved.themeIds, saved.nameThemeId, saved.nameNumber, saved.name, saved.slug, saved.nameSource],
      [[other], id, 1, "Autos 01", design.slug, "auto"],
    );
    assert.equal((await create(id)).name, "Autos 02");
  });

  it("designs created without a name mode keep the previous behavior: no number", async () => {
    const id = await repo.createDesign(admin, { name: "Sin número", slug: "sin-numero", description: "", categoryId: null, kinds: ["tshirt"], colors: {}, themeIds: [] });
    const design = await repo.getDesign(id);
    assert.deepEqual([design.name, design.nameNumber, design.nameThemeId, design.nameSource], ["Sin número", null, null, "custom"]);
  });

  it("logs the final name and number of the create", async () => {
    const id = await theme("Peces");
    const design = await create(id);
    const { changes } = await one("SELECT changes FROM audit_logs WHERE action = 'design.create' AND entity_id = $1", [design.id]);
    assert.deepEqual([changes.name, changes.slug, changes.nameNumber], ["Peces 01", "peces-01", 1]);
  });

  it("the file flow stores the files under the generated slug", async () => {
    const id = await theme("Flores");
    const stored = [];
    const deps = {
      repo,
      prepare: prepareDesignFile,
      store: async (slug) => {
        stored.push(slug);
        return { imageUrl: `/media/disenos/${slug}.webp`, sourcePath: `disenos/${slug}.png` };
      },
      remove: async () => {},
    };
    const bytes = await sharp({ create: { width: 600, height: 600, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer();
    const created = await createDesignWithFile(deps, admin, input(id), bytes, { publish: true });
    const design = await repo.getDesign(created.id);
    assert.deepEqual([design.name, design.status, design.imageUrl, stored], ["Flores 01", "published", "/media/disenos/flores-01.webp", ["flores-01"]]);
  });
});
