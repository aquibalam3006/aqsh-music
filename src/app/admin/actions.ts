"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { NotAuthorizedError, assertAdmin, sessionClient } from "@/server/auth";
import { SupabaseConfigError } from "@/server/env";
import * as catalogue from "@/server/music/admin";
import { CatalogueError } from "@/server/music/admin";
import * as auto from "@/server/music/auto";
import {
  isUuid,
  parseAlbumForm,
  parseArtistForm,
  parseArtworkUpload,
  parseFeatured,
  parsePublish,
  parseSongForm,
  type FieldErrors,
} from "@/server/music/forms";
import type { ReleaseStatus } from "@/server/music/types";
import type { ActionState } from "./_lib/action-state";

/*
 * Admin Server Actions. Every action authorizes itself (assertAdmin) before
 * touching data, whatever page rendered the form, and then acts through the
 * admin's own session, so the database checks the admin role again.
 */

const ok = (message: string): ActionState => ({ status: "ok", message, at: Date.now() });
const bad = (message: string, fieldErrors?: FieldErrors): ActionState => ({ status: "error", message, fieldErrors, at: Date.now() });
const invalid = (fieldErrors: FieldErrors) => bad("Check the highlighted fields.", fieldErrors);

/** Turns expected failures into form messages; anything else is logged and reported generically. */
function report(error: unknown): ActionState {
  if (error instanceof NotAuthorizedError || error instanceof SupabaseConfigError) return bad(error.message);
  if (error instanceof CatalogueError) return bad(error.message, error.field ? { [error.field]: error.message } : undefined);
  console.error("[admin action]", error);
  return bad("Something went wrong on the server. Nothing was changed if this message appears; try again.");
}

const refreshAdmin = () => revalidatePath("/admin", "layout");

// ---------------------------------------------------------------------------
// Session
// ---------------------------------------------------------------------------

export async function signIn(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const email = String(fd.get("email") ?? "").trim();
  const password = String(fd.get("password") ?? "");
  if (!email || !password) return bad("Enter your email and password.");
  try {
    const db = await sessionClient();
    const { data, error } = await db.auth.signInWithPassword({ email, password });
    if (error || !data.user) {
      // Same message for unknown email and wrong password.
      return bad(error?.status === 429 ? "Too many attempts. Wait a minute and try again." : "Email or password is incorrect.");
    }
    if (data.user.app_metadata?.role !== "admin") {
      await db.auth.signOut();
      return bad("This account isn't an admin. Ask the site owner for access.");
    }
  } catch (error) {
    return report(error);
  }
  redirect("/admin");
}

export async function signOut(): Promise<void> {
  try {
    const db = await sessionClient();
    await db.auth.signOut();
  } catch {}
  redirect("/admin/login");
}

// ---------------------------------------------------------------------------
// Songs
// ---------------------------------------------------------------------------

export async function createSong(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const parsed = parseSongForm(fd);
  if (!parsed.ok) return invalid(parsed.errors);
  let id: string;
  try {
    const { db } = await assertAdmin();
    const { genres, moods, credits, ...input } = parsed.value;
    const song = await catalogue.createSong(db, input);
    id = song.id;
    await catalogue.setSongTags(db, id, { genres, moods });
    await catalogue.setSongCredits(db, id, credits);
  } catch (error) {
    return report(error);
  }
  refreshAdmin();
  redirect(`/admin/songs/${id}?created=1`);
}

/** Automatic upload: a draft made from the file's own tags, completed by lookups. The browser then uploads the audio. */
export async function createSongFromFile(facts: unknown): Promise<{ ok: true; song: auto.AutoSong } | { ok: false; message: string }> {
  try {
    const { db } = await assertAdmin();
    const song = await auto.createSongFromFile(db, auto.checkFacts(facts));
    refreshAdmin();
    return { ok: true, song };
  } catch (error) {
    return { ok: false, message: report(error).message ?? "Couldn't create the song." };
  }
}

/** Fill a saved song's empty fields the same way. */
export async function fillSongFromFile(songId: string, facts: unknown): Promise<{ ok: true; filled: string[] } | { ok: false; message: string }> {
  if (!isUuid(songId)) return { ok: false, message: "Unknown song." };
  try {
    const { db } = await assertAdmin();
    const filled = await auto.fillSongFromFile(db, songId, auto.checkFacts(facts));
    refreshAdmin();
    return { ok: true, filled };
  } catch (error) {
    return { ok: false, message: report(error).message ?? "Couldn't fill in the song." };
  }
}

export async function updateSong(songId: string, _prev: ActionState, fd: FormData): Promise<ActionState> {
  if (!isUuid(songId)) return bad("Unknown song.");
  const parsed = parseSongForm(fd);
  if (!parsed.ok) return invalid(parsed.errors);
  try {
    const { db } = await assertAdmin();
    const { genres, moods, credits, ...input } = parsed.value;
    await catalogue.updateSong(db, songId, input);
    await catalogue.setSongTags(db, songId, { genres, moods });
    await catalogue.setSongCredits(db, songId, credits);
  } catch (error) {
    return report(error);
  }
  refreshAdmin();
  return ok("Song saved.");
}

