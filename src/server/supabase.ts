import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { publishableKey, secretKey, supabaseUrl } from "./env";

/**
 * Two server-side clients, never sent to the browser:
 *
 * - catalogueClient: publishable key, so Row Level Security applies as for an
 *   anonymous visitor. Only published songs are visible, and audio can only
 *   be signed for them. Use it for everything public.
 * - adminClient: secret key, which bypasses RLS and storage policies. Only
 *   for catalogue management (src/server/music/admin.ts), and only from code
 *   that has already checked the caller is an admin. One exception: asking
 *   whether a username is taken (usernameFree in accounts.ts), a yes or no.
 *
 * Neither keeps a session: these are stateless server clients.
 */

const options = {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
} as const;

let catalogue: SupabaseClient | undefined;
let admin: SupabaseClient | undefined;

export function catalogueClient(): SupabaseClient {
  catalogue ??= createClient(supabaseUrl(), publishableKey(), options);
  return catalogue;
}

export function adminClient(): SupabaseClient {
  admin ??= createClient(supabaseUrl(), secretKey(), options);
  return admin;
}
