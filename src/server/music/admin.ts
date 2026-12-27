import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { SNIFF_BYTES, checkAudioBytes, checkImageBytes } from "./media-check";
import { BUCKETS, artworkPath, isAudioMimeType, isImageMimeType, songAudioPath } from "./storage-paths";
import type {
  AlbumInput,
  AlbumRow,
  ArtistInput,
  ArtistRole,
  ArtistRow,
  ImageMimeType,
  ReleaseStatus,
  SongInput,
  SongRow,
  TagRow,
} from "./types";

/**
 * Catalogue management.
 *
 * Every function takes the Supabase client to act with. The admin CMS passes
 * the signed-in admin's session client (src/server/auth.ts), so Row Level
 * Security and the storage policies authorize each operation in the database
 * too. Scripts may pass adminClient() (secret key) instead.
 *
 * Callers must have authorized the user first (requireAdmin / assertAdmin).
 *
 * Large files never pass through the database: rows store object paths only.
 * Audio goes straight from the browser to Storage with a signed upload URL
 * (createSongAudioUploadUrl → attachSongAudio).
 */

type Db = SupabaseClient;

/** A database / storage failure with a message fit for the admin UI. */
export class CatalogueError extends Error {
  constructor(
    message: string,
    readonly field?: string,
  ) {
    super(message);
    this.name = "CatalogueError";
  }
}

type PgError = { message: string; code?: string; details?: string | null };

/** Translate Postgres / PostgREST errors into something an editor can act on. */
function fail(action: string, error: PgError | null): never {
  const msg = error?.message ?? "unknown error";
  const code = error?.code;
  if (code === "23505") {
    if (/slug/.test(msg)) throw new CatalogueError("That slug is already used. Choose another.", "slug");
    if (/songs_track_unique/.test(msg)) throw new CatalogueError("Another song on this album already has that disc and track number.", "trackNumber");
    if (/audio_path/.test(msg)) throw new CatalogueError("That audio file is already attached to another song.");
    throw new CatalogueError(`${action}: that value is already used.`);
  }
  if (code === "23514" || code === "23502") {
    if (/songs_published_needs_audio/.test(msg)) throw new CatalogueError("Upload the song's audio before publishing it.");
    if (/isrc/.test(msg)) throw new CatalogueError("ISRC must look like CCXXX0000000 (2 letters, 3 letters/digits, 7 digits).", "isrc");
    if (/slug/.test(msg)) throw new CatalogueError("Slugs use lowercase letters, numbers and single hyphens.", "slug");
    if (/featured_order/.test(msg)) throw new CatalogueError("Featured order must be between 1 and 999.", "featuredOrder");
    throw new CatalogueError(`${action}: a value is out of range (${msg}).`);
  }
  if (code === "23503") {
    if (/delete|update/.test(msg)) throw new CatalogueError(`${action}: other records still use this. Remove or reassign them first.`);
    throw new CatalogueError(`${action}: the selected artist or album no longer exists.`);
  }
  if (code === "22P02") throw new CatalogueError(`${action}: a value has the wrong format.`);
  if (code === "42501" || /row-level security|permission denied/i.test(msg)) {
    throw new CatalogueError(`${action}: not allowed. Your account needs the admin role.`);
  }
  if (code === "PGRST116") throw new CatalogueError(`${action}: the record no longer exists.`);
  throw new CatalogueError(`${action}: ${msg}`);
}

const songColumns = (input: Partial<SongInput>) => {
  const row: Record<string, unknown> = {};
  const map: [keyof SongInput, string][] = [
    ["slug", "slug"], ["title", "title"], ["artistId", "artist_id"], ["albumId", "album_id"],
    ["trackNumber", "track_number"], ["discNumber", "disc_number"], ["durationMs", "duration_ms"],
    ["releaseDate", "release_date"], ["isrc", "isrc"], ["explicit", "explicit"], ["bpm", "bpm"],
    ["musicalKey", "musical_key"], ["description", "description"], ["lyrics", "lyrics"],
  ];
  for (const [key, column] of map) if (input[key] !== undefined) row[column] = input[key];
  return row;
};

export const publicArtworkUrl = (db: Db, path: string | null) =>
  path ? db.storage.from(BUCKETS.artwork).getPublicUrl(path).data.publicUrl : null;

// ---------------------------------------------------------------------------
// Library
// ---------------------------------------------------------------------------

