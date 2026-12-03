"use server";

import { revalidatePath } from "next/cache";
import { dataError, formValues, requireAdmin, type AdminFormState } from "@/server/admin/guard";
import { getCustomerNotesRepository } from "@/server/customers/session";

const changed = () => revalidatePath("/admin", "layout");

export async function addCustomerNoteAction(_state: AdminFormState, form: FormData): Promise<AdminFormState> {
  const admin = await requireAdmin();
  const values = formValues(form);
  try {
    await getCustomerNotesRepository().add(admin, values.customer ?? "", values.body ?? "");
  } catch (error) {
    return dataError(error, values);
  }
  changed();
  return { ok: "Nota guardada." };
}

export async function deleteCustomerNoteAction(_state: AdminFormState, form: FormData): Promise<AdminFormState> {
  const admin = await requireAdmin();
  const values = formValues(form);
  try {
    await getCustomerNotesRepository().remove(admin, values.customer ?? "", values.noteId ?? "");
  } catch (error) {
    return dataError(error, values);
  }
  changed();
  return { ok: "Nota eliminada." };
}
