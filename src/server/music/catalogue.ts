import "server-only";
import { cache } from "react";
import { catalogueClient } from "../supabase";
import { BUCKETS } from "./storage-paths";
import type { AlbumKind, ArtistRole, AudioMimeType, PlaybackUrl, Song, Tag } from "./types";

/**
 * Public catalogue reads. Every query runs with the publishable key, so Row
 * Level Security decides visibility: only songs that are published and whose
 * published_at has passed exist here, whatever the filters say. Results are
 * DTOs with resolved artwork URLs. Storage paths and drafts never leave this
 * module.
 */

/** How long a playback URL stays valid. Long enough for a full song plus pauses; short enough not to be shareable for long. */
const PLAYBACK_URL_TTL = 60 * 60;

const SONG_SELECT = `
  id, slug, title, track_number, disc_number, duration_ms, release_date, explicit,
  artwork_path, artwork_width, artwork_height, audio_path, published_at,
  artist:artists!songs_artist_id_fkey ( slug, name ),
  album:albums ( slug, title, kind, artwork_path, artwork_width, artwork_height ),
  credits:song_artists ( role, position, artist:artists ( slug, name ) ),
  genres:song_genres ( genre:genres ( slug, name ) ),
  moods:song_moods ( mood:moods ( slug, name ) )
`;

type Ref = { slug: string; name: string };
type SongQueryRow = {
  id: string;
  slug: string;
  title: string;
  track_number: number | null;
  disc_number: number;
  duration_ms: number | null;
  release_date: string | null;
  explicit: boolean;
  artwork_path: string | null;
  artwork_width: number | null;
  artwork_height: number | null;
  audio_path: string | null;
  published_at: string | null;
  artist: Ref | null;
  album: { slug: string; title: string; kind: AlbumKind; artwork_path: string | null; artwork_width: number | null; artwork_height: number | null } | null;
  credits: { role: ArtistRole; position: number; artist: Ref | null }[];
  genres: { genre: Tag | null }[];
  moods: { mood: Tag | null }[];
};

export function artworkUrl(path: string): string {
  return catalogueClient().storage.from(BUCKETS.artwork).getPublicUrl(path).data.publicUrl;
}

function toSong(row: SongQueryRow): Song {
  const own = row.artwork_path ? { path: row.artwork_path, width: row.artwork_width, height: row.artwork_height } : null;
  const fromAlbum = row.album?.artwork_path
    ? { path: row.album.artwork_path, width: row.album.artwork_width, height: row.album.artwork_height }
    : null;
  const art = own ?? fromAlbum;
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    artist: row.artist ?? { slug: "", name: "" },
    featuring: row.credits
      .filter((c) => c.artist)
      .sort((a, b) => a.position - b.position)
      .map((c) => ({ ...(c.artist as Ref), role: c.role })),
    album: row.album ? { slug: row.album.slug, title: row.album.title, kind: row.album.kind } : null,
    trackNumber: row.track_number,
    discNumber: row.disc_number,
    durationMs: row.duration_ms,
    releaseDate: row.release_date,
    explicit: row.explicit,
    genres: row.genres.flatMap((g) => (g.genre ? [g.genre] : [])),
    moods: row.moods.flatMap((m) => (m.mood ? [m.mood] : [])),
    artwork: art ? { url: artworkUrl(art.path), width: art.width, height: art.height } : null,
    hasAudio: row.audio_path !== null,
    publishedAt: row.published_at,
  };
}

/** Ids of visible songs tagged with a genre or mood slug. */
async function idsTagged(join: "song_genres" | "song_moods", tag: "genres" | "moods", slug: string): Promise<string[]> {
  const { data, error } = await catalogueClient()
    .from(join)
    .select(`song_id, ${tag}!inner ( slug )`)
    .eq(`${tag}.slug`, slug);
  if (error) throw new Error(`Couldn't filter songs by ${tag}: ${error.message}`);
  return (data as { song_id: string }[]).map((r) => r.song_id);
}

export type SongFilter = { genre?: string; mood?: string; albumSlug?: string; limit?: number };

/** Published songs, newest first, optionally filtered by genre, mood or album. */
export async function listPublishedSongs(filter: SongFilter = {}): Promise<Song[]> {
  let query = catalogueClient()
    .from("songs")
    .select(SONG_SELECT)
    .order("published_at", { ascending: false })
    .limit(Math.min(Math.max(filter.limit ?? 100, 1), 500));

  for (const [join, tag, slug] of [
    ["song_genres", "genres", filter.genre],
    ["song_moods", "moods", filter.mood],
  ] as const) {
    if (!slug) continue;
    const ids = await idsTagged(join, tag, slug);
    if (ids.length === 0) return [];
    query = query.in("id", ids);
  }
  if (filter.albumSlug) {
    const { data: album } = await catalogueClient().from("albums").select("id").eq("slug", filter.albumSlug).maybeSingle();
    if (!album) return [];
    query = query.eq("album_id", album.id).order("disc_number").order("track_number");
  }

  const { data, error } = await query;
  if (error) throw new Error(`Couldn't list songs: ${error.message}`);
  return (data as unknown as SongQueryRow[]).map(toSong);
}

/** One published song by slug, or null. Deduplicated within a request. */
export const getPublishedSong = cache(async (slug: string): Promise<Song | null> => {
  const { data, error } = await catalogueClient().from("songs").select(SONG_SELECT).eq("slug", slug).maybeSingle();
  if (error) throw new Error(`Couldn't load song "${slug}": ${error.message}`);
  return data ? toSong(data as unknown as SongQueryRow) : null;
});