export type LibraryFilter = {
  q?: string;
  status?: ReleaseStatus | "scheduled";
  genre?: string;
  mood?: string;
  artistId?: string;
  albumId?: string;
  featured?: boolean;
  sort?: "updated" | "title" | "published";
};

export type LibraryItem = {
  id: string;
  slug: string;
  title: string;
  artist: { id: string; name: string } | null;
  album: { id: string; title: string } | null;
  status: ReleaseStatus;
  scheduled: boolean;
  publishedAt: string | null;
  updatedAt: string;
  isFeatured: boolean;
  featuredOrder: number | null;
  hasAudio: boolean;
  durationMs: number | null;
  audioType: string | null;
  audioSize: number | null;
  artworkUrl: string | null;
  genres: string[];
  moods: string[];
};

/** PostgREST `or` filters treat , ( ) as syntax and % _ as wildcards: strip / escape them. */
const searchTerm = (q: string) => q.replace(/[,()*]/g, " ").replace(/[%_\\]/g, (c) => `\\${c}`).trim().slice(0, 100);

async function songIdsWithTag(db: Db, join: "song_genres" | "song_moods", table: "genres" | "moods", slug: string) {
  const { data, error } = await db.from(join).select(`song_id, ${table}!inner ( slug )`).eq(`${table}.slug`, slug);
  if (error) fail("Filter songs", error);
  return (data as { song_id: string }[]).map((r) => r.song_id);
}

export async function listLibrary(db: Db, filter: LibraryFilter = {}): Promise<LibraryItem[]> {
  let query = db.from("songs").select(`
    id, slug, title, status, published_at, updated_at, is_featured, featured_order, audio_path, artwork_path,
    duration_ms, audio_mime_type, audio_size_bytes,
    artist:artists!songs_artist_id_fkey ( id, name ),
    album:albums ( id, title, artwork_path ),
    genres:song_genres ( genre:genres ( name ) ),
    moods:song_moods ( mood:moods ( name ) )
  `);

  const q = filter.q ? searchTerm(filter.q) : "";
  if (q) query = query.or(`title.ilike.%${q}%,slug.ilike.%${q}%`);
  const now = new Date().toISOString();
  if (filter.status === "scheduled") query = query.eq("status", "published").gt("published_at", now);
  else if (filter.status === "published") query = query.eq("status", "published").lte("published_at", now);
  else if (filter.status) query = query.eq("status", filter.status);
  if (filter.artistId) query = query.eq("artist_id", filter.artistId);
  if (filter.albumId) query = query.eq("album_id", filter.albumId);
  if (filter.featured) query = query.eq("is_featured", true);
  for (const [join, table, slug] of [
    ["song_genres", "genres", filter.genre],
    ["song_moods", "moods", filter.mood],
  ] as const) {
    if (!slug) continue;
    const ids = await songIdsWithTag(db, join, table, slug);
    if (!ids.length) return [];
    query = query.in("id", ids);
  }
  if (filter.sort === "title") query = query.order("title");
  else if (filter.sort === "published") query = query.order("published_at", { ascending: false, nullsFirst: false });
  else query = query.order("updated_at", { ascending: false });

  const { data, error } = await query.limit(500);
  if (error) fail("Load library", error);
  type Row = {
    id: string; slug: string; title: string; status: ReleaseStatus; published_at: string | null; updated_at: string;
    is_featured: boolean; featured_order: number | null; audio_path: string | null; artwork_path: string | null;
    duration_ms: number | null; audio_mime_type: string | null; audio_size_bytes: number | null;
    artist: { id: string; name: string } | null;
    album: { id: string; title: string; artwork_path: string | null } | null;
    genres: { genre: { name: string } | null }[];
    moods: { mood: { name: string } | null }[];
  };
  return (data as unknown as Row[]).map((r) => ({
    id: r.id,
    slug: r.slug,
    title: r.title,
    artist: r.artist,
    album: r.album ? { id: r.album.id, title: r.album.title } : null,
    status: r.status,
    scheduled: r.status === "published" && !!r.published_at && r.published_at > now,
    publishedAt: r.published_at,
    updatedAt: r.updated_at,
    isFeatured: r.is_featured,
    featuredOrder: r.featured_order,
    hasAudio: r.audio_path !== null,
    durationMs: r.duration_ms,
    audioType: r.audio_mime_type,
    audioSize: r.audio_size_bytes,
    artworkUrl: publicArtworkUrl(db, r.artwork_path ?? r.album?.artwork_path ?? null),
    genres: r.genres.flatMap((g) => (g.genre ? [g.genre.name] : [])),
    moods: r.moods.flatMap((m) => (m.mood ? [m.mood.name] : [])),
  }));
}

