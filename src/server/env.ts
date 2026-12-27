import "server-only";

/**
 * Supabase settings, read only here (the Data Access Layer is the only code
 * that touches process.env). None of these are NEXT_PUBLIC_: nothing about
 * the database is bundled into browser code.
 *
 *   SUPABASE_URL              https://<project>.supabase.co
 *   SUPABASE_PUBLISHABLE_KEY  public key: every query runs under RLS as a visitor
 *                             (legacy name: SUPABASE_ANON_KEY)
 *   SUPABASE_SECRET_KEY       secret key: bypasses RLS. Catalogue writes and
 *                             uploads only (legacy: SUPABASE_SERVICE_ROLE_KEY)
 */

export class SupabaseConfigError extends Error {
  constructor(missing: string[]) {
    super(`Supabase is not configured: set ${missing.join(", ")} in .env.local (see .env.example).`);
    this.name = "SupabaseConfigError";
  }
}

const read = (...names: string[]) => {
  for (const name of names) {
    const value = process.env[name]?.trim();
    if (value) return value;
  }
  return undefined;
};

export function supabaseUrl(): string {
  const url = read("SUPABASE_URL");
  if (!url) throw new SupabaseConfigError(["SUPABASE_URL"]);
  return url.replace(/\/+$/, "");
}

export function publishableKey(): string {
  const key = read("SUPABASE_PUBLISHABLE_KEY", "SUPABASE_ANON_KEY");
  if (!key) throw new SupabaseConfigError(["SUPABASE_PUBLISHABLE_KEY"]);
  return key;
}

export function secretKey(): string {
  const key = read("SUPABASE_SECRET_KEY", "SUPABASE_SERVICE_ROLE_KEY");
  if (!key) throw new SupabaseConfigError(["SUPABASE_SECRET_KEY"]);
  return key;
}

/** True when the public catalogue can be read (URL + publishable key present). */
export function isSupabaseConfigured(): boolean {
  return Boolean(read("SUPABASE_URL") && read("SUPABASE_PUBLISHABLE_KEY", "SUPABASE_ANON_KEY"));
}