/**
 * Published songs by id, in the order asked for. Ids of songs that aren't
 * visible (unpublished, deleted, or never existed) are simply missing from the
 * result, so a listener's saved list can show them as no longer available.
 */
export async function getPublishedSongsByIds(ids: readonly string[]): Promise<Song[]> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return [];
  const rows: SongQueryRow[] = [];
  // Keep each request's URL short: PostgREST takes the list in the query string.
  for (let i = 0; i < unique.length; i += 150) {
    const { data, error } = await catalogueClient().from("songs").select(SONG_SELECT).in("id", unique.slice(i, i + 150));
    if (error) throw new Error(`Couldn't load songs: ${error.message}`);
    rows.push(...(data as unknown as SongQueryRow[]));
  }
  const byId = new Map(rows.map((r) => [r.id, toSong(r)]));
  return unique.flatMap((id) => byId.get(id) ?? []);
}

/**
 * Published songs matching a search: every word must appear in the title or
 * the lead artist's name (case-insensitive), so "harbour lumen" finds
 * "Harbour Lights" by Lumen. Newest first. For /account/discover, next to
 * the external results.
 */
export async function searchPublishedSongs(q: string, limit = 10): Promise<Song[]> {
  const words = [...new Set(q.toLowerCase().split(/\s+/).filter(Boolean))].slice(0, 8);
  if (words.length === 0) return [];
  // Candidates by the longest word (the most selective), then every word is checked here.
  const key = [...words].sort((x, y) => y.length - x.length)[0];
  // ILIKE wildcards in the query are literal characters, not patterns.
  const pattern = `%${key.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const db = catalogueClient();
  const { data: artists, error: artistError } = await db.from("artists").select("id").ilike("name", pattern).limit(50);
  if (artistError) throw new Error(`Couldn't search artists: ${artistError.message}`);
  const byTitle = db.from("songs").select(SONG_SELECT).ilike("title", pattern).order("published_at", { ascending: false }).limit(100);
  const ids = (artists as { id: string }[]).map((a) => a.id);
  const byArtist = ids.length
    ? db.from("songs").select(SONG_SELECT).in("artist_id", ids).order("published_at", { ascending: false }).limit(100)
    : null;
  const [t, a] = await Promise.all([byTitle, byArtist]);
  if (t.error) throw new Error(`Couldn't search songs: ${t.error.message}`);
  if (a?.error) throw new Error(`Couldn't search songs: ${a.error.message}`);
  const rows = [...(t.data as unknown as SongQueryRow[]), ...((a?.data ?? []) as unknown as SongQueryRow[])];
  const seen = new Set<string>();
  return rows
    .filter((r) => !seen.has(r.id) && seen.add(r.id))
    .filter((r) => {
      const text = `${r.title} ${r.artist?.name ?? ""}`.toLowerCase();
      return words.every((w) => text.includes(w));
    })
    .sort((x, y) => (y.published_at ?? "").localeCompare(x.published_at ?? ""))
    .slice(0, limit)
    .map(toSong);
}

/**
 * A short-lived URL to stream a published song's audio, or null if the song
 * isn't public or has no audio. The audio bucket is private, and its storage
 * policy only allows signing files of published songs, so this can't be
 * abused to fetch drafts even with a known path.
 */
/**
 * Signed audio URLs are reused for a while (Phase 5.4): one Storage request per file every few
 * minutes instead of one per play. A reused URL is still valid for at least 50 minutes. The song is
 * looked up on every request all the same, so an unpublished song stops playing at once.
 */
const SIGNED_REUSE_MS = 10 * 60 * 1000;
const signedUrls = new Map<string, { url: string; signedAt: number }>();

export async function getPlaybackUrl(songId: string): Promise<PlaybackUrl | null> {
  const client = catalogueClient();
  const { data: song, error } = await client.from("songs").select("audio_path, audio_mime_type").eq("id", songId).maybeSingle();
  if (error) throw new Error(`Couldn't load song audio: ${error.message}`);
  if (!song?.audio_path || !song.audio_mime_type) return null;
  const now = Date.now();
  let entry = signedUrls.get(song.audio_path);
  if (!entry || now - entry.signedAt > SIGNED_REUSE_MS) {
    const signed = await client.storage.from(BUCKETS.audio).createSignedUrl(song.audio_path, PLAYBACK_URL_TTL);
    if (signed.error) throw new Error(`Couldn't sign audio URL: ${signed.error.message}`);
    entry = { url: signed.data.signedUrl, signedAt: now };
    if (signedUrls.size > 2000) signedUrls.clear();
    signedUrls.set(song.audio_path, entry);
  }
  return {
    url: entry.url,
    mimeType: song.audio_mime_type as AudioMimeType,
    expiresAt: new Date(entry.signedAt + PLAYBACK_URL_TTL * 1000).toISOString(),
  };
}

export async function listGenres(): Promise<Tag[]> {
  const { data, error } = await catalogueClient().from("genres").select("slug, name").order("name");
  if (error) throw new Error(`Couldn't list genres: ${error.message}`);
  return data as Tag[];
}

export async function listMoods(): Promise<Tag[]> {
  const { data, error } = await catalogueClient().from("moods").select("slug, name").order("name");
  if (error) throw new Error(`Couldn't list moods: ${error.message}`);
  return data as Tag[];
}
