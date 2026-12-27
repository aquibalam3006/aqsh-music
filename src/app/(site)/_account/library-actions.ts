"use server";

import { createClient, type PostgrestError } from "@supabase/supabase-js";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { FieldErrors } from "@/lib/account-validation";
import { LIKED_PLAYLIST, checkExternalRef, isExternalId, isExternalSource } from "@/lib/external-ref";
import { AVATAR_MAX_BYTES, checkPlaylistName, FAVOURITES_MAX, isUuid } from "@/lib/profile-validation";
import { AVATAR_BUCKET, getAccount, type AccountSession } from "@/server/accounts";
import { publishableKey, SupabaseConfigError, supabaseUrl } from "@/server/env";
import { detectImage } from "@/server/music/media-check";
import { adminClient } from "@/server/supabase";
import type { AuthFormState } from "./form-state";

/*
 * Profile picture, preferences, saved songs, playlists and account deletion
 * (Phase 4.2). Every action checks the session itself and then works *as the
 * listener* through their session client, so Row Level Security (and the
 * storage policies) limit it to their own rows and files, whatever is posted.
 * The one exception is deleting the account, which needs the secret key.
 */

const bad = (message: string, extra: Partial<AuthFormState> = {}): AuthFormState => ({ status: "error", message, at: Date.now(), ...extra });
const ok = (message: string, extra: Partial<AuthFormState> = {}): AuthFormState => ({ status: "ok", message, at: Date.now(), ...extra });
const SIGNED_OUT = "Your session has ended. Sign in again.";
const TRY_AGAIN = "Something went wrong on our side. Try again in a moment.";

function failed(error: unknown, context: string): AuthFormState {
  if (error instanceof SupabaseConfigError) return bad("Accounts aren't available: the site isn't connected to its database.");
  console.error(`[library] ${context}:`, error);
  return bad(TRY_AGAIN);
}

/** Database errors → messages. The size-limit triggers say which limit in their hint. */
function dbMessage(error: PostgrestError, context: string): string {
  if (error.hint === "limit:playlists") return "You have the most playlists an account can keep (200). Delete one first.";
  if (error.hint === "limit:playlist_songs") return "This playlist is full (1,000 songs).";
  if (error.hint === "limit:saved_songs") return "You've saved the most songs an account can keep (5,000).";
  // 42501: a row-level policy refused it. For songs that means the song isn't published (any more).
  if (error.code === "42501") return "That song isn't available any more.";
  console.error(`[library] ${context}:`, error.code, error.message);
  return TRY_AGAIN;
}

async function session(): Promise<AccountSession | null> {
  return getAccount();
}

const refreshAccount = () => revalidatePath("/account", "layout");

// ---------------------------------------------------------------------------
// Profile picture
// ---------------------------------------------------------------------------

const AVATAR_EXT = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" } as const;

/** Files in the listener's avatar folder other than `keep` are leftovers: remove them. */
async function sweepAvatars({ db, account }: AccountSession, keep: string | null) {
  const { data, error } = await db.storage.from(AVATAR_BUCKET).list(account.id, { limit: 100 });
  if (error) return console.error("[library] list avatars:", error.message);
  const stale = data.map((f) => `${account.id}/${f.name}`).filter((p) => p !== keep);
  if (stale.length) {
    const { error: removeError } = await db.storage.from(AVATAR_BUCKET).remove(stale);
    if (removeError) console.error("[library] remove old avatars:", removeError.message);
  }
}

/**
 * Upload a new profile picture. The browser has already cropped it square and
 * re-encoded it (which also drops camera metadata such as location); here the
 * bytes are checked again, since anything can be posted.
 */