export type LibraryStats = { total: number; published: number; scheduled: number; drafts: number; archived: number; featured: number; missingAudio: number };

export async function libraryStats(db: Db): Promise<LibraryStats> {
  const { data, error } = await db.from("songs").select("status, published_at, is_featured, audio_path");
  if (error) fail("Load library stats", error);
  const now = new Date().toISOString();
  const s: LibraryStats = { total: 0, published: 0, scheduled: 0, drafts: 0, archived: 0, featured: 0, missingAudio: 0 };
  for (const r of data as Pick<SongRow, "status" | "published_at" | "is_featured" | "audio_path">[]) {
    s.total++;
    if (r.status === "published") {
      if (r.published_at && r.published_at > now) s.scheduled++;
      else s.published++;
    } else if (r.status === "draft") s.drafts++;
    else s.archived++;
    if (r.is_featured) s.featured++;
    if (!r.audio_path) s.missingAudio++;
  }
  return s;
}

export async function listGenres(db: Db): Promise<TagRow[]> {
  const { data, error } = await db.from("genres").select("id, slug, name").order("name");
  if (error) fail("Load genres", error);
  return data as TagRow[];
}

export async function listMoods(db: Db): Promise<TagRow[]> {
  const { data, error } = await db.from("moods").select("id, slug, name").order("name");
  if (error) fail("Load moods", error);
  return data as TagRow[];
}

// ---------------------------------------------------------------------------
// Artists
// ---------------------------------------------------------------------------

export type ArtistListItem = ArtistRow & { imageUrl: string | null; songCount: number; albumCount: number };

export async function listArtists(db: Db): Promise<ArtistListItem[]> {
  const { data, error } = await db
    .from("artists")
    .select("*, songs:songs!songs_artist_id_fkey(count), albums(count)")
    .order("name");
  if (error) fail("Load artists", error);
  type Row = ArtistRow & { songs: { count: number }[]; albums: { count: number }[] };
  return (data as Row[]).map(({ songs, albums, ...a }) => ({
    ...a,
    imageUrl: publicArtworkUrl(db, a.image_path),
    songCount: songs[0]?.count ?? 0,
    albumCount: albums[0]?.count ?? 0,
  }));
}

export async function getArtist(db: Db, id: string): Promise<ArtistRow | null> {
  const { data, error } = await db.from("artists").select().eq("id", id).maybeSingle();
  if (error) fail("Load artist", error);
  return data as ArtistRow | null;
}

export async function createArtist(db: Db, input: ArtistInput): Promise<ArtistRow> {
  const { data, error } = await db.from("artists").insert({ slug: input.slug, name: input.name, bio: input.bio ?? null }).select().single();
  if (error) fail("Create artist", error);
  return data as ArtistRow;
}

export async function updateArtist(db: Db, id: string, input: ArtistInput): Promise<ArtistRow> {
  const { data, error } = await db.from("artists").update({ slug: input.slug, name: input.name, bio: input.bio ?? null }).eq("id", id).select().single();
  if (error) fail("Update artist", error);
  return data as ArtistRow;
}

/** Fails (with a clear message) while songs or albums still credit the artist as primary. */
export async function deleteArtist(db: Db, id: string): Promise<void> {
  const artist = await getArtist(db, id);
  if (!artist) return;
  const { error } = await db.from("artists").delete().eq("id", id);
  if (error) {
    if (error.code === "23503") throw new CatalogueError("This artist still has songs or albums. Reassign or delete them first.");
    fail("Delete artist", error);
  }
  await removeObjects(db, BUCKETS.artwork, [artist.image_path]);
  await sweepFolder(db, BUCKETS.artwork, `artists/${id}`);
}

// ---------------------------------------------------------------------------
// Albums
// ---------------------------------------------------------------------------

export type AlbumListItem = AlbumRow & { artistName: string; artworkUrl: string | null; songCount: number };

