import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { PlayerTrack } from "@/components/player/queue";
import { externalTrack, type ExternalRefSource } from "@/lib/external-ref";
import { avatarUrl } from "./accounts";
import { toPlaylistEntries, type EntryRow, type PlaylistEntry } from "./library";
import { getPublishedSongsByIds } from "./music/catalogue";
import { toPlayerTrack } from "./music/player-tracks";

/**
 * The profile page: what the listener played most in the last 30 days (their own rows, by Row
 * Level Security), and what listeners may see of each other. The latter comes only from database
 * functions that return public profiles and public playlists, never the tables themselves.
 */

function fail(what: string, error: { message: string }): never {
  throw new Error(`Couldn't load ${what}: ${error.message}`);
}

export type Person = { username: string; name: string; avatarUrl: string | null };
export type PublicProfile = Person & { id: string; followers: number; following: number; isFollowing: boolean };
export type PlaylistCard = { id: string; name: string; count: number; artworkUrl: string | null };
export type Top = { tracks: { track: PlayerTrack; plays: number }[]; artists: { name: string; artworkUrl: string | null; plays: number }[] };

type PersonRow = { username: string; display_name: string | null; avatar_path: string | null };
const person = (r: PersonRow): Person => ({ username: r.username, name: r.display_name ?? r.username, avatarUrl: avatarUrl(r.avatar_path) });

type ListenRow = {
  source: "aqsh" | ExternalRefSource;
  song_id: string | null;
  external_id: string | null;
  ext_title: string | null;
  ext_artist: string | null;
  ext_album: string | null;
  ext_artwork: string | null;
  ext_duration_ms: number | null;
  ext_explicit: boolean | null;
};