export async function uploadAvatar(_prev: AuthFormState, fd: FormData): Promise<AuthFormState> {
  const file = fd.get("avatar");
  if (!(file instanceof File) || file.size === 0) return bad("Choose a picture first.", { fieldErrors: { avatar: "Choose a picture first." } });
  if (file.size > AVATAR_MAX_BYTES) return bad("That picture is too large.", { fieldErrors: { avatar: "Use a picture under 1 MB." } });
  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = detectImage(bytes);
  if (type !== "image/jpeg" && type !== "image/png" && type !== "image/webp") {
    const message = "That file isn't a JPEG, PNG or WebP picture.";
    return bad(message, { fieldErrors: { avatar: message } });
  }
  try {
    const s = await session();
    if (!s) return bad(SIGNED_OUT, { code: "signed-out" });
    const path = `${s.account.id}/avatar-${crypto.randomUUID().replaceAll("-", "")}.${AVATAR_EXT[type]}`;
    const upload = await s.db.storage.from(AVATAR_BUCKET).upload(path, bytes, { contentType: type, cacheControl: "31536000", upsert: false });
    if (upload.error) {
      console.error("[library] upload avatar:", upload.error.message);
      return bad("Your picture couldn't be uploaded. Try again in a moment.");
    }
    const { error } = await s.db.from("profiles").update({ avatar_path: path }).eq("id", s.account.id);
    if (error) {
      await s.db.storage.from(AVATAR_BUCKET).remove([path]);
      return bad(dbMessage(error, "save avatar"));
    }
    await sweepAvatars(s, path);
  } catch (error) {
    return failed(error, "upload avatar");
  }
  refreshAccount();
  return ok("Your picture is updated.");
}

export async function removeAvatar(): Promise<AuthFormState> {
  try {
    const s = await session();
    if (!s) return bad(SIGNED_OUT, { code: "signed-out" });
    const { error } = await s.db.from("profiles").update({ avatar_path: null }).eq("id", s.account.id);
    if (error) return bad(dbMessage(error, "remove avatar"));
    await sweepAvatars(s, null);
  } catch (error) {
    return failed(error, "remove avatar");
  }
  refreshAccount();
  return ok("Your picture is removed.");
}

// ---------------------------------------------------------------------------
// Favourites and playback preferences
// ---------------------------------------------------------------------------

type FavouriteKind = { table: "favourite_artists" | "favourite_genres" | "favourite_moods"; column: string; field: string; valid: (v: string) => boolean };
const KINDS: FavouriteKind[] = [
  { table: "favourite_artists", column: "artist_id", field: "artist", valid: isUuid },
  { table: "favourite_genres", column: "genre_id", field: "genre", valid: (v) => /^[1-9][0-9]{0,4}$/.test(v) },
  { table: "favourite_moods", column: "mood_id", field: "mood", valid: (v) => /^[1-9][0-9]{0,4}$/.test(v) },
];

/** Replace the listener's favourite artists, genres and moods with the ones ticked in the form. */
export async function saveFavourites(_prev: AuthFormState, fd: FormData): Promise<AuthFormState> {
  const wanted = KINDS.map((k) => [...new Set(fd.getAll(k.field).map(String))]);
  if (wanted.some((ids, i) => ids.some((id) => !KINDS[i].valid(id)))) return bad("Some of those choices aren't valid. Reload the page and try again.");
  if (wanted.some((ids) => ids.length > FAVOURITES_MAX)) return bad(`Choose at most ${FAVOURITES_MAX} of each.`);
  try {
    const s = await session();
    if (!s) return bad(SIGNED_OUT, { code: "signed-out" });
    for (const [i, kind] of KINDS.entries()) {
      const { data, error } = await s.db.from(kind.table).select(kind.column);
      if (error) return bad(dbMessage(error, `read ${kind.table}`));
      const have = new Set((data as unknown as Record<string, string | number>[]).map((r) => String(r[kind.column])));
      const want = new Set(wanted[i]);
      const drop = [...have].filter((id) => !want.has(id));
      const add = [...want].filter((id) => !have.has(id));
      if (drop.length) {
        const del = await s.db.from(kind.table).delete().eq("user_id", s.account.id).in(kind.column, drop);
        if (del.error) return bad(dbMessage(del.error, `remove ${kind.table}`));
      }
      if (add.length) {
        const ins = await s.db
          .from(kind.table)
          .upsert(add.map((id) => ({ user_id: s.account.id, [kind.column]: id })), { onConflict: `user_id,${kind.column}`, ignoreDuplicates: true });
        // 23503: foreign key. The artist, genre or mood was deleted since the page loaded.
        if (ins.error?.code === "23503") return bad("Some of those choices no longer exist. Reload the page and try again.");
        if (ins.error) return bad(dbMessage(ins.error, `add ${kind.table}`));
      }
    }
  } catch (error) {
    return failed(error, "save favourites");
  }
  refreshAccount();
  return ok("Your favourites are saved.");
}