export async function listAlbums(db: Db): Promise<AlbumListItem[]> {
  const { data, error } = await db.from("albums").select("*, artist:artists(name), songs(count)").order("title");
  if (error) fail("Load albums", error);
  type Row = AlbumRow & { artist: { name: string } | null; songs: { count: number }[] };
  return (data as Row[]).map(({ artist, songs, ...a }) => ({
    ...a,
    artistName: artist?.name ?? "",
    artworkUrl: publicArtworkUrl(db, a.artwork_path),
    songCount: songs[0]?.count ?? 0,
  }));
}

export async function getAlbum(db: Db, id: string): Promise<AlbumRow | null> {
  const { data, error } = await db.from("albums").select().eq("id", id).maybeSingle();
  if (error) fail("Load album", error);
  return data as AlbumRow | null;
}

const albumColumns = (input: AlbumInput) => ({
  slug: input.slug,
  title: input.title,
  artist_id: input.artistId,
  kind: input.kind ?? "album",
  release_date: input.releaseDate ?? null,
  label: input.label ?? null,
  description: input.description ?? null,
});

export async function createAlbum(db: Db, input: AlbumInput): Promise<AlbumRow> {
  const { data, error } = await db.from("albums").insert(albumColumns(input)).select().single();
  if (error) fail("Create album", error);
  return data as AlbumRow;
}

export async function updateAlbum(db: Db, id: string, input: AlbumInput): Promise<AlbumRow> {
  const { data, error } = await db.from("albums").update(albumColumns(input)).eq("id", id).select().single();
  if (error) fail("Update album", error);
  return data as AlbumRow;
}

export async function setAlbumStatus(db: Db, albumId: string, status: ReleaseStatus, publishAt?: Date): Promise<AlbumRow> {
  const patch: Record<string, unknown> = { status };
  // null → the database stamps its own now() (see publishSong).
  patch.published_at = status === "published" && publishAt ? publishAt.toISOString() : null;
  const { data, error } = await db.from("albums").update(patch).eq("id", albumId).select().single();
  if (error) fail("Update album status", error);
  return data as AlbumRow;
}

/** Songs on the album are kept (their album is cleared by the database). */
export async function deleteAlbum(db: Db, id: string): Promise<void> {
  const album = await getAlbum(db, id);
  if (!album) return;
  const { error } = await db.from("albums").delete().eq("id", id);
  if (error) fail("Delete album", error);
  await removeObjects(db, BUCKETS.artwork, [album.artwork_path]);
  await sweepFolder(db, BUCKETS.artwork, `albums/${id}`);
}

// ---------------------------------------------------------------------------
// Songs: metadata
// ---------------------------------------------------------------------------

export type SongForEditing = SongRow & {
  genreSlugs: string[];
  moodSlugs: string[];
  credits: { artistId: string; role: ArtistRole }[];
  artworkUrl: string | null;
};

export async function getSongForEditing(db: Db, songId: string): Promise<SongForEditing | null> {
  const { data, error } = await db
    .from("songs")
    .select("*, genres:song_genres(genre:genres(slug)), moods:song_moods(mood:moods(slug)), credits:song_artists(artist_id, role, position)")
    .eq("id", songId)
    .maybeSingle();
  if (error) fail("Load song", error);
  if (!data) return null;
  type Row = SongRow & {
    genres: { genre: { slug: string } | null }[];
    moods: { mood: { slug: string } | null }[];
    credits: { artist_id: string; role: ArtistRole; position: number }[];
  };
  const { genres, moods, credits, ...song } = data as Row;
  return {
    ...song,
    genreSlugs: genres.flatMap((g) => (g.genre ? [g.genre.slug] : [])),
    moodSlugs: moods.flatMap((m) => (m.mood ? [m.mood.slug] : [])),
    credits: credits.sort((a, b) => a.position - b.position).map((c) => ({ artistId: c.artist_id, role: c.role })),
    artworkUrl: publicArtworkUrl(db, song.artwork_path),
  };
}

/** New songs start as drafts: invisible to the public until published. */
export async function createSong(db: Db, input: SongInput): Promise<SongRow> {
  const { data, error } = await db.from("songs").insert(songColumns(input)).select().single();
  if (error) fail("Create song", error);
  return data as SongRow;
}

