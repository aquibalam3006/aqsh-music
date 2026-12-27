import "server-only";
import type { SupabaseClient, User } from "@supabase/supabase-js";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { cache } from "react";
import { sessionClient } from "./auth";
import { checkDisplayName } from "@/lib/account-validation";
import { checkUsername } from "@/lib/profile-validation";
import { adminClient, catalogueClient } from "./supabase";
import { isTemporaryAuthError, sessionStillActive } from "./session-cookies";

/**
 * Listener accounts (Phase 4.1). Identity and sessions are Supabase Auth's;
 * public.profiles holds the display name, username, picture and playback
 * preferences (see the profiles and profile_library migrations). All
 * reads and writes run *as the signed-in user*, so Row Level Security limits
 * them to that user's own row.
 */

export type Account = {
  id: string;
  email: string;
  displayName: string | null;
  /** Lowercase, unique; null until the listener chooses one. */
  username: string | null;
  /** Public URL of the profile picture, or null. */
  avatarUrl: string | null;
  avatarPath: string | null;
  prefs: MusicPrefs;
  /** Other listeners can see and follow this profile. */
  isPublic: boolean;
  createdAt: string;
  lastSignInAt: string | null;
  emailConfirmedAt: string | null;
};

/** Playback preferences (profiles.pref_*). */
export type MusicPrefs = { explicit: boolean; autoplay: boolean };
export const DEFAULT_PREFS: MusicPrefs = { explicit: true, autoplay: true };

export const AVATAR_BUCKET = "avatars";
export const avatarUrl = (path: string | null) =>
  path ? catalogueClient().storage.from(AVATAR_BUCKET).getPublicUrl(path).data.publicUrl : null;

export type AccountSession = { account: Account; db: SupabaseClient };

/**
 * The signed-in user, verified with the Auth server (not just the token's
 * signature), so a session ended elsewhere ("sign out everywhere") or a
 * deleted account is refused at once. Null when signed out.
 */
export const getAccount = cache(async (): Promise<AccountSession | null> => {
  await connection();
  const db = await sessionClient();
  // First: is the session still active? (getUser() still accepts a token whose session was ended
  // elsewhere.) Asked before getUser(), because for an ended session getUser() makes the client
  // clear the cookies, and a cookie change during a Server Action makes Next reload the page,
  // throwing away what's on it. The proxy clears them on the next page load instead.
  if (!(await sessionStillActive(db))) return null;
  let { data, error } = await db.auth.getUser();
  // A dropped connection usually recovers at once: ask twice more, a moment apart.
  for (const wait of [150, 500]) {
    if (!isTemporaryAuthError(error)) break;
    await new Promise((resolve) => setTimeout(resolve, wait));
    ({ data, error } = await (await sessionClient({ fresh: true })).auth.getUser());
  }
  // Still can't ask: show "Something went wrong, try again", not the sign-in page.
  if (isTemporaryAuthError(error)) throw new Error("The account service can't be reached right now.", { cause: error });
  if (error || !data.user) return null;
  const user = data.user;
  const { data: profile } = await db
    .from("profiles")
    .select("display_name, username, avatar_path, pref_explicit, pref_autoplay, is_public")
    .eq("id", user.id)
    .maybeSingle();
  const avatarPath = (profile?.avatar_path as string | null | undefined) ?? null;
  return {
    db,
    account: {
      id: user.id,
      email: user.email ?? "",
      displayName: (profile?.display_name as string | null | undefined) ?? null,
      username: (profile?.username as string | null | undefined) ?? null,
      avatarPath,
      avatarUrl: avatarUrl(avatarPath),
      prefs: {
        explicit: (profile?.pref_explicit as boolean | undefined) ?? DEFAULT_PREFS.explicit,
        autoplay: (profile?.pref_autoplay as boolean | undefined) ?? DEFAULT_PREFS.autoplay,
      },
      isPublic: (profile?.is_public as boolean | undefined) ?? false,
      createdAt: user.created_at,
      lastSignInAt: user.last_sign_in_at ?? null,
      emailConfirmedAt: user.email_confirmed_at ?? null,
    },
  };
});

