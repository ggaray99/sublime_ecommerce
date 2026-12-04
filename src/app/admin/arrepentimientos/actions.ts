"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin, type AdminFormState } from "@/server/admin/guard";
import { WithdrawalError } from "@/server/orders/withdrawals";
import { getWithdrawalRepository } from "@/server/settings/session";

export async function handleWithdrawalAction(_state: AdminFormState, form: FormData): Promise<AdminFormState> {
  const admin = await requireAdmin();
  const id = String(form.get("id") ?? "");
  const note = String(form.get("note") ?? "");
  try {
    await getWithdrawalRepository().markHandled(admin, id, note);
  } catch (error) {
    if (error instanceof WithdrawalError) return { error: error.message, values: { note } };
    throw error;
  }
  revalidatePath("/admin", "layout");
  return { ok: "Solicitud marcada como atendida." };
}