export async function savePlaybackPrefs(_prev: AuthFormState, fd: FormData): Promise<AuthFormState> {
  const prefs = { pref_explicit: fd.get("explicit") === "on", pref_autoplay: fd.get("autoplay") === "on" };
  try {
    const s = await session();
    if (!s) return bad(SIGNED_OUT, { code: "signed-out" });
    const { error } = await s.db.from("profiles").update(prefs).eq("id", s.account.id);
    if (error) return bad(dbMessage(error, "save preferences"));
  } catch (error) {
    return failed(error, "save preferences");
  }
  refreshAccount();
  return ok("Your music preferences are saved.", { values: { explicit: String(prefs.pref_explicit), autoplay: String(prefs.pref_autoplay) } });
}

// ---------------------------------------------------------------------------
// Saved songs
// ---------------------------------------------------------------------------

export type SaveResult = { status: "ok"; saved: boolean } | { status: "signed-out" } | { status: "error"; message: string };

/** Save or unsave one song. Called from the player and the library (not a form). */
export async function setSongSaved(songId: string, saved: boolean): Promise<SaveResult> {
  if (!isUuid(songId) || typeof saved !== "boolean") return { status: "error", message: "That song can't be saved." };
  try {
    const s = await session();
    if (!s) return { status: "signed-out" };
    const { error } = saved
      ? await s.db.from("saved_songs").upsert({ user_id: s.account.id, song_id: songId }, { onConflict: "user_id,song_id", ignoreDuplicates: true })
      : await s.db.from("saved_songs").delete().eq("user_id", s.account.id).eq("song_id", songId);
    if (error) return { status: "error", message: dbMessage(error, "save song") };
  } catch (error) {
    const state = failed(error, "save song");
    return { status: "error", message: state.message ?? TRY_AGAIN };
  }
  return { status: "ok", saved };
}

// ---------------------------------------------------------------------------
// Playlists
// ---------------------------------------------------------------------------

/** The heart on a Spotify or YouTube song: into the listener's "Liked songs" playlist (made if needed), or out of it. */
export async function setExternalLiked(fields: Record<string, string>, liked: boolean): Promise<SaveResult> {
  const source = fields?.source;
  const externalId = fields?.externalId;
  if (typeof liked !== "boolean" || !isExternalSource(source) || !isExternalId(source, externalId)) return { status: "error", message: "That song can't be saved." };
  try {
    const s = await session();
    if (!s) return { status: "signed-out" };
    const { data, error } = await s.db.from("playlists").select("id").eq("name", LIKED_PLAYLIST).order("created_at", { ascending: true }).limit(1).maybeSingle();
    if (error) return { status: "error", message: dbMessage(error, "find liked songs") };
    let id = (data as { id: string } | null)?.id;
    if (!liked) {
      if (id) {
        const gone = await s.db.from("playlist_songs").delete().eq("playlist_id", id).eq("source", source).eq("external_id", externalId);
        if (gone.error) return { status: "error", message: dbMessage(gone.error, "unlike song") };
        refreshAccount();
      }
      return { status: "ok", saved: false };
    }
    const fd = new FormData();
    for (const [name, value] of Object.entries(fields).slice(0, 12)) fd.set(name, String(value));
    const entry = entryFromForm(fd);
    if ("error" in entry) return { status: "error", message: entry.error };
    if (!id) {
      const made = await s.db.from("playlists").insert({ name: LIKED_PLAYLIST }).select("id").single();
      if (made.error) return { status: "error", message: dbMessage(made.error, "create liked songs") };
      id = (made.data as { id: string }).id;
    }
    const added = await appendEntry(s, id, entry.row);
    if (added.status === "error") return { status: "error", message: added.message ?? TRY_AGAIN };
  } catch (error) {
    return { status: "error", message: failed(error, "like song").message ?? TRY_AGAIN };
  }
  return { status: "ok", saved: true };
}

