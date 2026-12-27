/**
 * Profile and library rules (Phase 4.2), shared by the Server Actions (the
 * authority) and the forms. The database checks the same limits again.
 */

export const USERNAME_MIN = 3;
export const USERNAME_MAX = 30;
export const PLAYLIST_NAME_MAX = 80;
/** Profile pictures are resized in the browser before upload; this is the ceiling for what arrives. */
export const AVATAR_MAX_BYTES = 1024 * 1024;
/** Side of the square picture the browser produces (px). */
export const AVATAR_SIZE = 512;
/** Most favourites of each kind one account keeps. */
export const FAVOURITES_MAX = 100;

/** Names that would read as the site speaking, or collide with its pages. */
const RESERVED = new Set([
  "aqsh", "admin", "administrator", "root", "system", "support", "help", "staff", "team", "official", "moderator", "mod",
  "account", "accounts", "login", "logout", "signin", "signup", "register", "settings", "profile", "library",
  "playlist", "playlists", "music", "song", "songs", "artist", "artists", "about", "work", "api", "auth", "null", "undefined",
  "me", "you", "user", "users", "anonymous", "everyone",
]);

/** Lowercase letters, digits and underscores; an "@" in front is ignored. Blank → null (no username). */
export function checkUsername(raw: unknown): { username: string | null } | { error: string } {
  const username = String(raw ?? "").trim().replace(/^@/, "").toLowerCase();
  if (!username) return { username: null };
  if (username.length < USERNAME_MIN) return { error: `Use at least ${USERNAME_MIN} characters.` };
  if (username.length > USERNAME_MAX) return { error: `Use at most ${USERNAME_MAX} characters.` };
  if (!/^[a-z0-9_]+$/.test(username)) return { error: "Use only letters, numbers and underscores." };
  if (RESERVED.has(username)) return { error: "That username isn't available." };
  return { username };
}

export function checkPlaylistName(raw: unknown): { name: string } | { error: string } {
  const name = String(raw ?? "").replace(/\s+/g, " ").trim();
  if (!name) return { error: "Give the playlist a name." };
  if (/[\u0000-\u001f\u007f]/.test(name)) return { error: "Use letters, numbers and ordinary punctuation." };
  if (name.length > PLAYLIST_NAME_MAX) return { error: `Keep it under ${PLAYLIST_NAME_MAX} characters.` };
  return { name };
}

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID.test(v);
