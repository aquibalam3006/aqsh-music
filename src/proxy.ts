import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { hardenCookie, isTemporaryAuthError, sessionStillActive } from "./server/session-cookies";

/**
 * Runs only where sessions matter: /admin, the listener account pages, the
 * auth pages and the listener's own API (/api/me, see `config.matcher`). The landing page and the rest of the
 * public site never touch auth, so they stay static and cookie-free.
 *
 * 1. Refreshes the Supabase session so access tokens are rotated into fresh
 *    (HTTP-only) cookies; Server Components can't write cookies themselves.
 * 2. Optimistic redirects: no session → the right sign-in page. This is a
 *    convenience, not the security boundary: every protected page and Server
 *    Action verifies the session itself (src/server/auth.ts, accounts.ts),
 *    and Row Level Security checks it again in the database.
 */
export async function proxy(request: NextRequest) {
  const url = process.env.SUPABASE_URL?.trim();
  const key = (process.env.SUPABASE_PUBLISHABLE_KEY ?? process.env.SUPABASE_ANON_KEY)?.trim();
  const { pathname } = request.nextUrl;
  // Not configured: let the pages render their own "Supabase is not configured" message.
  if (!url || !key) return NextResponse.next();

  let response = NextResponse.next({ request });
  const supabase = createServerClient(url, key, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (list, headers) => {
        for (const { name, value } of list) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of list) response.cookies.set(name, value, hardenCookie(options));
        // Responses that set auth cookies must never be cached by a CDN.
        for (const [name, value] of Object.entries(headers ?? {})) response.headers.set(name, value);
      },
    },
  });

  // A Server Action (a form or button on a page that's already open) checks the session itself
  // and answers "your session has ended" with a "Sign in again" link, so the page stays as it was
  // (Phase 4.5). The proxy neither redirects it nor clears cookies during it: Next reloads the
  // page after an action whose response changed cookies, which would throw the page away.
  const isServerAction = request.method === "POST" && request.headers.has("next-action");

  // The token and "is this session still active?" are checked together (Phase 5.4: one round trip
  // instead of two in a row); with no session cookie at all there's nothing to ask the database.
  const hasSessionCookie = request.cookies.getAll().some((c) => /^sb-.+-auth-token(\.\d+)?$/.test(c.name));
  const [{ data, error }, active] = await Promise.all([
    supabase.auth.getClaims(),
    hasSessionCookie ? sessionStillActive(supabase) : Promise.resolve(true),
  ]);
  let signedIn = Boolean(data?.claims?.sub);
  // Ended elsewhere ("sign out on all devices", a password change): drop the dead cookies now
  // (on the next page load, for an action).
  if (signedIn && !active) {
    if (!isServerAction) await supabase.auth.signOut({ scope: "local" }).catch(() => {});
    signedIn = false;
  }

  const isAdmin = pathname === "/admin" || pathname.startsWith("/admin/");
  // Couldn't check just now (Phase 5.5): the page checks for itself and shows an error, not the sign-in page.
  const unknown = isTemporaryAuthError(error);
  const toLogin = !signedIn && !isServerAction && !unknown
    ? isAdmin && pathname !== "/admin/login"
      ? "/admin/login"
      : pathname === "/account" || pathname.startsWith("/account/")
        ? `/login?next=${encodeURIComponent(pathname)}`
        : null
    : null;

  if (toLogin) {
    const login = new URL(toLogin, request.nextUrl);
    const redirect = NextResponse.redirect(login);
    // Keep any cookie changes (e.g. a cleared, expired session).
    for (const cookie of response.cookies.getAll()) redirect.cookies.set(cookie);
    redirect.headers.set("Cache-Control", "private, no-store");
    return redirect;
  }
  response.headers.set("Cache-Control", "private, no-store");
  response.headers.set("X-Robots-Tag", "noindex, nofollow");
  return response;
}

export const config = {
  matcher: [
    "/admin",
    "/admin/:path*",
    "/account",
    "/account/:path*",
    "/login",
    "/signup",
    "/forgot-password",
    "/reset-password",
    "/auth/:path*",
    "/api/me/:path*",
  ],
};