export async function createPlaylist(_prev: AuthFormState, fd: FormData): Promise<AuthFormState> {
  const values = { name: String(fd.get("name") ?? "") };
  const name = checkPlaylistName(values.name);
  if ("error" in name) return bad("Check the highlighted field.", { fieldErrors: { name: name.error }, values });
  let id: string;
  try {
    const s = await session();
    if (!s) return bad(SIGNED_OUT, { code: "signed-out" });
    const { data, error } = await s.db.from("playlists").insert({ name: name.name }).select("id").single();
    if (error) return bad(dbMessage(error, "create playlist"), { values });
    id = (data as { id: string }).id;
    // Optionally start it with a song (from "Add to a new playlist").
    const songId = fd.get("songId");
    if (isUuid(songId)) {
      const add = await s.db.from("playlist_songs").insert({ playlist_id: id, song_id: songId, position: 0 });
      if (add.error) console.error("[library] first song:", add.error.code, add.error.message);
    }
  } catch (error) {
    return failed(error, "create playlist");
  }
  refreshAccount();
  if (fd.get("stay") === "1") return ok(`Created “${name.name}”.`, { id });
  redirect(`/account/playlists/${id}`);
}

export async function renamePlaylist(_prev: AuthFormState, fd: FormData): Promise<AuthFormState> {
  const id = fd.get("playlistId");
  const values = { name: String(fd.get("name") ?? "") };
  const name = checkPlaylistName(values.name);
  if (!isUuid(id)) return bad("That playlist doesn't exist.");
  if ("error" in name) return bad("Check the highlighted field.", { fieldErrors: { name: name.error }, values });
  try {
    const s = await session();
    if (!s) return bad(SIGNED_OUT, { code: "signed-out" });
    const { data, error } = await s.db.from("playlists").update({ name: name.name }).eq("id", id).select("id");
    if (error) return bad(dbMessage(error, "rename playlist"), { values });
    if (!data?.length) return bad("That playlist doesn't exist any more.");
  } catch (error) {
    return failed(error, "rename playlist");
  }
  refreshAccount();
  return ok("Renamed.", { values: { name: name.name } });
}

export async function deletePlaylist(_prev: AuthFormState, fd: FormData): Promise<AuthFormState> {
  const id = fd.get("playlistId");
  if (!isUuid(id)) return bad("That playlist doesn't exist.");
  try {
    const s = await session();
    if (!s) return bad(SIGNED_OUT, { code: "signed-out" });
    const { error } = await s.db.from("playlists").delete().eq("id", id);
    if (error) return bad(dbMessage(error, "delete playlist"));
  } catch (error) {
    return failed(error, "delete playlist");
  }
  refreshAccount();
  redirect("/account/playlists?notice=playlist-deleted");
}

/**
 * Append an entry to one of the listener's playlists. The playlist is looked
 * up through the listener's client first: someone else's playlist is
 * invisible (Row Level Security), so it reads as "doesn't exist", and the
 * insert itself is checked by the same policies.
 */
async function appendEntry(s: AccountSession, playlistId: string, entry: Record<string, unknown>): Promise<AuthFormState> {
  const { data: list, error: listError } = await s.db.from("playlists").select("name").eq("id", playlistId).maybeSingle();
  if (listError) return bad(dbMessage(listError, "find playlist"));
  if (!list) return bad("That playlist doesn't exist any more.");
  const { data: last } = await s.db
    .from("playlist_songs")
    .select("position")
    .eq("playlist_id", playlistId)
    .order("position", { ascending: false })
    .limit(1)
    .maybeSingle();
  const position = ((last?.position as number | undefined) ?? -1) + 1;
  const { error } = await s.db.from("playlist_songs").insert({ playlist_id: playlistId, position, ...entry });
  // 23505: unique index. Each song (or external track) is in a playlist at most once.
  if (error?.code === "23505") return ok(`Already in “${list.name}”.`);
  // 23514: a check constraint refused the reference.
  if (error?.code === "23514") return bad("That song can't be added.");
  if (error) return bad(dbMessage(error, "add to playlist"));
  refreshAccount();
  return ok(`Added to “${list.name}”.`);
}

