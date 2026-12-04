import { AdminDataError, type Admin } from "../admin/repository.ts";
import type { QueryFn } from "../db/client.ts";
import { createDesignRepository } from "./repository.ts";
import { parseThemeLabel } from "./themes.ts";

/** A theme as the administration sees it. */
export type AdminTheme = {
  id: string;
  slug: string;
  label: string;
  active: boolean;
  /** Designs linked to it, in any status. */
  designCount: number;
  publishedCount: number;
  /** Individual products linked to it. */
  productCount: number;
  /** Existing designs numbered with it. */
  numberedCount: number;
  /** The last automatic number handed out; 0 when it never numbered a design. */
  lastNumber: number;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ORDER = "t.sort_order, t.label, t.slug";

const SELECT_THEMES = `
  SELECT t.id, t.slug, t.label, t.active,
         (SELECT count(*)::int FROM design_theme_links l WHERE l.theme_id = t.id) AS "designCount",
         (SELECT count(*)::int FROM design_theme_links l JOIN designs d ON d.id = l.design_id
            WHERE l.theme_id = t.id AND d.status = 'published') AS "publishedCount",
         (SELECT count(*)::int FROM product_theme_links l WHERE l.theme_id = t.id) AS "productCount",
         (SELECT count(*)::int FROM designs d WHERE d.name_theme_id = t.id) AS "numberedCount",
         coalesce((SELECT s.last_number FROM name_sequences s WHERE s.entity = 'design' AND s.group_key = t.id::text), 0) AS "lastNumber"
  FROM design_themes t`;

const notFound = () => new AdminDataError("not_found", "La subcategoría no existe.");
const duplicate = (label: string) => new AdminDataError("conflict", `Ya existe una subcategoría con el nombre «${label}».`);

/** Audit insert for a statement whose CTE `changed` returns the theme `id`. */
const log = (action: string, first: number) => `
  INSERT INTO audit_logs (actor_auth_user_id, actor_email, action, entity, entity_id, changes)
  SELECT $${first}, $${first + 1}, '${action}', 'design', id::text, $${first + 2}::jsonb FROM changed`;

function parsed(label: string) {
  const result = parseThemeLabel(label);
  if (!result.ok) throw new AdminDataError("conflict", result.error);
  return result;
}

export function createThemeAdminRepository(sql: QueryFn) {
  async function get(id: string): Promise<AdminTheme> {
    if (!UUID.test(id)) throw notFound();
    const [theme] = (await sql.query(`${SELECT_THEMES} WHERE t.id = $1`, [id])) as AdminTheme[];
    if (!theme) throw notFound();
    return theme;
  }

  const list = async () => (await sql.query(`${SELECT_THEMES} ORDER BY ${ORDER}`)) as AdminTheme[];

  return {
    get,
    list,

    async create(actor: Admin, label: string): Promise<void> {
      const theme = parsed(label);
      const [existing] = await sql.query("SELECT 1 FROM design_themes WHERE slug = $1", [theme.slug]);
      if (existing) throw duplicate(theme.label);
      await createDesignRepository(sql).createTheme(actor, theme.label);
    },

    /** The slug follows the name. Numbering is keyed by id: no design is renamed or renumbered. */
    async rename(actor: Admin, id: string, label: string): Promise<void> {
      const theme = parsed(label);
      const current = await get(id);
      if (current.label === theme.label) return;
      try {
        await sql.query(
          `WITH changed AS (UPDATE design_themes SET label = $2, slug = $3, updated_at = now() WHERE id = $1 RETURNING id)
           ${log("design.theme_update", 4)}`,
          [id, theme.label, theme.slug, actor.authUserId, actor.email, JSON.stringify({ label: theme.label, before: current.label, after: theme.label })],
        );
      } catch (error) {
        if ((error as { code?: string }).code === "23505") throw duplicate(theme.label);
        throw error;
      }
    },

    async setActive(actor: Admin, id: string, active: boolean): Promise<void> {
      const current = await get(id);
      if (current.active === active) return;
      await sql.query(
        `WITH changed AS (UPDATE design_themes SET active = $2, updated_at = now() WHERE id = $1 RETURNING id)
         ${log(active ? "design.theme_restore" : "design.theme_archive", 3)}`,
        [id, active, actor.authUserId, actor.email, JSON.stringify({ label: current.label })],
      );
    },

    /** Swaps the theme with its neighbour and numbers the whole list, in one statement. */
    async move(actor: Admin, id: string, direction: "up" | "down"): Promise<void> {
      const themes = await list();
      const from = themes.findIndex((theme) => theme.id === id);
      if (from < 0) throw notFound();
      const to = from + (direction === "up" ? -1 : 1);
      if (to < 0 || to >= themes.length) return;
      const ids = themes.map((theme) => theme.id);
      [ids[from], ids[to]] = [ids[to], ids[from]];
      await sql.query(
        `WITH ordered AS (
           UPDATE design_themes t SET sort_order = o.position::int, updated_at = now()
           FROM unnest($1::uuid[]) WITH ORDINALITY AS o (id, position) WHERE t.id = o.id RETURNING t.id
         ), changed AS (SELECT id FROM ordered WHERE id = $2)
         ${log("design.theme_order", 3)}`,
        [ids, id, actor.authUserId, actor.email, JSON.stringify({ label: themes[from].label, position: to + 1 })],
      );
    },

    /** Only a theme without designs or products that never numbered one: anything else is history. */
    async remove(actor: Admin, id: string): Promise<void> {
      const current = await get(id);
      if (current.designCount) {
        throw new AdminDataError("conflict", `«${current.label}» tiene diseños asociados (${current.designCount}). Quitales la subcategoría o archivala.`);
      }
      if (current.productCount) {
        throw new AdminDataError("conflict", `«${current.label}» tiene productos asociados (${current.productCount}). Quitales la subcategoría o archivala.`);
      }
      const history = new AdminDataError("conflict", `«${current.label}» ya numeró diseños: se conserva para no repetir números. Podés archivarla.`);
      if (current.lastNumber || current.numberedCount) throw history;
      let removed: unknown[];
      try {
        removed = await sql.query(
          `WITH changed AS (
             DELETE FROM design_themes t WHERE t.id = $1
               AND NOT EXISTS (SELECT 1 FROM design_theme_links l WHERE l.theme_id = t.id)
               AND NOT EXISTS (SELECT 1 FROM product_theme_links l WHERE l.theme_id = t.id)
               AND NOT EXISTS (SELECT 1 FROM name_sequences s WHERE s.entity = 'design' AND s.group_key = t.id::text)
             RETURNING t.id
           )
           ${log("design.theme_delete", 2)} RETURNING entity_id`,
          [id, actor.authUserId, actor.email, JSON.stringify({ label: current.label })],
        );
      } catch (error) {
        if ((error as { code?: string }).code === "23503") throw history;
        throw error;
      }
      // A design took the theme between the check and the delete.
      if (!removed.length) throw new AdminDataError("conflict", `«${current.label}» empezó a usarse: no se eliminó.`);
    },
  };
}
