import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { PlayerTrack } from "@/components/player/queue";
import { LIKED_PLAYLIST, externalKey, externalUrl, type ExternalRefSource } from "@/lib/external-ref";
import { countPlaylistSongs, personalizationFor, type Personalization, type PlaylistSongRow } from "@/lib/personalization";
import { lookupYouTubeVideos } from "./external/youtube";
import { getPublishedSongsByIds } from "./music/catalogue";
import { toPlayerTrack } from "./music/player-tracks";
import { catalogueClient } from "./supabase";

/**
 * A listener's favourites, saved songs and playlists (Phase 4.2). Reads of
 * the listener's own rows go through their session client (`db`), so Row
 * Level Security limits them to that account; song details come from the
 * public catalogue, so only published songs are ever shown.
 */

export type Choice = { id: string; name: string };
export type FavouriteChoices = { artists: Choice[]; genres: Choice[]; moods: Choice[] };
export type Favourites = { artists: string[]; genres: string[]; moods: string[] };

/** A library entry: the song as the player needs it, or null once it's no longer published. */
export type LibrarySong = { id: string; track: PlayerTrack | null; addedAt: string };
export type PlaylistSummary = { id: string; name: string; count: number; updatedAt: string };
/** A playlist entry: an AQSH upload, or a reference to a Spotify track or YouTube video (Phase 4.4). */
export type PlaylistEntry =
  | { id: string; kind: "aqsh"; songId: string; track: PlayerTrack | null; addedAt: string }
  | {
      id: string;
      kind: ExternalRefSource;
      externalId: string;
      /** Null when the stored details are too old to show and couldn't be refreshed (YouTube's 30-day rule). */
      title: string | null;
      artist: string | null;
      album: string | null;
      artworkUrl: string | null;
      durationMs: number | null;
      explicit: boolean;
      /** The source no longer offers it here (deleted, private, or no longer embeddable). */
      unavailable: boolean;
      url: string;
      addedAt: string;
    };
export type Playlist = PlaylistSummary & { isPublic: boolean; entries: PlaylistEntry[] };

function fail(what: string, error: { message: string }): never {
  throw new Error(`Couldn't load ${what}: ${error.message}`);
}

/**
 * What can be picked as a favourite: artists heard on published songs (lead or
 * featured), and every genre and mood. Favourites already chosen are added
 * back by the page even if their artist has no published songs any more.
 */
export async function listFavouriteChoices(): Promise<FavouriteChoices> {
  const db = catalogueClient();
  const [songs, genres, moods] = await Promise.all([
    db.from("songs").select("artist:artists!songs_artist_id_fkey ( id, name ), credits:song_artists ( artist:artists ( id, name ) )").limit(1000),
    db.from("genres").select("id, name").order("name"),
    db.from("moods").select("id, name").order("name"),
  ]);
  if (songs.error) fail("artists", songs.error);
  if (genres.error) fail("genres", genres.error);
  if (moods.error) fail("moods", moods.error);
  type A = { id: string; name: string } | null;
  const artists = new Map<string, string>();
  for (const row of songs.data as unknown as { artist: A; credits: { artist: A }[] }[]) {
    for (const a of [row.artist, ...row.credits.map((c) => c.artist)]) if (a) artists.set(a.id, a.name);
  }
  return {
    artists: [...artists].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, "en")),
    genres: (genres.data as { id: number; name: string }[]).map((g) => ({ id: String(g.id), name: g.name })),
    moods: (moods.data as { id: number; name: string }[]).map((m) => ({ id: String(m.id), name: m.name })),
  };
}

/** The listener's favourites as ids (artist uuids; genre and mood ids as strings). */
export async function getFavourites(db: SupabaseClient): Promise<Favourites & { names: Record<string, string> }> {
  const [artists, genres, moods] = await Promise.all([
    db.from("favourite_artists").select("artist_id, artist:artists ( name )").order("created_at"),
    db.from("favourite_genres").select("genre_id, genre:genres ( name )").order("created_at"),
    db.from("favourite_moods").select("mood_id, mood:moods ( name )").order("created_at"),
  ]);
  if (artists.error) fail("favourite artists", artists.error);
  if (genres.error) fail("favourite genres", genres.error);
  if (moods.error) fail("favourite moods", moods.error);
  const names: Record<string, string> = {};
  const a = (artists.data as unknown as { artist_id: string; artist: { name: string } | null }[]).map((r) => {
    if (r.artist) names[`artist:${r.artist_id}`] = r.artist.name;
    return r.artist_id;
  });
  const g = (genres.data as unknown as { genre_id: number; genre: { name: string } | null }[]).map((r) => {
    if (r.genre) names[`genre:${r.genre_id}`] = r.genre.name;
    return String(r.genre_id);
  });
  const m = (moods.data as unknown as { mood_id: number; mood: { name: string } | null }[]).map((r) => {
    if (r.mood) names[`mood:${r.mood_id}`] = r.mood.name;
    return String(r.mood_id);
  });
  return { artists: a, genres: g, moods: m, names };
}

