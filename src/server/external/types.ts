import { externalTrack } from "@/lib/external-ref";
import type { PlayerTrack } from "@/components/player/queue";

/**
 * External music discovery (Phase 4.3): shapes shared by the Spotify and
 * YouTube clients and the /discover page. Only metadata and official links
 * leave the server; no credentials or tokens are ever part of these.
 */

export type ExternalSource = "spotify" | "youtube";

export type ExternalTrack = {
  source: ExternalSource;
  /** The source's own id (Spotify track id, YouTube video id). */
  id: string;
  title: string;
  /** Spotify: the track's artists. YouTube: the channel that uploaded the video. */
  artists: { name: string; url: string | null }[];
  /** Spotify only. */
  album: { name: string; url: string | null; releaseDate: string | null } | null;
  artwork: { url: string; width: number | null; height: number | null } | null;
  durationMs: number | null;
  explicit: boolean | null;
  /** Spotify: false when the track can't be played in the configured market. */
  playable: boolean;
  /** YouTube: when the video was published. */
  publishedAt: string | null;
  /** The page on the source's own site / app. */
  url: string;
};

export type SearchErrorKind =
  /** The keys for this source aren't set. */
  | "not-configured"
  /** The source asked us to slow down (HTTP 429), or this visitor searched too often. */
  | "rate-limited"
  /** The daily allowance is used up (YouTube quota, Spotify QUOTA_EXCEEDED). */
  | "quota"
  /** Keys refused, network down, timeout, or the source failed. */
  | "unavailable";

export type SearchOutcome =
  | { status: "ok"; tracks: ExternalTrack[]; cached: boolean }
  | { status: "error"; kind: SearchErrorKind; message: string; retryAfterSeconds?: number };

/** A search result as the player's queue holds it. */
export function toQueueTrack(t: ExternalTrack): PlayerTrack {
  return externalTrack({
    source: t.source,
    externalId: t.id,
    title: t.title,
    artist: t.artists.map((a) => a.name).join(", "),
    album: t.album?.name ?? null,
    artwork: t.artwork?.url ?? null,
    durationMs: t.durationMs,
    explicit: t.explicit,
  });
}

export const QUERY_MAX = 100;

/** Trimmed, whitespace collapsed; null when empty or too long. */
export function normaliseQuery(raw: unknown): string | null {
  const q = String(raw ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  if (!q || q.length > QUERY_MAX) return null;
  return q;
}
