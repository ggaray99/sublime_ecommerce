import { getSessionCookie } from "better-auth/cookies";
import { NextResponse, type NextRequest } from "next/server";
import { bodyTooLarge } from "@/lib/body-limit";
import { isAuthEnabled } from "@/server/auth/config";
import { getSql, hasDatabase } from "@/server/db/client";
import { PREVIEW_COOKIE, verifyPreviewToken } from "@/server/preview";
import { createStoreStatusRepository, envClosed, isStoreClosed } from "@/server/store-status";

/** Open or closed (set from /admin/ajustes; SUBLIME_MAINTENANCE until then). */
const storeClosed = () => (hasDatabase() ? isStoreClosed(() => createStoreStatusRepository(getSql()).get()) : Promise.resolve(envClosed()));

/** Paths that keep working during maintenance: the admin panel, what it needs to sign in, and the consumer's own pages (unsubscribe, withdrawal). */
const OPEN_DURING_MAINTENANCE =
  /^\/(mantenimiento|vista-previa|admin|cuenta|recuperar|restablecer|verificar-email|baja|arrepentimiento|api\/auth|api\/admin|api\/internal|api\/mercadopago|media)(\/|$)/;

/** Account area and admin panel: signed-out visitors go to the sign-in page. */
const NEEDS_SESSION = /^\/(admin(\/.*)?|cuenta|cuenta\/(direcciones|contrasena)(\/.*)?)$/;

/**
 * Two jobs, before any page renders:
 *
 * 1. Store closed (button in /admin/ajustes): every public page shows
 *    /mantenimiento, kept out of search engines. The admin panel stays
 *    reachable, and admins in preview (signed cookie) see the real store.
 * 2. Sends signed-out visitors of the account area and the admin panel to the
 *    sign-in page. This only checks that a session cookie exists: the pages
 *    validate the session on the server, and admin pages also check admin_users.
 *    Where accounts are disabled, requests pass through and the pages explain it.
 */
export default async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (bodyTooLarge(pathname, request.headers.get("content-length"), Boolean(getSessionCookie(request)))) {
    return new NextResponse("El archivo es demasiado grande.", { status: 413 });
  }

  const previewing = () => verifyPreviewToken(request.cookies.get(PREVIEW_COOKIE)?.value, process.env.BETTER_AUTH_SECRET);
  if (!OPEN_DURING_MAINTENANCE.test(pathname) && (await storeClosed()) && !previewing()) {
    if (pathname === "/robots.txt") {
      return new NextResponse("User-agent: *\nDisallow: /\n", { headers: { "Content-Type": "text/plain" } });
    }
    const response = NextResponse.rewrite(new URL("/mantenimiento", request.url));
    response.headers.set("X-Robots-Tag", "noindex, nofollow");
    return response;
  }

  if (NEEDS_SESSION.test(pathname) && isAuthEnabled() && !getSessionCookie(request)) {
    return NextResponse.redirect(new URL("/cuenta/ingresar", request.url));
  }
  return NextResponse.next();
}

export const config = {
  // Everything but build assets, optimized images and public files (they never reveal the store).
  matcher: ["/((?!_next/static|_next/image|brand/|demo/|lab/|icon.png|apple-icon.png|favicon.ico).*)"],
};
