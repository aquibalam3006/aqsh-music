import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { site } from "@/config/site";
import { cleanText, mapGenres, normal, type FileFacts } from "@/lib/song-guess";
import { GENRE_ATMOSPHERE } from "@/lib/taste";
import * as catalogue from "./admin";
import { CatalogueError } from "./admin";
import { slugify } from "./forms";
import { fetchCover, identifySong } from "./identify";
import type { SongInput } from "./types";

/** Creating and completing songs from their audio file (the admin's automatic upload). */

type Db = SupabaseClient;

const shortId = () => crypto.randomUUID().slice(0, 6);
/** Titles without Latin letters have no slug of their own. */
const slugFor = (text: string, kind: string) => slugify(text) || `${kind}-${shortId()}`;
const clip = (s: unknown, max: number) => (typeof s === "string" ? s.replace(/\0/g, "").trim().slice(0, max) : "");
const whole = (n: unknown, max: number) => (typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= max ? n : null);

/** The facts come from the browser: keep only well-formed values. */
export function checkFacts(raw: unknown): FileFacts {
  const f = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const strings = (v: unknown) => (Array.isArray(v) ? v.slice(0, 12).map((x) => clip(x, 200)).filter(Boolean) : []);
  const isrc = clip(f.isrc, 20).toUpperCase().replace(/[-\s]/g, "");
  const date = clip(f.releaseDate, 10);
  const duration = typeof f.durationMs === "number" && f.durationMs > 0 && f.durationMs < 864e5 ? Math.round(f.durationMs) : null;
  return {
    fileName: clip(f.fileName, 300),
    title: clip(f.title, 300),
    artists: strings(f.artists),
    album: cleanText(clip(f.album, 300)),
    trackNumber: whole(f.trackNumber, 999),
    discNumber: whole(f.discNumber, 99),
    releaseDate: /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(Date.parse(date)) ? date : null,
    isrc: /^[A-Z]{2}[A-Z0-9]{3}[0-9]{7}$/.test(isrc) ? isrc : null,
    bpm: typeof f.bpm === "number" && f.bpm > 20 && f.bpm < 400 ? Math.round(f.bpm * 10) / 10 : null,
    musicalKey: clip(f.musicalKey, 12) || null,
    genres: strings(f.genres),
    lyrics: clip(f.lyrics, 20000) || null,
    durationMs: duration,
    hasCover: f.hasCover === true,
  };
}

/** Finds each artist by name, adding the ones the catalogue doesn't have yet. */
async function artistIds(db: Db, names: string[]): Promise<string[]> {
  const all = await catalogue.listArtists(db);
  const ids: string[] = [];
  for (const raw of names) {
    const name = raw.slice(0, 200);
    let hit: { id: string } | undefined = all.find((a) => normal(a.name) === normal(name));
    if (!hit) {
      const slug = slugFor(name, "artist");
      const made = await catalogue.createArtist(db, { name, slug: all.some((a) => a.slug === slug) ? `${slug}-${shortId()}` : slug });
      all.push({ ...made, imageUrl: null, songCount: 0, albumCount: 0 });
      hit = made;
    }
    if (!ids.includes(hit.id)) ids.push(hit.id);
  }
  return ids;
}

async function albumFor(db: Db, title: string, artistId: string): Promise<string> {
  const all = await catalogue.listAlbums(db);
  const hit = all.find((a) => a.artist_id === artistId && normal(a.title) === normal(title));
  if (hit) return hit.id;
  const slug = slugFor(title, "album");
  return (await catalogue.createAlbum(db, { title, artistId, slug: all.some((a) => a.slug === slug) ? `${slug}-${shortId()}` : slug })).id;
}

/** A mood that usually goes with the genre; a starting point for the editor. */
const moodsFor = (genres: string[]) => [...new Set(genres.map((g) => GENRE_ATMOSPHERE[g]).filter(Boolean))].slice(0, 1);

async function addCover(db: Db, songId: string, releaseIds: string[]): Promise<boolean> {
  let cover: Blob | null = null;
  for (const id of releaseIds) if ((cover = await fetchCover(id))) break;
  if (!cover) return false;
  try {
    await catalogue.uploadArtwork(db, "songs", songId, cover, cover.type);
    return true;
  } catch (error) {
    console.error("[auto] cover", error);
    return false;
  }
}

export type AutoSong = { songId: string; albumId: string | null; title: string; artist: string; sure: boolean; filled: string[] };

