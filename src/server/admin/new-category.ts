import { nextCategoryOrder, type CategoryRepository } from "./categories-repository.ts";
import { AdminDataError, type Admin } from "./repository.ts";
import { parseCategoryCreate, type CategoryCreateInput } from "./validation.ts";
import type { Validated } from "../customers/validation.ts";

/**
 * "Nueva categoría…" of the product form (odd/tasks/auto-naming.md). The category is
 * created exactly as the create form of /admin/categorias creates it with its
 * defaults: visible, no tagline, description or image, the id derived from the label,
 * and the order after the last category.
 */

/** Reads the label typed in "Nueva categoría…"; errors are keyed `newCategory`. */
export function parseNewCategory(label: string): Validated<CategoryCreateInput> | { ok: false; errors: { newCategory: string } } {
  // The order is set when it is created (nextCategoryOrder); "0" only passes validation.
  const parsed = parseCategoryCreate({ label, tagline: "", description: "", sortOrder: "0", active: "on" });
  if (parsed.ok) return parsed;
  const message = !label.trim()
    ? "Escribí el nombre de la nueva categoría."
    : (parsed.errors.label ?? "El nombre de la categoría necesita letras o números.");
  return { ok: false, errors: { newCategory: message } };
}

/** Creates the category; an existing one (same id) is refused, never reused: the admin picks it from the list. */
export async function createNewCategory(
  repo: CategoryRepository,
  admin: Admin,
  input: CategoryCreateInput,
): Promise<{ id: string } | { error: string }> {
  try {
    const sortOrder = nextCategoryOrder(await repo.listCategories());
    return { id: (await repo.createCategory(admin, { ...input, sortOrder })).id };
  } catch (error) {
    if (error instanceof AdminDataError && error.code === "conflict") {
      return { error: `Ya existe una categoría «${input.label}» (o con el mismo identificador): elegila de la lista.` };
    }
    throw error;
  }
}