/** The listener's most played songs and artists of the last 30 days. */
export async function getTop(db: SupabaseClient, limit = 5): Promise<Top> {
  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const rows: ListenRow[] = [];
  // The API answers at most 1,000 rows at a time.
  for (let from = 0; from < 5000; from += 1000) {
    const { data, error } = await db
      .from("listens")
      .select("source, song_id, external_id, ext_title, ext_artist, ext_album, ext_artwork, ext_duration_ms, ext_explicit")
      .gte("listened_at", since)
      .order("listened_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, from + 999);
    if (error) fail("your listening", error);
    rows.push(...(data as ListenRow[]));
    if (data.length < 1000) break;
  }
  const songs = new Map((await getPublishedSongsByIds(rows.flatMap((r) => r.song_id ?? []))).map((s) => [s.id, s]));
  const tracks = new Map<string, { track: PlayerTrack; plays: number }>();
  const artists = new Map<string, { name: string; artworkUrl: string | null; plays: number }>();
  for (const r of rows) {
    const song = r.song_id ? songs.get(r.song_id) : undefined;
    let track: PlayerTrack;
    let names: string[];
    if (r.source === "aqsh") {
      if (!song?.hasAudio) continue; // no longer published
      track = toPlayerTrack(song);
      names = [song.artist.name];
    } else {
      if (!r.external_id || !r.ext_title) continue;
      track = externalTrack({
        source: r.source,
        externalId: r.external_id,
        title: r.ext_title,
        artist: r.ext_artist,
        album: r.ext_album,
        artwork: r.ext_artwork,
        durationMs: r.ext_duration_ms,
        explicit: r.ext_explicit,
      });
      names = (r.ext_artist ?? "").split(", ").filter(Boolean);
    }
    const t = tracks.get(track.id);
    if (t) t.plays++;
    else tracks.set(track.id, { track, plays: 1 });
    for (const name of names) {
      const key = name.toLowerCase();
      const a = artists.get(key);
      if (a) a.plays++;
      else artists.set(key, { name, artworkUrl: track.artworkUrl, plays: 1 });
    }
  }
  // Newest first already, so equal counts keep the most recently played on top.
  const most = <T extends { plays: number }>(m: Map<string, T>) => [...m.values()].sort((x, y) => y.plays - x.plays).slice(0, limit);
  return { tracks: most(tracks), artists: most(artists) };
}

/** The listener's own playlists, each with the artwork of its first song that has any. */
export async function getPlaylistCards(db: SupabaseClient): Promise<PlaylistCard[]> {
  const { data, error } = await db
    .from("playlists")
    .select("id, name, entries:playlist_songs ( song_id, position, ext_artwork, ext_meta_at, source )")
    .order("created_at", { ascending: true })
    .limit(200);
  if (error) fail("playlists", error);
  const lists = data as unknown as { id: string; name: string; entries: Pick<EntryRow, "song_id" | "position" | "ext_artwork">[] }[];
  return withArtwork(lists.map((l) => ({ ...l, count: l.entries.length })));
}

async function withArtwork(lists: { id: string; name: string; count: number; entries: Pick<EntryRow, "song_id" | "position" | "ext_artwork">[] }[]): Promise<PlaylistCard[]> {
  const heads = lists.map((l) => [...l.entries].sort((a, b) => a.position - b.position).slice(0, 5));
  const songs = new Map((await getPublishedSongsByIds(heads.flat().flatMap((e) => e.song_id ?? []))).map((s) => [s.id, toPlayerTrack(s).artworkUrl]));
  return lists.map((l, i) => ({
    id: l.id,
    name: l.name,
    count: l.count,
    artworkUrl: heads[i].map((e) => (e.song_id ? (songs.get(e.song_id) ?? null) : e.ext_artwork)).find(Boolean) ?? null,
  }));
}

export async function getFollowCounts(db: SupabaseClient): Promise<{ followers: number; following: number }> {
  const { data, error } = await db.rpc("my_follow_counts").single();
  if (error) fail("followers", error);
  const row = data as { followers: number; following: number };
  return { followers: Number(row.followers), following: Number(row.following) };
}

export async function getPeople(db: SupabaseClient, userId: string, kind: "followers" | "following"): Promise<Person[]> {
  const { data, error } = await db.rpc("profile_people", { p_user: userId, p_kind: kind });
  if (error) fail(kind, error);
  return (data as PersonRow[]).map(person);
}

/** A public profile (or the listener's own) by username; null when there is none to show. */
export async function getPublicProfile(db: SupabaseClient, username: string): Promise<PublicProfile | null> {
  const { data, error } = await db.rpc("public_profile", { p_username: username }).maybeSingle();
  if (error) fail("the profile", error);
  if (!data) return null;
  const r = data as PersonRow & { id: string; followers: number; following: number; is_following: boolean };
  return { ...person(r), id: r.id, followers: Number(r.followers), following: Number(r.following), isFollowing: r.is_following };
}

export async function searchPeople(db: SupabaseClient, q: string): Promise<Person[]> {
  const { data, error } = await db.rpc("search_people", { p_query: q });
  if (error) fail("people", error);
  return (data as PersonRow[]).map(person);
}

export async function getPublicPlaylists(db: SupabaseClient, userId: string): Promise<PlaylistCard[]> {
  const { data, error } = await db.rpc("public_playlists", { p_user: userId });
  if (error) fail("playlists", error);
  const lists = (data as { id: string; name: string; songs: number }[]).slice(0, 24);
  const entries = await Promise.all(lists.map((l) => publicEntryRows(db, l.id)));
  return withArtwork(lists.map((l, i) => ({ id: l.id, name: l.name, count: Number(l.songs), entries: entries[i] })));
}

async function publicEntryRows(db: SupabaseClient, id: string): Promise<EntryRow[]> {
  const { data, error } = await db.rpc("public_playlist_entries", { p_playlist: id });
  if (error) fail("the playlist", error);
  return data as EntryRow[];
}

/** One public playlist of a public profile, or null. */
export async function getPublicPlaylist(db: SupabaseClient, userId: string, id: string): Promise<{ name: string; entries: PlaylistEntry[] } | null> {
  const { data, error } = await db.rpc("public_playlists", { p_user: userId });
  if (error) fail("the playlist", error);
  const list = (data as { id: string; name: string }[]).find((l) => l.id === id);
  if (!list) return null;
  return { name: list.name, entries: await toPlaylistEntries(await publicEntryRows(db, id)) };
}