/** A draft song with everything its file and the lookups could tell. */
export async function createSongFromFile(db: Db, facts: FileFacts): Promise<AutoSong> {
  const found = await identifySong(facts);
  const title = (found.title || cleanText(facts.fileName.replace(/\.\w+$/, "")) || "Untitled").slice(0, 300);
  // No artist anywhere: most likely the site owner's own song. `sure` is false, so the editor is asked to look.
  const names = found.artists.length ? found.artists : [site.name];
  const [artistId, ...others] = await artistIds(db, names);

  const same = (await catalogue.listLibrary(db, { artistId })).find((s) => normal(s.title) === normal(title) && s.title.toLowerCase() === title.toLowerCase());
  if (same) throw new CatalogueError(`"${title}" by ${same.artist?.name ?? names[0]} is already in the library.`);

  const albumTitle = facts.album && normal(facts.album) !== normal(title) ? facts.album : found.album;
  const albumId = albumTitle ? await albumFor(db, albumTitle.slice(0, 300), artistId) : null;
  const genres = mapGenres(facts.genres.length ? facts.genres : found.genreTags);
  const moods = moodsFor(genres);
  const lyrics = facts.lyrics ?? found.lyrics;
  const base = slugFor(title, "song");
  const input: SongInput = {
    slug: base,
    title,
    artistId,
    albumId,
    trackNumber: albumId ? facts.trackNumber : null,
    discNumber: facts.discNumber ?? 1,
    durationMs: facts.durationMs,
    releaseDate: facts.releaseDate ?? found.releaseDate,
    isrc: facts.isrc ?? found.isrc,
    bpm: facts.bpm,
    musicalKey: facts.musicalKey,
    lyrics,
  };
  let song: { id: string } | null = null;
  // A slug, track number or ISRC another song already has must not stop the upload.
  for (let i = 0; !song; i++) {
    try {
      song = await catalogue.createSong(db, input);
    } catch (error) {
      if (!(error instanceof CatalogueError) || i >= 3) throw error;
      if (error.field === "slug") input.slug = i === 0 ? slugify(`${title} ${names[0]}`) || `${base}-${shortId()}` : `${base.slice(0, 110)}-${shortId()}`;
      else if (error.field === "trackNumber") input.trackNumber = null;
      else if (input.isrc) input.isrc = null;
      else throw error;
    }
  }
  await catalogue.setSongTags(db, song.id, { genres, moods });
  await catalogue.setSongCredits(db, song.id, others.map((id) => ({ artistId: id, role: "featured" as const })));
  const cover = facts.hasCover || (await addCover(db, song.id, found.releaseIds));
  const filled = [
    "title", "artist",
    albumId && "album", cover && "cover", lyrics && "lyrics", genres.length && "genre", moods.length && "mood",
    input.releaseDate && "release date", input.isrc && "ISRC", input.bpm && "BPM", input.musicalKey && "key",
  ].filter((x): x is string => Boolean(x));
  return { songId: song.id, albumId, title, artist: names.join(", "), sure: found.sure, filled };
}

/** Completes a song that is already in the library. Only empty fields change. */
export async function fillSongFromFile(db: Db, songId: string, facts: FileFacts): Promise<string[]> {
  const song = await catalogue.getSongForEditing(db, songId);
  if (!song) throw new CatalogueError("The song no longer exists.");
  const artist = await catalogue.getArtist(db, song.artist_id);
  // What the editor entered wins over the file.
  const found = await identifySong({ ...facts, title: song.title, artists: artist ? [artist.name] : [], durationMs: facts.durationMs ?? song.duration_ms });
  const filled: string[] = [];
  const patch: Partial<SongInput> = {};
  const fill = <K extends keyof SongInput>(key: K, now: unknown, value: SongInput[K] | null, label: string) => {
    if ((now === null || now === "") && value) {
      patch[key] = value as SongInput[K];
      filled.push(label);
    }
  };
  fill("lyrics", song.lyrics, facts.lyrics ?? found.lyrics, "lyrics");
  fill("releaseDate", song.release_date, facts.releaseDate ?? found.releaseDate, "release date");
  fill("bpm", song.bpm, facts.bpm, "BPM");
  fill("musicalKey", song.musical_key, facts.musicalKey, "key");
  fill("durationMs", song.duration_ms, facts.durationMs, "length");
  if (filled.length) await catalogue.updateSong(db, songId, patch);
  // On its own: an ISRC another song already has must not lose the rest.
  const isrc = facts.isrc ?? found.isrc;
  if (!song.isrc && isrc) {
    await catalogue.updateSong(db, songId, { isrc }).then(() => filled.push("ISRC"), () => {});
  }
  const albumTitle = facts.album && normal(facts.album) !== normal(song.title) ? facts.album : found.album;
  if (!song.album_id && albumTitle) {
    await catalogue.updateSong(db, songId, { albumId: await albumFor(db, albumTitle.slice(0, 300), song.artist_id) });
    filled.push("album");
  }
  const genres = song.genreSlugs.length ? song.genreSlugs : mapGenres(facts.genres.length ? facts.genres : found.genreTags);
  if (!song.genreSlugs.length && genres.length) {
    await catalogue.setSongTags(db, songId, { genres });
    filled.push("genre");
  }
  const moods = moodsFor(genres);
  if (!song.moodSlugs.length && moods.length) {
    await catalogue.setSongTags(db, songId, { moods });
    filled.push("mood");
  }
  const others = found.artists.filter((n) => normal(n) !== normal(artist?.name ?? ""));
  if (!song.credits.length && others.length) {
    const ids = (await artistIds(db, others)).filter((id) => id !== song.artist_id);
    if (ids.length) {
      await catalogue.setSongCredits(db, songId, ids.map((id) => ({ artistId: id, role: "featured" as const })));
      filled.push("other artists");
    }
  }
  if (!song.artwork_path && !facts.hasCover && (await addCover(db, songId, found.releaseIds))) filled.push("cover");
  return filled;
}