/** Rows of (song id, date) → library entries, with song details from the public catalogue. */
async function resolveSongs(rows: { song_id: string; at: string }[]): Promise<LibrarySong[]> {
  const songs = await getPublishedSongsByIds(rows.map((r) => r.song_id));
  const byId = new Map(songs.map((s) => [s.id, s]));
  return rows.map((r) => {
    const song = byId.get(r.song_id);
    return { id: r.song_id, addedAt: r.at, track: song && song.hasAudio ? toPlayerTrack(song) : null };
  });
}

/** Saved songs, most recently saved first. */
export async function getSavedSongs(db: SupabaseClient): Promise<LibrarySong[]> {
  const { data, error } = await db.from("saved_songs").select("song_id, created_at").order("created_at", { ascending: false }).limit(5000);
  if (error) fail("saved songs", error);
  return resolveSongs((data as { song_id: string; created_at: string }[]).map((r) => ({ song_id: r.song_id, at: r.created_at })));
}

/** Just the ids of saved songs (for the player's save buttons). */
export async function getSavedIds(db: SupabaseClient): Promise<string[]> {
  const { data, error } = await db.from("saved_songs").select("song_id").limit(5000);
  if (error) fail("saved songs", error);
  return (data as { song_id: string }[]).map((r) => r.song_id);
}

/** The "Liked songs" playlist: its id and the external songs in it (keys, see externalKey), or null before the first one. */
export async function getLiked(db: SupabaseClient): Promise<{ id: string; keys: string[] } | null> {
  const { data, error } = await db
    .from("playlists")
    .select("id, entries:playlist_songs ( source, external_id )")
    .eq("name", LIKED_PLAYLIST)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (error) fail("liked songs", error);
  if (!data) return null;
  const row = data as unknown as { id: string; entries: { source: ExternalRefSource | "aqsh"; external_id: string | null }[] };
  return { id: row.id, keys: row.entries.flatMap((e) => (e.source !== "aqsh" && e.external_id ? [externalKey(e.source, e.external_id)] : [])) };
}

export async function listPlaylists(db: SupabaseClient): Promise<PlaylistSummary[]> {
  const { data, error } = await db
    .from("playlists")
    .select("id, name, updated_at, songs:playlist_songs ( count )")
    .order("created_at", { ascending: true });
  if (error) fail("playlists", error);
  return (data as unknown as { id: string; name: string; updated_at: string; songs: { count: number }[] }[]).map((p) => ({
    id: p.id,
    name: p.name,
    count: p.songs[0]?.count ?? 0,
    updatedAt: p.updated_at,
  }));
}

export type EntryRow = {
  id: string;
  song_id: string | null;
  position: number;
  added_at: string;
  source: "aqsh" | ExternalRefSource;
  external_id: string | null;
  ext_title: string | null;
  ext_artist: string | null;
  ext_album: string | null;
  ext_artwork: string | null;
  ext_duration_ms: number | null;
  ext_explicit: boolean | null;
  ext_unavailable: boolean;
  ext_meta_at: string | null;
};

/**
 * YouTube's developer policies: stored API data must be refreshed or deleted
 * within 30 days. Snapshots are refreshed a little early (25 days), so they
 * never cross the limit between views. The two environment variables exist
 * only so tests can shorten these ages; leave them unset.
 */
const seconds = (name: string, fallback: number) => {
  const v = Number(process.env[name]);
  return (Number.isFinite(v) && v > 0 ? v : fallback) * 1000;
};
const DAY = 24 * 60 * 60;
const youtubeMaxAge = () => Math.min(seconds("YOUTUBE_SNAPSHOT_MAX_AGE_SECONDS", 30 * DAY), 30 * DAY * 1000);
const youtubeRefreshAge = () => Math.min(seconds("YOUTUBE_SNAPSHOT_REFRESH_SECONDS", 25 * DAY), youtubeMaxAge());
const age = (at: string | null) => (at ? Date.now() - Date.parse(at) : Infinity);

/**
 * Refresh YouTube snapshots older than 25 days (one videos.list call for up to
 * 50). Rows are updated through the listener's own client, so only their own
 * playlist can be touched. When YouTube can't be asked, nothing changes here
 * and the caller hides details older than 30 days.
 */