export async function updateSong(db: Db, songId: string, patch: Partial<SongInput>): Promise<SongRow> {
  const { data, error } = await db.from("songs").update(songColumns(patch)).eq("id", songId).select().single();
  if (error) fail("Update song", error);
  return data as SongRow;
}

/** Replace a song's genres and/or moods with the given slugs (unknown slugs are an error). */
export async function setSongTags(db: Db, songId: string, tags: { genres?: string[]; moods?: string[] }): Promise<void> {
  for (const [kind, join, column] of [
    ["genres", "song_genres", "genre_id"],
    ["moods", "song_moods", "mood_id"],
  ] as const) {
    const slugs = tags[kind];
    if (!slugs) continue;
    const { data: found, error } = await db.from(kind).select("id, slug").in("slug", slugs.length ? slugs : ["-"]);
    if (error) fail(`Look up ${kind}`, error);
    const missing = slugs.filter((s) => !found.some((f) => f.slug === s));
    if (missing.length) throw new CatalogueError(`Unknown ${kind}: ${missing.join(", ")}`, kind);
    const del = await db.from(join).delete().eq("song_id", songId);
    if (del.error) fail(`Clear ${kind}`, del.error);
    if (found.length) {
      const ins = await db.from(join).insert(found.map((f) => ({ song_id: songId, [column]: f.id })));
      if (ins.error) fail(`Set ${kind}`, ins.error);
    }
  }
}

/** Replace a song's additional credits (the primary artist stays songs.artist_id). */
export async function setSongCredits(db: Db, songId: string, credits: { artistId: string; role: ArtistRole }[]): Promise<void> {
  const del = await db.from("song_artists").delete().eq("song_id", songId);
  if (del.error) fail("Clear credits", del.error);
  if (!credits.length) return;
  const ins = await db.from("song_artists").insert(credits.map((c, position) => ({ song_id: songId, artist_id: c.artistId, role: c.role, position })));
  if (ins.error) fail("Set credits", ins.error);
}

// ---------------------------------------------------------------------------
// Songs: publishing and featuring
// ---------------------------------------------------------------------------

/** Publish now, or schedule for a future time. The database refuses if the song has no audio. */
export async function publishSong(db: Db, songId: string, at?: Date): Promise<SongRow> {
  const { data, error } = await db
    .from("songs")
    // "Now" is the database's now (the stamp_published_at trigger fills a null): the app
    // server's clock can run ahead, which would hide a just-published song for a while.
    .update({ status: "published", published_at: at ? at.toISOString() : null })
    .eq("id", songId)
    .select()
    .single();
  if (error) fail("Publish song", error);
  return data as SongRow;
}

/** Back to draft: hidden from the public, and its audio can no longer be signed. */
export async function unpublishSong(db: Db, songId: string): Promise<SongRow> {
  const { data, error } = await db.from("songs").update({ status: "draft", published_at: null }).eq("id", songId).select().single();
  if (error) fail("Unpublish song", error);
  return data as SongRow;
}

export async function archiveSong(db: Db, songId: string): Promise<SongRow> {
  const { data, error } = await db.from("songs").update({ status: "archived" }).eq("id", songId).select().single();
  if (error) fail("Archive song", error);
  return data as SongRow;
}

export async function setSongFeatured(db: Db, songId: string, featured: boolean, order: number | null = null): Promise<SongRow> {
  const { data, error } = await db
    .from("songs")
    .update({ is_featured: featured, featured_order: featured ? order : null })
    .eq("id", songId)
    .select()
    .single();
  if (error) fail("Update featured", error);
  return data as SongRow;
}

/** Delete a song row and its files. */
export async function deleteSong(db: Db, songId: string): Promise<void> {
  const song = await getSongForEditing(db, songId);
  if (!song) return;
  const { error } = await db.from("songs").delete().eq("id", songId);
  if (error) fail("Delete song", error);
  // The whole folders, not just the referenced files: also catches leftovers of abandoned uploads.
  await removeObjects(db, BUCKETS.audio, [song.audio_path]);
  await removeObjects(db, BUCKETS.artwork, [song.artwork_path]);
  await sweepFolder(db, BUCKETS.audio, `songs/${songId}`);
  await sweepFolder(db, BUCKETS.artwork, `songs/${songId}`);
}

// ---------------------------------------------------------------------------
// Media
// ---------------------------------------------------------------------------

