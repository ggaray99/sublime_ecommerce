import { autoName, type NamedEntity, type NameSource } from "../../lib/naming.ts";
import { AdminDataError } from "../admin/repository.ts";
import { slugify } from "../admin/validation.ts";
import type { QueryFn } from "../db/client.ts";

/**
 * Numbering of automatic names (odd/tasks/auto-naming.md).
 *
 * Each entity and group (a design theme, a product category) has a counter in
 * `name_sequences` that only goes up. A create statement takes the next number with
 * `nameCtes`: one INSERT … ON CONFLICT DO UPDATE on the counter row, so PostgreSQL
 * locks that row and a concurrent create in the same group waits and gets the next
 * number. The counter, the name and the record are written by the same statement:
 * if the create fails, the number is not consumed. The unique index on
 * (group, number) of each table is the last guard.
 *
 * The first time a group asks for a number its counter starts at the greatest of:
 * the records in the group (archived included), the highest number already stored
 * for the group, and the highest "<label> NN" name of the table (any group, any case).
 */

export type ReservedName = { number: number; name: string; nameSource: NameSource; slug: string };

/** SQL placeholders (e.g. "$5") or expressions for the values `nameCtes` reads. */
export type NamePlaceholders = { group: string; label: string; custom: string; slugBase: string };

export type NameParams = { label: string; custom: string | null; slugBase: string };

const SLUG_MAX = 80;
/** A label's part of an automatic slug leaves room for "-<number>" and a collision suffix "-<k>". */
const LABEL_SLUG_MAX = 64;
/** Collision suffixes tried on create: "-2" … "-999". */
const SLUG_SUFFIX_LAST = 999;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CATEGORY_ID = /^[a-z0-9-]{1,40}$/;

type EntitySql = {
  /** The table of the named records. */
  table: string;
  /** The column that keeps the group a record was numbered in. */
  groupColumn: string;
  /** The table of the groups; its `label` is the start of the name. */
  groups: string;
  /** A group key (text) as the type of `groupColumn`. */
  key: (group: string) => string;
  /** Whether the record aliased `x` belongs to the group, now or when it was numbered. */
  member: (x: string, group: string) => string;
  validKey: (group: string) => boolean;
};

const ENTITIES: Record<NamedEntity, EntitySql> = {
  design: {
    table: "designs",
    groupColumn: "name_theme_id",
    groups: "design_themes",
    key: (group) => `(${group})::text::uuid`,
    member: (x, group) =>
      `(${x}.name_theme_id = (${group})::text::uuid OR EXISTS (SELECT 1 FROM design_theme_links l WHERE l.design_id = ${x}.id AND l.theme_id = (${group})::text::uuid))`,
    validKey: (group) => UUID.test(group),
  },
  product: {
    table: "products",
    groupColumn: "name_category_id",
    groups: "categories",
    key: (group) => `(${group})::text`,
    member: (x, group) => `(${x}.category_id = (${group})::text OR ${x}.name_category_id = (${group})::text)`,
    validKey: (group) => CATEGORY_ID.test(group),
  },
};

/** The number as text with two digits at least, like `formatNameNumber`. */
const formatSql = (number: string) => `(CASE WHEN ${number} < 10 THEN '0' || ${number} ELSE ${number}::text END)`;

/** The automatic name of a label and a number, as SQL (like `autoName`). */
export const autoNameSql = (label: string, number: string) => `(${label} || ' ' || ${formatSql(number)})`;

/** Where a group's counter starts the first time (see the module comment). */
function baselineSql(entity: NamedEntity, group: string, label: string): string {
  const { table, groupColumn, key, member } = ENTITIES[entity];
  const suffix = `substr(x.name, length(${label}) + 2)`;
  return `greatest(
      (SELECT count(*) FROM ${table} x WHERE ${member("x", group)}),
      (SELECT coalesce(max(x.name_number), 0) FROM ${table} x WHERE x.${groupColumn} = ${key(group)}),
      (SELECT coalesce(max(${suffix}::int), 0) FROM ${table} x
         WHERE lower(left(x.name, length(${label}) + 1)) = lower(${label} || ' ') AND ${suffix} ~ '^[0-9]{1,9}$')
    )::int`;
}

/**
 * CTEs that take the next number of a group and resolve the record's name and slug.
 * They end in `named (name_number, name, name_source, slug)`; the caller's INSERT
 * reads it and stores the group and number with the record. `custom` NULL = the
 * automatic name. The slug is `slugBase` (plus the number for an automatic name),
 * or the first free "-2" … "-999" variant of it.
 */