/** Add an uploaded song to the end of a playlist. */
export async function addToPlaylist(_prev: AuthFormState, fd: FormData): Promise<AuthFormState> {
  const playlistId = fd.get("playlistId");
  const songId = fd.get("songId");
  if (!isUuid(playlistId)) return bad("Choose a playlist.");
  if (!isUuid(songId)) return bad("That song can't be added.");
  try {
    const s = await session();
    if (!s) return bad(SIGNED_OUT, { code: "signed-out" });
    return await appendEntry(s, playlistId, { song_id: songId });
  } catch (error) {
    return failed(error, "add to playlist");
  }
}

/**
 * Add a Spotify track or YouTube video (as found by Discover) to the end of a
 * playlist. Only the reference and a small display snapshot are stored; the
 * source's page link is always rebuilt from the id, and artwork is accepted
 * only from the source's own image servers.
 */
export async function addExternalToPlaylist(_prev: AuthFormState, fd: FormData): Promise<AuthFormState> {
  const playlistId = fd.get("playlistId");
  if (!isUuid(playlistId)) return bad("Choose a playlist.");
  const entry = entryFromForm(fd);
  if ("error" in entry) return bad(entry.error);
  try {
    const s = await session();
    if (!s) return bad(SIGNED_OUT, { code: "signed-out" });
    return await appendEntry(s, playlistId, entry.row);
  } catch (error) {
    return failed(error, "add external to playlist");
  }
}

/** What a posted "Add to…" form adds: an upload (`songId`) or a checked Spotify/YouTube reference. */
function entryFromForm(fd: FormData): { row: Record<string, unknown> } | { error: string } {
  const songId = fd.get("songId");
  if (songId !== null) return isUuid(songId) ? { row: { song_id: songId } } : { error: "That song can't be added." };
  const ref = checkExternalRef(Object.fromEntries(["source", "externalId", "title", "artist", "album", "artwork", "durationMs", "explicit"].map((k) => [k, fd.get(k)])));
  if ("error" in ref) return ref;
  return {
    row: {
      source: ref.source,
      external_id: ref.externalId,
      ext_title: ref.title,
      ext_artist: ref.artist,
      ext_album: ref.album,
      ext_artwork: ref.artwork,
      ext_duration_ms: ref.durationMs,
      ext_explicit: ref.explicit,
    },
  };
}

/**
 * "New playlist…" from a song's "Add to…" menu (Phase 4.5): create the
 * playlist and put the song in it, in one go. If the song can't be added,
 * the new (empty) playlist is removed again.
 */
export async function addToNewPlaylist(_prev: AuthFormState, fd: FormData): Promise<AuthFormState> {
  const values = { newName: String(fd.get("newName") ?? "") };
  const name = checkPlaylistName(values.newName);
  if ("error" in name) return bad(name.error, { values });
  const entry = entryFromForm(fd);
  if ("error" in entry) return bad(entry.error, { values });
  try {
    const s = await session();
    if (!s) return bad(SIGNED_OUT, { code: "signed-out", values });
    const { data, error } = await s.db.from("playlists").insert({ name: name.name }).select("id").single();
    if (error) return bad(dbMessage(error, "create playlist"), { values });
    const id = (data as { id: string }).id;
    const added = await appendEntry(s, id, entry.row);
    if (added.status === "error") {
      await s.db.from("playlists").delete().eq("id", id);
      return { ...added, values };
    }
    refreshAccount();
    return ok(`Created “${name.name}” with this song.`, { id });
  } catch (error) {
    return failed(error, "add to new playlist");
  }
}

export async function removeFromPlaylist(_prev: AuthFormState, fd: FormData): Promise<AuthFormState> {
  const playlistId = fd.get("playlistId");
  const entryId = fd.get("entryId");
  if (!isUuid(playlistId) || !isUuid(entryId)) return bad("That song isn't in this playlist.");
  try {
    const s = await session();
    if (!s) return bad(SIGNED_OUT, { code: "signed-out" });
    const { data, error } = await s.db.from("playlist_songs").delete().eq("playlist_id", playlistId).eq("id", entryId).select("id");
    if (error) return bad(dbMessage(error, "remove from playlist"));
    if (!data?.length) return bad("That song isn't in this playlist any more.");
  } catch (error) {
    return failed(error, "remove from playlist");
  }
  refreshAccount();
  return ok("Removed.");
}

