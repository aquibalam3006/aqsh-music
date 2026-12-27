import "server-only";
import { createServerClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { cache } from "react";
import { publishableKey, supabaseUrl } from "./env";
import { hardenCookie, isTemporaryAuthError, sessionStillActive } from "./session-cookies";

/**
 * Sessions (Supabase Auth, email + password, in HTTP-only cookies: see
 * session-cookies.ts). Listener accounts (Phase 4.1) use the same sessions;
 * see src/server/accounts.ts. Below: the viewer, and admin authorization.
 *
 * Authorization is `app_metadata.role === "admin"` on the signed-in user.
 * Only the secret key can set app_metadata (scripts/create-admin.mjs), so a
 * user can't grant it to themselves. The same claim is what the database's
 * RLS and storage policies check: the CMS talks to Supabase *as the signed-in
 * admin* (publishable key + their session), never with the secret key, so the
 * database enforces the rule even if an app check were missed.
 *
 * Every admin page and every Server Action calls requireAdmin() itself; the
 * proxy (src/proxy.ts) only refreshes sessions and redirects early.
 */

export type AdminUser = { id: string; email: string };
export type AdminSession = { user: AdminUser; db: SupabaseClient };

/** React answers an identical GET in one render from memory, failures included; a signal opts out. */
const freshFetch: typeof fetch = (input, init) => fetch(input, { ...init, signal: init?.signal ?? new AbortController().signal });

/**
 * A Supabase client acting as the current visitor (their session cookie, if any). New per request.
 * `fresh`: for asking again after a failure (see freshFetch).
 */
export async function sessionClient({ fresh = false } = {}): Promise<SupabaseClient> {
  const store = await cookies();
  return createServerClient(supabaseUrl(), publishableKey(), {
    ...(fresh ? { global: { fetch: freshFetch } } : {}),
    cookies: {
      getAll: () => store.getAll(),
      setAll: (list) => {
        // Server Components can't write cookies (Server Actions and the proxy can).
        // The proxy refreshes tokens on every admin and account request, so skipping here is safe.
        try {
          for (const { name, value, options } of list) store.set(name, value, hardenCookie(options));
        } catch {}
      },
    },
  });
}

type Viewer = { kind: "anonymous" } | { kind: "user"; user: AdminUser; admin: boolean; db: SupabaseClient };

/** The verified viewer for this request (JWT checked against the project's keys). Deduplicated per request. */
export const getViewer = cache(async (): Promise<Viewer> => {
  // Per-request only: the auth client reads the clock (token expiry), which must not run
  // while Next prerenders a page shell or a runtime prefetch.
  await connection();
  const db = await sessionClient();
  const { data, error } = await db.auth.getClaims();
  const claims = data?.claims;
  if (isTemporaryAuthError(error)) throw new Error("The account service can't be reached right now.", { cause: error });
  if (error || !claims?.sub) return { kind: "anonymous" };
  // Signed out elsewhere (another device, a password change): refuse at once, not when the token expires.
  if (!(await sessionStillActive(db))) return { kind: "anonymous" };
  const appMeta = (claims.app_metadata ?? {}) as { role?: unknown };
  return {
    kind: "user",
    user: { id: claims.sub, email: typeof claims.email === "string" ? claims.email : "" },
    admin: appMeta.role === "admin",
    db,
  };
});

/** For pages: the admin session, or a redirect to the login page. */
export async function requireAdmin(): Promise<AdminSession> {
  const viewer = await getViewer();
  if (viewer.kind === "anonymous") redirect("/admin/login");
  if (!viewer.admin) redirect("/admin/login?error=not-admin");
  return { user: viewer.user, db: viewer.db };
}

export class NotAuthorizedError extends Error {
  constructor() {
    super("You need to be signed in as an admin to do that.");
    this.name = "NotAuthorizedError";
  }
}

/** For Server Actions: the admin session, or an error the action reports to the form. */
export async function assertAdmin(): Promise<AdminSession> {
  const viewer = await getViewer();
  if (viewer.kind === "anonymous" || !viewer.admin) throw new NotAuthorizedError();
  return { user: viewer.user, db: viewer.db };
}