export async function publishSong(songId: string, _prev: ActionState, fd: FormData): Promise<ActionState> {
  if (!isUuid(songId)) return bad("Unknown song.");
  const parsed = parsePublish(fd);
  if (!parsed.ok) return invalid(parsed.errors);
  try {
    const { db } = await assertAdmin();
    await catalogue.publishSong(db, songId, parsed.value.at);
  } catch (error) {
    return report(error);
  }
  refreshAdmin();
  return ok(parsed.value.at ? `Scheduled for ${parsed.value.at.toUTCString()}.` : "Published. The song is now public.");
}

export async function unpublishSong(songId: string): Promise<ActionState> {
  if (!isUuid(songId)) return bad("Unknown song.");
  try {
    const { db } = await assertAdmin();
    await catalogue.unpublishSong(db, songId);
  } catch (error) {
    return report(error);
  }
  refreshAdmin();
  return ok("Unpublished. The song is a draft again and hidden from the public.");
}

export async function archiveSong(songId: string): Promise<ActionState> {
  if (!isUuid(songId)) return bad("Unknown song.");
  try {
    const { db } = await assertAdmin();
    await catalogue.archiveSong(db, songId);
  } catch (error) {
    return report(error);
  }
  refreshAdmin();
  return ok("Archived. The song is hidden from the public.");
}

export async function setFeatured(songId: string, _prev: ActionState, fd: FormData): Promise<ActionState> {
  if (!isUuid(songId)) return bad("Unknown song.");
  const parsed = parseFeatured(fd);
  if (!parsed.ok) return invalid(parsed.errors);
  try {
    const { db } = await assertAdmin();
    await catalogue.setSongFeatured(db, songId, parsed.value.featured, parsed.value.order);
  } catch (error) {
    return report(error);
  }
  refreshAdmin();
  return ok(parsed.value.featured ? "Marked as featured." : "No longer featured.");
}

/** Library shortcut: toggle featured without opening the song. */
export async function toggleFeatured(songId: string, featured: boolean): Promise<ActionState> {
  if (!isUuid(songId)) return bad("Unknown song.");
  try {
    const { db } = await assertAdmin();
    await catalogue.setSongFeatured(db, songId, featured);
  } catch (error) {
    return report(error);
  }
  refreshAdmin();
  return ok(featured ? "Featured." : "Unfeatured.");
}

/** Requires the song's slug to be typed as confirmation. */
export async function deleteSong(songId: string, _prev: ActionState, fd: FormData): Promise<ActionState> {
  if (!isUuid(songId)) return bad("Unknown song.");
  let title = "";
  try {
    const { db } = await assertAdmin();
    const song = await catalogue.getSongForEditing(db, songId);
    if (!song) return bad("This song was already deleted.");
    if (String(fd.get("confirm") ?? "").trim() !== song.slug) {
      return bad(`Type the slug "${song.slug}" to confirm.`, { confirm: "Doesn't match the slug." });
    }
    title = song.title;
    await catalogue.deleteSong(db, songId);
  } catch (error) {
    return report(error);
  }
  refreshAdmin();
  redirect(`/admin?deleted=${encodeURIComponent(title)}`);
}

// ---------------------------------------------------------------------------
// Media
// ---------------------------------------------------------------------------

type Owner = "songs" | "albums" | "artists";

export async function uploadArtwork(owner: Owner, id: string, _prev: ActionState, fd: FormData): Promise<ActionState> {
  if (!["songs", "albums", "artists"].includes(owner) || !isUuid(id)) return bad("Unknown record.");
  const parsed = parseArtworkUpload(fd);
  if (!parsed.ok) return bad(parsed.errors.artwork ?? "Check the image.", parsed.errors);
  try {
    const { db } = await assertAdmin();
    const { file, width, height } = parsed.value;
    await catalogue.uploadArtwork(db, owner, id, file, file.type, width && height ? { width, height } : undefined);
  } catch (error) {
    return report(error);
  }
  refreshAdmin();
  return ok("Artwork uploaded.");
}

export async function removeArtwork(owner: Owner, id: string): Promise<ActionState> {
  if (!["songs", "albums", "artists"].includes(owner) || !isUuid(id)) return bad("Unknown record.");
  try {
    const { db } = await assertAdmin();
    await catalogue.removeArtwork(db, owner, id);
  } catch (error) {
    return report(error);
  }
  refreshAdmin();
  return ok("Artwork removed.");
}

export type AudioUploadTicket = { ok: true; path: string; signedUrl: string } | { ok: false; message: string };

/** Step 1 of an audio upload: a one-time signed URL the browser uploads the file to directly. */
export async function prepareAudioUpload(songId: string, type: string, size: number): Promise<AudioUploadTicket> {
  if (!isUuid(songId)) return { ok: false, message: "Unknown song." };
  if (!(size > 0)) return { ok: false, message: "The file is empty." };
  if (size > 100 * 1024 * 1024) return { ok: false, message: `The file is ${(size / 1048576).toFixed(0)} MB; the limit is 100 MB.` };
  try {
    const { db } = await assertAdmin();
    const t = await catalogue.createSongAudioUploadUrl(db, songId, type);
    return { ok: true, path: t.path, signedUrl: t.signedUrl };
  } catch (error) {
    return { ok: false, message: report(error).message ?? "Couldn't prepare the upload." };
  }
}