export type OrderResult = { status: "ok" } | { status: "error"; message: string; stale?: boolean; signedOut?: boolean };

/**
 * Save a playlist's new order: `entryIds` must list exactly its current
 * entries. One database call (reorder_playlist), which runs as the listener,
 * so only their own playlists can be reordered.
 */
export async function savePlaylistOrder(playlistId: string, entryIds: string[]): Promise<OrderResult> {
  if (!isUuid(playlistId) || !Array.isArray(entryIds) || entryIds.length > 1000 || !entryIds.every((id) => isUuid(id))) {
    return { status: "error", message: "That order can't be saved." };
  }
  try {
    const s = await session();
    if (!s) return { status: "error", message: SIGNED_OUT, signedOut: true };
    const { error } = await s.db.rpc("reorder_playlist", { p_playlist: playlistId, p_items: entryIds });
    if (error?.hint === "playlist:missing") return { status: "error", message: "That playlist doesn't exist any more." };
    if (error?.hint === "playlist:changed") return { status: "error", message: "This playlist changed somewhere else. Reload it, then reorder again.", stale: true };
    if (error) return { status: "error", message: dbMessage(error, "reorder playlist") };
  } catch (error) {
    return { status: "error", message: failed(error, "reorder playlist").message ?? TRY_AGAIN };
  }
  refreshAccount();
  return { status: "ok" };
}

// ---------------------------------------------------------------------------
// Delete account
// ---------------------------------------------------------------------------

/**
 * Delete the account and everything in it: profile, picture, favourites,
 * saved songs and playlists (the foreign keys cascade from auth.users). The
 * password is asked for again, so an unattended signed-in browser can't do it.
 */
export async function deleteAccount(_prev: AuthFormState, fd: FormData): Promise<AuthFormState> {
  const password = String(fd.get("password") ?? "");
  const errors: FieldErrors = {};
  if (!password) errors.password = "Enter your password.";
  if (fd.get("understood") !== "on") errors.understood = "Tick this to confirm.";
  if (Object.keys(errors).length) return bad("Check the highlighted fields.", { fieldErrors: errors });
  try {
    const s = await session();
    if (!s) return bad(SIGNED_OUT, { code: "signed-out" });
    const { data: claims } = await s.db.auth.getClaims();
    if ((claims?.claims?.app_metadata as { role?: string } | undefined)?.role === "admin") {
      return bad("This is an admin account, so it can't be deleted here.");
    }
    // Check the password without touching this browser's session cookies.
    const probe = createClient(supabaseUrl(), publishableKey(), { auth: { persistSession: false, autoRefreshToken: false } });
    const check = await probe.auth.signInWithPassword({ email: s.account.email, password });
    if (check.error) {
      if (check.error.code === "invalid_credentials") return bad("Check the highlighted fields.", { fieldErrors: { password: "That isn't your password." } });
      if (check.error.status === 429) return bad("Too many attempts. Wait a few minutes, then try again.");
      console.error("[library] delete account, password check:", check.error.code, check.error.message);
      return bad(TRY_AGAIN);
    }
    await probe.auth.signOut({ scope: "local" }).catch(() => {});

    const admin = adminClient();
    // Storage files aren't removed by the cascade.
    const { data: files } = await admin.storage.from(AVATAR_BUCKET).list(s.account.id, { limit: 100 });
    if (files?.length) await admin.storage.from(AVATAR_BUCKET).remove(files.map((f) => `${s.account.id}/${f.name}`));
    const { error } = await admin.auth.admin.deleteUser(s.account.id);
    if (error) {
      console.error("[library] delete account:", error.code, error.message);
      return bad(TRY_AGAIN);
    }
    // The account is gone; clear this browser's (now useless) session cookies.
    await s.db.auth.signOut({ scope: "local" }).catch(() => {});
  } catch (error) {
    return failed(error, "delete account");
  }
  redirect("/login?notice=account-deleted");
}
