/**
 * Automatic names: "<group label> <number>", e.g. "Perros 04" or "Remeras 112".
 * Pure helpers shared by the server (which assigns the number) and the admin
 * forms (which only preview it). Rules: odd/tasks/auto-naming.md.
 */

/** Designs are numbered per theme, products per category. */
export type NamedEntity = "design" | "product";

/** Where a name came from: generated, or written or edited by hand. */
export type NameSource = "auto" | "custom";

/** 4 → "04", 12 → "12", 100 → "100". Two digits at least, never cut. */
export function formatNameNumber(number: number): string {
  return String(number).padStart(2, "0");
}

/** "Perros" + 4 → "Perros 04". */
export function autoName(label: string, number: number): string {
  return `${label} ${formatNameNumber(number)}`;
}

/** The value of the "Nueva subcategoría…" option in the design theme selector (theme ids are uuids). */
export const NEW_GROUP_OPTION = "nueva";

/**
 * The value of the "Nueva categoría…" option in the product category selector. The "+"
 * can never be part of a category id, so it cannot clash with a real category.
 */
export const NEW_CATEGORY_OPTION = "+nueva";

/** Shown in the form and returned by the server for a name without letters or numbers. */
export const NAME_NEEDS_ALPHANUMERIC = "El nombre necesita al menos una letra o un número.";

/** Whether a name has at least one letter or digit, in any alphabet. */
export function hasAlphanumeric(name: string): boolean {
  return /[\p{L}\p{N}]/u.test(name);
}

/**
 * The group label a hand-written name looks generated from ("perros 09" → "Perros"),
 * or null. Such a name is allowed, but that group's sequence may produce it again.
 */
export function automaticLabelOf(name: string, labels: readonly string[]): string | null {
  const trimmed = name.trim().replace(/\s+/g, " ").toLocaleLowerCase("es");
  return labels.find((label) => {
    const prefix = `${label.toLocaleLowerCase("es")} `;
    return trimmed.startsWith(prefix) && /^[0-9]{1,9}$/.test(trimmed.slice(prefix.length));
  }) ?? null;
}
