import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { artworks as defaultArtworks } from "@/data/artworks";
import type { Personalization } from "@/lib/personalization";
import { buildPersonalHero, squareSlots, withSongs, type PersonalHero, type SongFacts, type TagRef, type TasteInput } from "@/lib/taste";
import { getListener, getPrefs } from "./accounts";
import { externalTrack } from "@/lib/external-ref";
import type { PlayerTrack } from "@/components/player/queue";
import { getPersonalization, getSavedIds, toPlaylistEntries, type EntryRow } from "./library";
import { getPublishedSongsByIds, listPublishedSongs } from "./music/catalogue";
import { toPlayerTrack } from "./music/player-tracks";
import type { Song } from "./music/types";

/**
 * The hero for the current visitor (Phase 5.2), worked out on the server from the database:
 *
 *   { kind: "default", reason }            guests, listeners under the 5.1 threshold, no taste yet, errors
 *   { kind: "personal", hero, ... }        eligible listeners (see src/lib/taste.ts for the rules)
 */
export type HeroAnswer =
  | { kind: "default"; reason: "guest" | "below-threshold" | "no-taste" | "error"; personalization: Personalization | null }
  | { kind: "personal"; personalization: Personalization; hero: PersonalHero };

/** How many recent catalogue songs are considered for the hero. */
const CATALOGUE_LIMIT = 500;

function facts(song: Song): SongFacts {
  const date = song.releaseDate ?? song.publishedAt;
  return {
    id: song.id,
    title: song.title,
    artist: { slug: song.artist.slug, name: song.artist.name },
    genres: song.genres,
    moods: song.moods,
    explicit: song.explicit,
    albumKind: song.album?.kind ?? null,
    year: date ? new Date(date).getUTCFullYear() : null,
    artwork: song.artwork ? { url: song.artwork.url } : null,
    publishedAt: song.publishedAt,
  };
}

type Named = { slug: string; name: string } | null;

async function tasteInput(db: SupabaseClient, userId: string): Promise<TasteInput> {
  const [artists, genres, moods, savedIds, entries] = await Promise.all([
    db.from("favourite_artists").select("artist:artists ( slug, name )").order("created_at"),
    db.from("favourite_genres").select("genre:genres ( slug, name )").order("created_at"),
    db.from("favourite_moods").select("mood:moods ( slug, name )").order("created_at"),
    getSavedIds(db),
    db
      .from("playlist_songs")
      .select("song_id, source, ext_artist, ext_unavailable, playlists!inner ( user_id )")
      .eq("playlists.user_id", userId)
      .limit(20000),
  ]);
  for (const r of [artists, genres, moods, entries]) if (r.error) throw new Error(`Couldn't read the listener's taste: ${r.error.message}`);
  const refs = (rows: unknown[], key: string): TagRef[] =>
    (rows as Record<string, Named>[]).flatMap((r) => (r[key] ? [{ slug: r[key]!.slug, name: r[key]!.name }] : []));
  const rows = entries.data as { song_id: string | null; source: string; ext_artist: string | null; ext_unavailable: boolean }[];
  const playlistIds = [...new Set(rows.flatMap((r) => (r.song_id ? [r.song_id] : [])))];
  // Published songs only: drafts and withdrawn songs are missing from the result (RLS).
  const songs = new Map((await getPublishedSongsByIds([...new Set([...savedIds, ...playlistIds])])).map((s) => [s.id, facts(s)]));
  return {
    favouriteArtists: refs(artists.data ?? [], "artist"),
    favouriteGenres: refs(genres.data ?? [], "genre"),
    favouriteMoods: refs(moods.data ?? [], "mood"),
    saved: savedIds.flatMap((id) => songs.get(id) ?? []),
    playlist: playlistIds.flatMap((id) => songs.get(id) ?? []),
    externalArtists: rows.flatMap((r) => (!r.song_id && !r.ext_unavailable && r.ext_artist ? [r.ext_artist] : [])),
  };
}