/** Step 2: record the uploaded file on the song (size and type are read back from Storage). */
/** The browser uploaded a file but couldn't attach it: remove it so it doesn't linger unreferenced. */
export async function discardAudioUpload(songId: string, path: string): Promise<void> {
  if (!isUuid(songId) || typeof path !== "string") return;
  try {
    const { db } = await assertAdmin();
    await catalogue.discardSongAudio(db, songId, path);
  } catch (error) {
    console.error("[admin action] discard audio", error);
  }
}

export async function confirmAudioUpload(songId: string, path: string, durationMs: number | null): Promise<ActionState> {
  if (!isUuid(songId)) return bad("Unknown song.");
  try {
    const { db } = await assertAdmin();
    const facts = durationMs && durationMs > 0 && durationMs < 864e5 ? { durationMs: Math.round(durationMs) } : {};
    await catalogue.attachSongAudio(db, songId, path, facts);
  } catch (error) {
    return report(error);
  }
  refreshAdmin();
  return ok("Audio uploaded.");
}

// ---------------------------------------------------------------------------
// Artists
// ---------------------------------------------------------------------------

export async function createArtist(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const parsed = parseArtistForm(fd);
  if (!parsed.ok) return invalid(parsed.errors);
  let id: string;
  try {
    const { db } = await assertAdmin();
    id = (await catalogue.createArtist(db, parsed.value)).id;
  } catch (error) {
    return report(error);
  }
  refreshAdmin();
  redirect(`/admin/artists/${id}?created=1`);
}

export async function updateArtist(id: string, _prev: ActionState, fd: FormData): Promise<ActionState> {
  if (!isUuid(id)) return bad("Unknown artist.");
  const parsed = parseArtistForm(fd);
  if (!parsed.ok) return invalid(parsed.errors);
  try {
    const { db } = await assertAdmin();
    await catalogue.updateArtist(db, id, parsed.value);
  } catch (error) {
    return report(error);
  }
  refreshAdmin();
  return ok("Artist saved.");
}

export async function deleteArtist(id: string, _prev: ActionState, fd: FormData): Promise<ActionState> {
  if (!isUuid(id)) return bad("Unknown artist.");
  try {
    const { db } = await assertAdmin();
    const artist = await catalogue.getArtist(db, id);
    if (!artist) return bad("This artist was already deleted.");
    if (String(fd.get("confirm") ?? "").trim() !== artist.slug) return bad(`Type the slug "${artist.slug}" to confirm.`, { confirm: "Doesn't match the slug." });
    await catalogue.deleteArtist(db, id);
  } catch (error) {
    return report(error);
  }
  refreshAdmin();
  redirect("/admin/artists?deleted=1");
}

// ---------------------------------------------------------------------------
// Albums
// ---------------------------------------------------------------------------

export async function createAlbum(_prev: ActionState, fd: FormData): Promise<ActionState> {
  const parsed = parseAlbumForm(fd);
  if (!parsed.ok) return invalid(parsed.errors);
  let id: string;
  try {
    const { db } = await assertAdmin();
    id = (await catalogue.createAlbum(db, parsed.value)).id;
  } catch (error) {
    return report(error);
  }
  refreshAdmin();
  redirect(`/admin/albums/${id}?created=1`);
}

export async function updateAlbum(id: string, _prev: ActionState, fd: FormData): Promise<ActionState> {
  if (!isUuid(id)) return bad("Unknown album.");
  const parsed = parseAlbumForm(fd);
  if (!parsed.ok) return invalid(parsed.errors);
  try {
    const { db } = await assertAdmin();
    await catalogue.updateAlbum(db, id, parsed.value);
  } catch (error) {
    return report(error);
  }
  refreshAdmin();
  return ok("Album saved.");
}

export async function setAlbumStatus(id: string, status: ReleaseStatus): Promise<ActionState> {
  if (!isUuid(id) || !["draft", "published", "archived"].includes(status)) return bad("Unknown album.");
  try {
    const { db } = await assertAdmin();
    await catalogue.setAlbumStatus(db, id, status);
  } catch (error) {
    return report(error);
  }
  refreshAdmin();
  return ok(status === "published" ? "Album published." : status === "draft" ? "Album unpublished." : "Album archived.");
}

export async function deleteAlbum(id: string, _prev: ActionState, fd: FormData): Promise<ActionState> {
  if (!isUuid(id)) return bad("Unknown album.");
  try {
    const { db } = await assertAdmin();
    const album = await catalogue.getAlbum(db, id);
    if (!album) return bad("This album was already deleted.");
    if (String(fd.get("confirm") ?? "").trim() !== album.slug) return bad(`Type the slug "${album.slug}" to confirm.`, { confirm: "Doesn't match the slug." });
    await catalogue.deleteAlbum(db, id);
  } catch (error) {
    return report(error);
  }
  refreshAdmin();
  redirect("/admin/albums?deleted=1");
}
