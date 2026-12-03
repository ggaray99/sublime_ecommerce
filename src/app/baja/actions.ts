"use server";

import { redirect } from "next/navigation";
import { hasDatabase } from "@/server/db/client";
import { getMarketingRepository } from "@/server/marketing/session";

/** No sign-in: the token of the announcement's link only allows unsubscribing. */
export async function unsubscribeAction(form: FormData): Promise<void> {
  const done = hasDatabase() && (await getMarketingRepository().unsubscribe(String(form.get("token") ?? "")));
  redirect(`/baja?estado=${done ? "listo" : "invalido"}`);
}