/**
 * Remove every object in one record's folder (e.g. "songs/<id>") except `keep`. Catches files
 * left by abandoned or failed uploads, which no row references. Folders are flat (see storage-paths).
 */
async function sweepFolder(db: Db, bucket: string, folder: string, keep: (string | null)[] = []) {
  const { data, error } = await db.storage.from(bucket).list(folder, { limit: 1000 });
  if (error) return console.error(`[catalogue] couldn't list ${bucket}/${folder}: ${error.message}`);
  const stale = data.filter((o) => o.id !== null).map((o) => `${folder}/${o.name}`).filter((p) => !keep.includes(p));
  await removeObjects(db, bucket, stale);
}

async function removeObjects(db: Db, bucket: string, paths: (string | null)[]) {
  const list = paths.filter((p): p is string => Boolean(p));
  if (!list.length) return;
  const { error } = await db.storage.from(bucket).remove(list);
  // The row change already succeeded; a leftover file is harmless (unreferenced, UUID path).
  if (error) console.error(`[catalogue] couldn't remove ${bucket} files ${list.join(", ")}: ${error.message}`);
}

type AudioFacts = { durationMs?: number; bitrateKbps?: number };

/**
 * Signed upload URL so the admin's browser uploads a (large) audio file
 * straight to Storage, never through the app server or database. Call
 * attachSongAudio with the returned path once the upload finishes.
 */
export async function createSongAudioUploadUrl(db: Db, songId: string, type: string): Promise<{ path: string; token: string; signedUrl: string }> {
  if (!isAudioMimeType(type)) throw new CatalogueError(`Unsupported audio type "${type || "unknown"}". Use MP3, M4A, AAC, OGG, WebM, FLAC or WAV.`);
  const song = await getSongForEditing(db, songId);
  if (!song) throw new CatalogueError("The song no longer exists.");
  const path = songAudioPath(songId, type);
  const { data, error } = await db.storage.from(BUCKETS.audio).createSignedUploadUrl(path);
  if (error) fail("Prepare audio upload", error);
  return { path, token: data.token, signedUrl: data.signedUrl };
}

/** Record an uploaded audio object on the song (size and type read from Storage) and remove the file it replaces. */
export async function attachSongAudio(db: Db, songId: string, path: string, facts: AudioFacts = {}): Promise<SongRow> {
  if (!path.startsWith(`songs/${songId}/`)) throw new CatalogueError("That audio file doesn't belong to this song.");
  const info = await db.storage.from(BUCKETS.audio).info(path);
  if (info.error) throw new CatalogueError("The uploaded audio wasn't found in storage. Try the upload again.");
  const type = info.data.contentType ?? "";
  if (!isAudioMimeType(type)) {
    await removeObjects(db, BUCKETS.audio, [path]);
    throw new CatalogueError(`The uploaded file isn't a supported audio type (${type || "unknown"}).`);
  }
  // Storage only checked the declared type: check the bytes too, without downloading the whole file.
  const head = await readHead(db, path);
  const problem = head ? checkAudioBytes(head, type) : "The uploaded audio couldn't be read back from storage. Try again.";
  if (problem) {
    await removeObjects(db, BUCKETS.audio, [path]);
    throw new CatalogueError(problem);
  }
  const patch: Record<string, unknown> = { audio_path: path, audio_mime_type: type, audio_size_bytes: info.data.size ?? null };
  if (facts.durationMs !== undefined) patch.duration_ms = facts.durationMs;
  if (facts.bitrateKbps !== undefined) patch.audio_bitrate_kbps = facts.bitrateKbps;
  const { data, error } = await db.from("songs").update(patch).eq("id", songId).select().single();
  if (error) {
    await removeObjects(db, BUCKETS.audio, [path]);
    fail("Attach audio", error);
  }
  // The file it replaces, and anything left by earlier abandoned uploads.
  await sweepFolder(db, BUCKETS.audio, `songs/${songId}`, [path]);
  return data as SongRow;
}

/** The first bytes of a stored audio object: a Range request on a 60 s signed URL. */
async function readHead(db: Db, path: string): Promise<Uint8Array | null> {
  const { data, error } = await db.storage.from(BUCKETS.audio).createSignedUrl(path, 60);
  if (error) return null;
  try {
    const res = await fetch(data.signedUrl, {
      headers: { Range: `bytes=0-${SNIFF_BYTES - 1}` },
      cache: "no-store",
      signal: AbortSignal.timeout(10_000),
    });
    // Only a ranged answer is read: a server ignoring Range would send the whole (up to 100 MB) file.
    if (res.status !== 206) {
      await res.body?.cancel().catch(() => {});
      return null;
    }
    return new Uint8Array(await res.arrayBuffer()).subarray(0, SNIFF_BYTES);
  } catch {
    return null;
  }
}