async function refreshYouTube(db: SupabaseClient, rows: EntryRow[]): Promise<void> {
  const due = rows.filter((r) => r.source === "youtube" && r.external_id && age(r.ext_meta_at) > youtubeRefreshAge()).slice(0, 50);
  if (due.length === 0) return;
  const found = await lookupYouTubeVideos(due.map((r) => r.external_id!));
  if (!found) return;
  await Promise.all(
    due.map(async (row) => {
      const v = found.get(row.external_id!);
      const patch = v
        ? { ext_title: v.title.slice(0, 300), ext_artist: v.channel.slice(0, 300) || null, ext_artwork: v.artwork, ext_duration_ms: v.durationMs, ext_unavailable: !v.embeddable }
        : { ext_unavailable: true };
      const { data, error } = await db
        .from("playlist_songs")
        .update({ ...patch, ext_meta_at: new Date().toISOString() })
        .eq("id", row.id)
        .select("ext_title, ext_artist, ext_artwork, ext_duration_ms, ext_unavailable, ext_meta_at")
        .maybeSingle();
      if (error) return console.error("[library] refresh youtube entry:", error.code, error.message);
      if (data) Object.assign(row, data);
    }),
  );
}

/** Rows of a playlist, in order → what the page shows. */
export async function toPlaylistEntries(ordered: EntryRow[]): Promise<PlaylistEntry[]> {
  const uploads = await resolveSongs(ordered.filter((r) => r.source === "aqsh" && r.song_id).map((r) => ({ song_id: r.song_id!, at: r.added_at })));
  const tracks = new Map(uploads.map((u) => [u.id, u.track]));
  return ordered.map((r) => {
    if (r.source === "aqsh") return { id: r.id, kind: "aqsh", songId: r.song_id!, track: tracks.get(r.song_id!) ?? null, addedAt: r.added_at };
    // Past YouTube's 30-day limit and not refreshed: show the reference only.
    const stale = r.source === "youtube" && age(r.ext_meta_at) > youtubeMaxAge();
    return {
      id: r.id,
      kind: r.source,
      externalId: r.external_id!,
      title: stale ? null : r.ext_title,
      artist: stale ? null : r.ext_artist,
      album: stale ? null : r.ext_album,
      artworkUrl: stale ? null : r.ext_artwork,
      durationMs: stale ? null : r.ext_duration_ms,
      explicit: !!r.ext_explicit,
      unavailable: r.ext_unavailable,
      url: externalUrl(r.source, r.external_id!),
      addedAt: r.added_at,
    };
  });
}

/** One of the listener's playlists with its entries in order, or null (not theirs, or gone). */
export async function getPlaylist(db: SupabaseClient, id: string): Promise<Playlist | null> {
  const { data, error } = await db
    .from("playlists")
    .select(
      "id, name, updated_at, is_public, entries:playlist_songs ( id, song_id, position, added_at, source, external_id, ext_title, ext_artist, ext_album, ext_artwork, ext_duration_ms, ext_explicit, ext_unavailable, ext_meta_at )",
    )
    .eq("id", id)
    .maybeSingle();
  if (error) fail("the playlist", error);
  if (!data) return null;
  const row = data as unknown as { id: string; name: string; updated_at: string; is_public: boolean; entries: EntryRow[] };
  const ordered = [...row.entries].sort((a, b) => a.position - b.position || a.added_at.localeCompare(b.added_at) || a.id.localeCompare(b.id));
  await refreshYouTube(db, ordered);
  const entries = await toPlaylistEntries(ordered);
  return { id: row.id, name: row.name, updatedAt: row.updated_at, count: entries.length, isPublic: row.is_public, entries };
}

/** Counts for the profile page. */
export async function librarySummary(db: SupabaseClient) {
  const count = async (table: string) => {
    const { count: n, error } = await db.from(table).select("*", { count: "exact", head: true });
    if (error) fail(table.replace("_", " "), error);
    return n ?? 0;
  };
  const [saved, playlists, artists, genres, moods] = await Promise.all([
    count("saved_songs"),
    count("playlists"),
    count("favourite_artists"),
    count("favourite_genres"),
    count("favourite_moods"),
  ]);
  return { saved, playlists, artists, genres, moods };
}

/**
 * Personalized hero eligibility (Phase 5.1), derived from the database as the listener
 * (Row Level Security limits the rows to their own playlists; the filter says so explicitly too).
 * See src/lib/personalization.ts for the counting rules.
 */
export async function getPersonalization(db: SupabaseClient, userId: string): Promise<Personalization> {
  const { data, error } = await db
    .from("playlist_songs")
    .select("song_id, source, external_id, ext_unavailable, songs ( id ), playlists!inner ( user_id )")
    .eq("playlists.user_id", userId)
    .limit(20000);
  if (error) fail("playlist songs", error);
  return personalizationFor(countPlaylistSongs(data as unknown as PlaylistSongRow[]));
}