export function nameCtes(entity: NamedEntity, p: NamePlaceholders): string {
  const { table } = ENTITIES[entity];
  const label = `(${p.label})::text`;
  const custom = `(${p.custom})::text`;
  return `name_seq AS (
      INSERT INTO name_sequences (entity, group_key, last_number)
      VALUES ('${entity}', (${p.group})::text, ${baselineSql(entity, p.group, label)} + 1)
      ON CONFLICT (entity, group_key) DO UPDATE SET last_number = name_sequences.last_number + 1, updated_at = now()
      RETURNING last_number AS name_number
    ), name_base AS (
      SELECT name_number,
             coalesce(${custom}, ${autoNameSql(label, "name_number")}) AS name,
             CASE WHEN ${custom} IS NULL THEN 'auto' ELSE 'custom' END AS name_source,
             CASE WHEN ${custom} IS NULL THEN concat_ws('-', nullif((${p.slugBase})::text, ''), ${formatSql("name_number")})
                  ELSE (${p.slugBase})::text END AS slug_base
      FROM name_seq
    ), named AS (
      SELECT n.name_number, n.name, n.name_source,
             (SELECT c.slug FROM (
                SELECT 1 AS k, n.slug_base AS slug
                UNION ALL
                SELECT k, rtrim(left(n.slug_base, ${SLUG_MAX} - length(k::text) - 1), '-') || '-' || k FROM generate_series(2, ${SLUG_SUFFIX_LAST}) AS k
              ) c
              WHERE NOT EXISTS (SELECT 1 FROM ${table} t WHERE t.slug = c.slug) ORDER BY c.k LIMIT 1) AS slug
      FROM name_base n
    )`;
}

/**
 * The values `nameCtes` needs for a group label and an optional name written by
 * hand (blank = automatic). The automatic slug is the label's slug plus the number,
 * e.g. "perros-04"; a custom name's slug is its own.
 */
export function nameParams(label: string, customName?: string | null): NameParams {
  const custom = customName?.trim() || null;
  const slugBase = custom ? slugify(custom) : slugify(label).slice(0, LABEL_SLUG_MAX).replace(/-+$/, "");
  return { label, custom, slugBase };
}

const notFound = (entity: NamedEntity) =>
  new AdminDataError("not_found", entity === "design" ? "La subcategoría no existe." : "La categoría no existe.");

export function createNamingRepository(sql: QueryFn) {
  /** The current label of a group, or null when it does not exist. */
  async function groupLabel(entity: NamedEntity, group: string): Promise<string | null> {
    const { groups, key, validKey } = ENTITIES[entity];
    if (!validKey(group)) return null;
    const [row] = (await sql.query(`SELECT label FROM ${groups} WHERE id = ${key("$1")}`, [group])) as { label: string }[];
    return row?.label ?? null;
  }

  return {
    groupLabel,

    /**
     * Takes the next number of a group on its own, without creating a record. The
     * create statements embed `nameCtes` instead, so that a failed create does not
     * consume its number.
     */
    async reserve(entity: NamedEntity, group: string, customName?: string | null): Promise<ReservedName> {
      const label = await groupLabel(entity, group);
      if (label === null) throw notFound(entity);
      const p = nameParams(label, customName);
      const [row] = (await sql.query(
        `WITH ${nameCtes(entity, { group: "$1", label: "$2", custom: "$3", slugBase: "$4" })}
         SELECT name_number, name, name_source, slug FROM named`,
        [group, p.label, p.custom, p.slugBase],
      )) as { name_number: number; name: string; name_source: NameSource; slug: string }[];
      return { number: Number(row.name_number), name: row.name, nameSource: row.name_source, slug: row.slug };
    },

    /**
     * The number the next create would get in each group, for the forms' preview.
     * Read only: it reserves nothing, so a concurrent create can still take it.
     */
    async nextNumbers(entity: NamedEntity): Promise<Record<string, { label: string; next: number; name: string }>> {
      const { groups } = ENTITIES[entity];
      const rows = (await sql.query(
        `SELECT g.id::text AS group_key, g.label,
                coalesce(s.last_number, ${baselineSql(entity, "g.id", "g.label")}) + 1 AS next
         FROM ${groups} g
         LEFT JOIN name_sequences s ON s.entity = $1 AND s.group_key = g.id::text`,
        [entity],
      )) as { group_key: string; label: string; next: number }[];
      return Object.fromEntries(rows.map((row) => [row.group_key, { label: row.label, next: Number(row.next), name: autoName(row.label, Number(row.next)) }]));
    },
  };
}