/**
 * Remove an uploaded audio object that never got attached (the browser's confirm step failed).
 * Only files in this song's folder that the song doesn't reference.
 */
export async function discardSongAudio(db: Db, songId: string, path: string): Promise<void> {
  if (!path.startsWith(`songs/${songId}/`) || path.includes("..")) return;
  const { data, error } = await db.from("songs").select("audio_path").eq("id", songId).maybeSingle();
  if (error) fail("Check song audio", error);
  if (data?.audio_path === path) return;
  await removeObjects(db, BUCKETS.audio, [path]);
}

/** A short-lived URL for the admin to preview a song's audio (drafts included: admins may sign any file). */
export async function adminPreviewUrl(db: Db, path: string | null): Promise<string | null> {
  if (!path) return null;
  const { data, error } = await db.storage.from(BUCKETS.audio).createSignedUrl(path, 600);
  return error ? null : data.signedUrl;
}

/** Upload artwork for a song, album or artist; replaces (and deletes) the previous image. */
export async function uploadArtwork(
  db: Db,
  owner: "songs" | "albums" | "artists",
  id: string,
  file: Blob,
  type: string,
  size?: { width: number; height: number },
): Promise<string> {
  if (!isImageMimeType(type)) throw new CatalogueError(`Unsupported image type "${type || "unknown"}". Use JPEG, PNG, WebP or AVIF.`, "artwork");
  const column = owner === "artists" ? "image_path" : "artwork_path";
  const { data: before, error: readError } = await db.from(owner).select(column).eq("id", id).maybeSingle();
  if (readError) fail("Load artwork owner", readError);
  if (!before) throw new CatalogueError(`That ${owner.slice(0, -1)} no longer exists.`);

  const problem = checkImageBytes(new Uint8Array(await file.slice(0, SNIFF_BYTES).arrayBuffer()), type);
  if (problem) throw new CatalogueError(problem, "artwork");

  const path = artworkPath(owner, id, type as ImageMimeType);
  const up = await db.storage.from(BUCKETS.artwork).upload(path, file, { contentType: type, upsert: false, cacheControl: "31536000" });
  if (up.error) {
    if (/exceeded|too large|maximum/i.test(up.error.message)) throw new CatalogueError("The image is larger than the 10 MB limit.", "artwork");
    if (/mime/i.test(up.error.message)) throw new CatalogueError("Storage refused this image type. Use JPEG, PNG, WebP or AVIF.", "artwork");
    fail("Upload artwork", up.error);
  }

  const patch: Record<string, unknown> = { [column]: path };
  if (owner !== "artists" && size) Object.assign(patch, { artwork_width: size.width, artwork_height: size.height });
  const { error } = await db.from(owner).update(patch).eq("id", id);
  if (error) {
    await removeObjects(db, BUCKETS.artwork, [path]);
    fail("Save artwork reference", error);
  }
  // The image it replaces, and anything left by earlier failed uploads.
  const old = (before as Record<string, string | null>)[column];
  if (old && old !== path) await removeObjects(db, BUCKETS.artwork, [old]);
  await sweepFolder(db, BUCKETS.artwork, `${owner}/${id}`, [path]);
  return path;
}

/** Remove a song's / album's / artist's artwork. */
export async function removeArtwork(db: Db, owner: "songs" | "albums" | "artists", id: string): Promise<void> {
  const column = owner === "artists" ? "image_path" : "artwork_path";
  const { data, error } = await db.from(owner).select(column).eq("id", id).maybeSingle();
  if (error) fail("Load artwork owner", error);
  const old = (data as Record<string, string | null> | null)?.[column] ?? null;
  const patch: Record<string, unknown> = { [column]: null };
  if (owner !== "artists") Object.assign(patch, { artwork_width: null, artwork_height: null });
  const upd = await db.from(owner).update(patch).eq("id", id);
  if (upd.error) fail("Remove artwork", upd.error);
  await removeObjects(db, BUCKETS.artwork, [old]);
}
