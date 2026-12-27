/**
 * External music references in playlists (Phase 4.4): a Spotify track or a
 * YouTube video, identified by the source's own id, with a small display
 * snapshot. The same rules as the database's check constraints, so a bad
 * reference is refused with a clear message before it gets there.
 */

import type { PlayerTrack } from "@/components/player/queue";

export type ExternalRefSource = "spotify" | "youtube";

export type ExternalRef = {
  source: ExternalRefSource;
  externalId: string;
  title: string;
  artist: string | null;
  album: string | null;
  artwork: string | null;
  durationMs: number | null;
  explicit: boolean | null;
};

const ID: Record<ExternalRefSource, RegExp> = {
  spotify: /^[0-9A-Za-z]{22}$/,
  youtube: /^[0-9A-Za-z_-]{11}$/,
};

/** Artwork only from the sources' own image servers (the database checks the same). */
const ARTWORK = /^https:\/\/(i\.scdn\.co|mosaic\.scdn\.co|image-cdn-[a-z0-9-]+\.spotifycdn\.com|i\.ytimg\.com|i[0-9]\.ytimg\.com)\/[^\s"'<>]+$/;

/** Spotify and YouTube songs saved with the heart are kept in this playlist, made the first time one is saved. */
export const LIKED_PLAYLIST = "Liked songs";
/** One key per external song, for the hearts. */
export const externalKey = (source: ExternalRefSource, id: string) => `${source}:${id}`;

export const isExternalSource = (v: unknown): v is ExternalRefSource => v === "spotify" || v === "youtube";
export const isExternalId = (source: ExternalRefSource, id: unknown): id is string => typeof id === "string" && ID[source].test(id);

/** An external song as the player's queue holds it. */
export function externalTrack(ref: ExternalRef): PlayerTrack {
  return {
    id: externalKey(ref.source, ref.externalId),
    title: ref.title,
    artist: ref.artist ?? "",
    album: ref.album,
    artworkUrl: ref.artwork,
    durationMs: ref.durationMs,
    explicit: !!ref.explicit,
    external: { source: ref.source, externalId: ref.externalId },
  };
}

export type SongFields = Record<string, string>;
export type ExternalFields = SongFields & { source: ExternalRefSource; externalId: string };

/** What the save, playlist and listen requests need to know about an external song. */
export const externalFields = (track: PlayerTrack & { external: NonNullable<PlayerTrack["external"]> }): ExternalFields => ({
  source: track.external.source,
  externalId: track.external.externalId,
  title: track.title,
  artist: track.artist,
  album: track.album ?? "",
  artwork: track.artworkUrl ?? "",
  durationMs: track.durationMs ? String(track.durationMs) : "",
  explicit: String(!!track.explicit),
});
export const isExternalTrack = (track: PlayerTrack): track is PlayerTrack & { external: NonNullable<PlayerTrack["external"]> } => !!track.external;

/** The page on the source's own site. Built from the id, never taken from input. */
export function externalUrl(source: ExternalRefSource, id: string): string {
  return source === "spotify" ? `https://open.spotify.com/track/${id}` : `https://www.youtube.com/watch?v=${id}`;
}

const text = (v: unknown, max: number): string | null => {
  const s = String(v ?? "")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return s ? s.slice(0, max) : null;
};

/** Check posted fields; returns the reference or an error message. */
export function checkExternalRef(input: Record<string, unknown>): ExternalRef | { error: string } {
  const source = input.source;
  if (!isExternalSource(source)) return { error: "Only Spotify tracks and YouTube videos can be added." };
  const externalId = String(input.externalId ?? "");
  if (!isExternalId(source, externalId)) return { error: "That isn't a valid Spotify or YouTube reference." };
  const title = text(input.title, 300);
  if (!title) return { error: "That song has no title." };
  const artworkRaw = String(input.artwork ?? "").trim();
  const duration = Number(input.durationMs);
  return {
    source,
    externalId,
    title,
    artist: text(input.artist, 300),
    album: source === "spotify" ? text(input.album, 300) : null,
    artwork: artworkRaw.length <= 500 && ARTWORK.test(artworkRaw) ? artworkRaw : null,
    durationMs: Number.isInteger(duration) && duration > 0 && duration <= 86_400_000 ? duration : null,
    explicit: input.explicit === "true" ? true : input.explicit === "false" ? false : null,
  };
}
