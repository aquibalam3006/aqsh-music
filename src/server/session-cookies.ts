import type { CookieOptions } from "@supabase/ssr";

/**
 * How Supabase session cookies are written, everywhere (Server Components,
 * Server Actions, route handlers and the proxy).
 *
 * - httpOnly: the session never needs to be read by browser code (the site
 *   has no browser-side Supabase client), so page scripts can't read it.
 * - secure in production: sent over HTTPS only (browsers also accept Secure
 *   cookies on http://localhost, so `next start` still works locally).
 * - sameSite lax: not sent on cross-site subrequests or form posts; Server
 *   Actions also check the request's Origin.
 *
 * The lifetime stays Supabase's: the cookie holds a 1-hour access token and a
 * rotating refresh token, refreshed by the proxy on account and admin routes.
 */
export function hardenCookie(options: CookieOptions = {}): CookieOptions {
  return {
    ...options,
    path: options.path ?? "/",
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
  };
}

/**
 * True when the auth check itself failed for now (network down, Supabase busy or rate-limiting):
 * that says nothing about the visitor, so it must never be read as "signed out" (Phase 5.5).
 */
export function isTemporaryAuthError(error: unknown): boolean {
  const { name, status } = (error ?? {}) as { name?: string; status?: number };
  return name === "AuthRetryableFetchError" || status === 429 || (typeof status === "number" && status >= 500);
}

/**
 * Whether the session behind the caller's (already verified) token still
 * exists. Signing out elsewhere deletes sessions at once, but the access token
 * stays a valid JWT until it expires (up to an hour); this closes that gap.
 * See supabase/migrations/20261224000100_session_check.sql.
 *
 * Only a definite "no" counts: if the database can't be asked (network, or
 * the migration isn't applied yet), the verified token is trusted as before,
 * so a hiccup never signs everyone out.
 */
export async function sessionStillActive(db: { rpc: (fn: string) => PromiseLike<{ data: unknown; error: unknown }> }): Promise<boolean> {
  try {
    const { data, error } = await db.rpc("session_is_active");
    if (error) return true;
    return data !== false;
  } catch {
    return true;
  }
}
