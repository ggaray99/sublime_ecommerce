// Theme administration (odd/tasks/launch-readiness.md S1) on PostgreSQL (PGlite).
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { AdminDataError } from "../src/server/admin/repository.ts";
import { createDesignRepository, listStorefrontDesigns } from "../src/server/designs/repository.ts";
import { createThemeAdminRepository } from "../src/server/designs/themes-admin.ts";
import { designFilterOptions } from "../src/lib/designs/catalog-filters.ts";

const dbDir = join(import.meta.dirname, "..", "db");
const sqlFiles = (folder) =>
  readdirSync(join(dbDir, folder))
    .filter((name) => name.endsWith(".sql"))
    .sort()
    .map((name) => readFileSync(join(dbDir, folder, name), "utf8"));

const admin = { authUserId: "auth-admin", email: "admin@example.com", role: "owner" };
const image = { imageUrl: "/media/disenos/gato-0123456789abcdef01234567.webp", sourcePath: "disenos/gato-0123456789abcdef01234567.png", width: 3000, height: 3000, opaque: false };
const input = (overrides = {}) => ({ name: "Diseño", slug: "diseno", description: "", categoryId: null, kinds: ["tshirt"], colors: {}, themeIds: [], ...overrides });
const conflict = (pattern) => (error) => error instanceof AdminDataError && error.code === "conflict" && pattern.test(error.message);

describe("theme administration", () => {
  let db;
  let sql;
  let designs;
  let themes;
  const byLabel = async (label) => (await themes.list()).find((theme) => theme.label === label);

  before(async () => {
    db = new PGlite();
    for (const file of [...sqlFiles("migrations"), ...sqlFiles("seed")]) await db.exec(file);
    sql = { query: async (text, params) => (await db.query(text, params)).rows };
    designs = createDesignRepository(sql);
    themes = createThemeAdminRepository(sql);
    const { rows } = await db.query(
      `SELECT p.legacy_id FROM products p WHERE p.status = 'active'
         AND EXISTS (SELECT 1 FROM product_variants v WHERE v.product_id = p.id AND v.active) ORDER BY p.legacy_id LIMIT 1`,
    );
    await designs.setMockupBase(admin, "tshirt", rows[0].legacy_id);
  });
  after(() => db.close());

  it("creates themes and refuses a name that already exists", async () => {
    await themes.create(admin, "Perros");
    await themes.create(admin, "Gatos");
    await themes.create(admin, "Rock");
    assert.deepEqual((await themes.list()).map((theme) => [theme.label, theme.active, theme.designCount]), [
      ["Gatos", true, 0],
      ["Perros", true, 0],
      ["Rock", true, 0],
    ]);
    await assert.rejects(() => themes.create(admin, "PERROS"), conflict(/Ya existe una subcategoría/));
    await assert.rejects(() => themes.create(admin, "  "), conflict(/Escribí el nombre/));
  });

  it("orders themes manually, and a new theme goes last once ordered", async () => {
    await themes.move(admin, (await byLabel("Rock")).id, "up");
    assert.deepEqual((await themes.list()).map((theme) => theme.label), ["Gatos", "Rock", "Perros"]);
    await themes.create(admin, "Anime");
    assert.deepEqual((await themes.list()).map((theme) => theme.label), ["Gatos", "Rock", "Perros", "Anime"]);
    // Moving past either end changes nothing.
    await themes.move(admin, (await byLabel("Gatos")).id, "up");
    await themes.move(admin, (await byLabel("Anime")).id, "down");
    assert.deepEqual((await designs.listThemes()).map((theme) => theme.label), ["Gatos", "Rock", "Perros", "Anime"]);
  });

  it("renames without touching existing design names or the numbering", async () => {
    const perros = await byLabel("Perros");
    const first = await designs.createDesign(admin, input({ slug: "", name: "", nameMode: "auto", nameThemeId: perros.id }));
    assert.equal((await designs.getDesign(first)).name, "Perros 01");
    await themes.rename(admin, perros.id, "Canes");
    assert.equal((await designs.getDesign(first)).name, "Perros 01");
    const second = await designs.createDesign(admin, input({ slug: "", name: "", nameMode: "auto", nameThemeId: perros.id }));
    assert.equal((await designs.getDesign(second)).name, "Canes 02");
    assert.equal((await themes.get(perros.id)).slug, "canes");
    await assert.rejects(() => themes.rename(admin, perros.id, "rock"), conflict(/Ya existe una subcategoría/));
    const counts = await themes.get(perros.id);
    assert.deepEqual([counts.designCount, counts.numberedCount, counts.lastNumber], [2, 2, 2]);
  });

  it("archives a theme: hidden from the store and from new numbering, kept on its designs", async () => {
    const canes = await byLabel("Canes");
    const id = await designs.createDesign(admin, input({ slug: "publicado", kinds: ["tshirt", "mug"], themeIds: [canes.id] }));
    await designs.setDesignImage(admin, id, image);
    await designs.setDesignStatus(admin, id, "published");
    await themes.setActive(admin, canes.id, false);
    assert.equal((await themes.get(canes.id)).active, false);
    assert.deepEqual((await listStorefrontDesigns(sql)).find((design) => design.id === id).themes, []);
    assert.deepEqual((await designs.getDesign(id)).themeIds, [canes.id]);
    await assert.rejects(() => designs.createDesign(admin, input({ slug: "", name: "", nameMode: "auto", nameThemeId: canes.id })), conflict(/archivada/));
    await assert.rejects(() => designs.createTheme(admin, "canes"), conflict(/archivada/));
    await themes.setActive(admin, canes.id, true);
    assert.equal((await listStorefrontDesigns(sql)).find((design) => design.id === id).themes.length, 1);
  });

  it("deletes only a theme without designs that never numbered one", async () => {
    const canes = await byLabel("Canes");
    await assert.rejects(() => themes.remove(admin, canes.id), conflict(/diseños asociados/));

    const rock = await byLabel("Rock");
    const numbered = await designs.createDesign(admin, input({ slug: "", name: "", nameMode: "auto", nameThemeId: rock.id }));
    await designs.deleteDesign(admin, numbered);
    // The design is gone, but its number was consumed: the history stays.
    await assert.rejects(() => themes.remove(admin, rock.id), conflict(/ya numeró/));

    const anime = await byLabel("Anime");
    await themes.remove(admin, anime.id);
    assert.equal(await byLabel("Anime"), undefined);
    const { rows } = await db.query(`SELECT action FROM audit_logs WHERE entity = 'design' AND entity_id = $1 ORDER BY created_at, id`, [anime.id]);
    assert.deepEqual(rows.map((row) => row.action), ["design.theme_create", "design.theme_delete"]);
  });

  it("offers the store filter in the manual order", () => {
    const options = designFilterOptions([
      { id: "a", bases: [], themes: [{ slug: "anime", label: "Anime", order: 2 }] },
      { id: "b", bases: [], themes: [{ slug: "rock", label: "Rock", order: 1 }] },
    ]);
    assert.deepEqual(options.themes.map((theme) => theme.slug), ["rock", "anime"]);
  });
});
