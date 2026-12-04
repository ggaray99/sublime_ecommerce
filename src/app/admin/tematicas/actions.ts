"use server";

import { redirect } from "next/navigation";
import { catalogChanged, dataError, formValues, requireAdmin, type AdminFormState } from "@/server/admin/guard";
import { getThemeAdminRepository } from "@/server/admin/session";
import type { Admin } from "@/server/admin/repository";

const LIST = "/admin/tematicas";

/** Runs one change on a theme and refreshes the panel and the store. */
async function change(form: FormData, run: (admin: Admin, values: Record<string, string>) => Promise<string>): Promise<AdminFormState> {
  const admin = await requireAdmin();
  const values = formValues(form);
  let ok;
  try {
    ok = await run(admin, values);
  } catch (error) {
    return dataError(error, values);
  }
  catalogChanged(LIST);
  return { ok };
}

export async function createThemeAction(_state: AdminFormState, form: FormData): Promise<AdminFormState> {
  return change(form, async (admin, values) => {
    await getThemeAdminRepository().create(admin, values.label ?? "");
    return "Subcategoría creada.";
  });
}

export async function renameThemeAction(_state: AdminFormState, form: FormData): Promise<AdminFormState> {
  return change(form, async (admin, values) => {
    await getThemeAdminRepository().rename(admin, values.themeId ?? "", values.label ?? "");
    return "Nombre guardado. Los diseños ya creados conservan su nombre y su número.";
  });
}

export async function setThemeActiveAction(_state: AdminFormState, form: FormData): Promise<AdminFormState> {
  return change(form, async (admin, values) => {
    const active = values.active === "true";
    await getThemeAdminRepository().setActive(admin, values.themeId ?? "", active);
    return active ? "Subcategoría reactivada." : "Subcategoría archivada: ya no aparece en la tienda ni en diseños nuevos.";
  });
}

export async function moveThemeAction(form: FormData): Promise<void> {
  const admin = await requireAdmin();
  const values = formValues(form);
  await getThemeAdminRepository().move(admin, values.themeId ?? "", values.direction === "up" ? "up" : "down");
  catalogChanged(LIST);
}

export async function deleteThemeAction(_state: AdminFormState, form: FormData): Promise<AdminFormState> {
  const admin = await requireAdmin();
  const values = formValues(form);
  try {
    await getThemeAdminRepository().remove(admin, values.themeId ?? "");
  } catch (error) {
    return dataError(error, values);
  }
  catalogChanged(LIST);
  redirect(LIST);
}
