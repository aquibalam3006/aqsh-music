/**
 * Personalized hero eligibility (Phase 5.1).
 *
 * A listener becomes eligible once their playlists hold PERSONAL_HERO_THRESHOLD or more songs.
 * The count is derived from the database on every request (never stored, never trusted from the
 * browser), so adding or removing a song changes it at once.
 *
 * Counting rules, following the playlist rules of Phase 4.4:
 * - songs are counted once each across all of the listener's playlists: a playlist cannot hold the
 *   same song twice, and the same song in two playlists is still one song;
 * - an upload counts while it is published (a draft or withdrawn song is hidden from listeners);
 * - a Spotify or YouTube reference counts unless the service reported it unavailable.
 *
 * Pure and free of path aliases so tests can import it directly.
 */

export const PERSONAL_HERO_THRESHOLD = 20;

export type Personalization = {
  /** Distinct playable songs across the listener's playlists. */
  songs: number;
  threshold: number;
  eligible: boolean;
};

/** One playlist_songs row, with its upload as the listener can see it (null when hidden). */
export type PlaylistSongRow = {
  song_id: string | null;
  source: string;
  external_id: string | null;
  ext_unavailable: boolean;
  songs: { id: string } | null;
};

export function countPlaylistSongs(rows: readonly PlaylistSongRow[]): number {
  const keys = new Set<string>();
  for (const r of rows) {
    if (r.song_id) {
      if (r.songs) keys.add(`aqsh:${r.song_id}`);
    } else if (r.external_id && !r.ext_unavailable) {
      keys.add(`${r.source}:${r.external_id}`);
    }
  }
  return keys.size;
}

export function personalizationFor(songs: number): Personalization {
  return { songs, threshold: PERSONAL_HERO_THRESHOLD, eligible: songs >= PERSONAL_HERO_THRESHOLD };
}

/** Guests, new listeners and anything that went wrong: the default hero. */
export const DEFAULT_HERO: Personalization = personalizationFor(0);
