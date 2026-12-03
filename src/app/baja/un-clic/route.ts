import { hasDatabase } from "@/server/db/client";
import { getMarketingRepository } from "@/server/marketing/session";

const token = (request: Request) => new URL(request.url).searchParams.get("t") ?? "";

/** One-click unsubscribe of mail clients (List-Unsubscribe-Post, RFC 8058). */
export async function POST(request: Request) {
  const done = hasDatabase() && (await getMarketingRepository().unsubscribe(token(request)));
  return new Response(done ? "Listo" : "No encontrado", { status: done ? 200 : 404, headers: { "Cache-Control": "no-store" } });
}

/** A client that opens the address instead gets the page with the button. */
export function GET(request: Request) {
  return new Response(null, { status: 303, headers: { Location: `/baja?t=${encodeURIComponent(token(request))}` } });
}