/**
 * A lighter check for the per-visitor APIs the browser calls on every navigation (Phase 5.4): the
 * verified token's user id and "is this session still active?" (which also refuses sessions ended
 * elsewhere and deleted accounts), asked at the same time. No profile, no Auth-server user lookup:
 * callers fetch only what they need, in parallel. Null when signed out.
 */
export const getListener = cache(async (): Promise<{ db: SupabaseClient; id: string } | null> => {
  await connection();
  const db = await sessionClient();
  const [claims, active] = await Promise.all([db.auth.getClaims(), sessionStillActive(db)]);
  const id = claims.data?.claims?.sub;
  if (isTemporaryAuthError(claims.error)) throw new Error("The account service can't be reached right now.", { cause: claims.error });
  if (claims.error || !id || !active) return null;
  return { db, id };
});

/** The listener's playback preferences (defaults when the profile can't be read), and what the header shows of them. */
export async function getPrefs(db: SupabaseClient, id: string): Promise<{ prefs: MusicPrefs; me: { name: string | null; username: string | null; avatarUrl: string | null } }> {
  const { data } = await db.from("profiles").select("pref_explicit, pref_autoplay, display_name, username, avatar_path").eq("id", id).maybeSingle();
  return {
    prefs: {
      explicit: (data?.pref_explicit as boolean | undefined) ?? DEFAULT_PREFS.explicit,
      autoplay: (data?.pref_autoplay as boolean | undefined) ?? DEFAULT_PREFS.autoplay,
    },
    me: { name: (data?.display_name as string | null) ?? null, username: (data?.username as string | null) ?? null, avatarUrl: avatarUrl((data?.avatar_path as string | null) ?? null) },
  };
}

/** Whether nobody has this username yet (checked with the secret key: listeners can't read each other's profiles). */
export async function usernameFree(username: string): Promise<boolean> {
  const { data, error } = await adminClient().from("profiles").select("id").eq("username", username).maybeSingle();
  if (error) throw new Error(`Couldn't check the username: ${error.message}`);
  return !data;
}

/**
 * Give a newly confirmed account the username and name chosen when signing up. Never replaces a
 * username the account already has. False when somebody else took it in the meantime.
 */
export async function claimUsername(db: SupabaseClient, user: User, chosen: { username?: unknown; displayName?: unknown } = {}): Promise<boolean> {
  const username = checkUsername(chosen.username || user.user_metadata?.username);
  const name = checkDisplayName(chosen.displayName || user.user_metadata?.display_name);
  if ("error" in username || !username.username) return true;
  const { error } = await db
    .from("profiles")
    .update({ username: username.username, ...("name" in name && name.name ? { display_name: name.name } : {}) })
    .eq("id", user.id)
    .is("username", null);
  if (error && error.code !== "23505") console.error("[account] claim username:", error.code, error.message);
  return !error;
}

/** For protected pages: the account, or a redirect to sign in (coming back here afterwards). */
export async function requireAccount(returnTo: string): Promise<AccountSession> {
  const session = await getAccount();
  if (!session) redirect(`/login?next=${encodeURIComponent(returnTo)}`);
  return session;
}

/**
 * The site's own origin, for links in auth emails. SITE_URL when set (use it
 * in production); otherwise the request's host. Supabase only sends links to
 * URLs on its allow-list (Auth → URL Configuration), so a forged Host header
 * can't redirect anyone elsewhere.
 */
export async function siteOrigin(): Promise<string> {
  const configured = process.env.SITE_URL?.trim().replace(/\/+$/, "");
  if (configured) return configured;
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https");
  return `${proto}://${host}`;
}

/** How long after following a reset email the new password can be set without the old one (s). */
const RECOVERY_WINDOW = 30 * 60;

/**
 * True when this session was started by an email link (password reset) in
 * the last half hour: the token's `amr` (authentication methods) claim says
 * how and when the user signed in. Such a session may set a new password
 * without knowing the old one; any other session must confirm it.
 */
export async function hasRecoverySession(db: SupabaseClient): Promise<boolean> {
  const { data } = await db.auth.getClaims();
  const amr = (data?.claims?.amr ?? []) as { method?: string; timestamp?: number }[];
  const now = Math.floor(Date.now() / 1000);
  return amr.some((m) => (m.method === "recovery" || m.method === "otp") && typeof m.timestamp === "number" && now - m.timestamp < RECOVERY_WINDOW);
}