/** The songs in the listener's playlists that can be played, newest addition first, each once. */
async function playlistTracks(db: SupabaseClient, userId: string, explicitAllowed: boolean): Promise<PlayerTrack[]> {
  const { data, error } = await db
    .from("playlist_songs")
    .select("id, song_id, position, added_at, source, external_id, ext_title, ext_artist, ext_album, ext_artwork, ext_duration_ms, ext_explicit, ext_unavailable, ext_meta_at, playlists!inner ( user_id )")
    .eq("playlists.user_id", userId)
    .order("added_at", { ascending: false })
    .limit(60);
  if (error) throw new Error(`Couldn't read the listener's playlists: ${error.message}`);
  const tracks = new Map<string, PlayerTrack>();
  for (const e of await toPlaylistEntries(data as unknown as EntryRow[])) {
    const track =
      e.kind === "aqsh"
        ? e.track
        : e.title && !e.unavailable
          ? externalTrack({ source: e.kind, externalId: e.externalId, title: e.title, artist: e.artist, album: e.album, artwork: e.artworkUrl, durationMs: e.durationMs, explicit: e.explicit })
          : null;
    if (track && !tracks.has(track.id) && (explicitAllowed || !track.explicit)) tracks.set(track.id, track);
  }
  return [...tracks.values()];
}

export async function getHeroAnswer(): Promise<HeroAnswer> {
  let personalization: Personalization | null = null;
  try {
    const listener = await getListener();
    if (!listener) return { kind: "default", reason: "guest", personalization: null };
    // All at once (Phase 5.4): the browser asks only after the library said "eligible", so the
    // taste and catalogue reads are rarely wasted, and the answer comes a few round trips sooner.
    const [count, input, catalogue, { prefs }] = await Promise.all([
      getPersonalization(listener.db, listener.id),
      tasteInput(listener.db, listener.id),
      listPublishedSongs({ limit: CATALOGUE_LIMIT }),
      getPrefs(listener.db, listener.id),
    ]);
    personalization = count;
    if (!personalization.eligible) return { kind: "default", reason: "below-threshold", personalization };
    const taste = buildPersonalHero(
      input,
      catalogue.filter((s) => s.hasAudio).map(facts),
      defaultArtworks,
      { explicitAllowed: prefs.explicit },
    );
    // The listener's own playlist songs come first; the taste rules colour the rest.
    const own = await playlistTracks(listener.db, listener.id, prefs.explicit);
    if (!taste && !own.length) return { kind: "default", reason: "no-taste", personalization };
    const hero: PersonalHero = taste ?? {
      mode: "personal",
      profile: { artists: [], genres: [], moods: [] },
      atmosphere: null,
      featured: [],
      artworks: defaultArtworks.map((a) => ({ ...a })),
      initial: 0,
      summary: "",
    };
    // Song tiles carry their player track, so the hero can play them in the site player (Phase 5.3).
    const byId = new Map(catalogue.map((s) => [s.id, s]));
    for (const tile of hero.artworks) {
      const song = tile.songId ? byId.get(tile.songId) : undefined;
      if (song) tile.track = toPlayerTrack(song);
    }
    if (own.length) {
      // A song already placed by taste isn't shown twice.
      const mine = new Set(own.map((t) => t.id));
      hero.artworks = withSongs(hero.artworks.map((t, i) => (t.songId && mine.has(t.songId) ? { ...defaultArtworks[i], palette: t.palette } : t)), own);
      hero.mode = "personal";
      hero.initial = squareSlots(hero.artworks)[0];
      hero.summary = `Songs from your playlists.${hero.summary ? ` ${hero.summary}` : ""}`;
    }
    return { kind: "personal", personalization, hero };
  } catch (error) {
    console.error("[hero]", error);
    return { kind: "default", reason: "error", personalization };
  }
}
