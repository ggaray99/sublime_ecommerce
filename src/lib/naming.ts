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
