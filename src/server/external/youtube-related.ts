import "server-only";
import { baseTitle, normalTitle, videoSegments } from "@/lib/titles";
import { makeCache } from "./guard";
import { relatedOnSpotify, searchSpotify } from "./spotify";
import type { ExternalTrack, SearchOutcome } from "./types";
import { channelVideoIds, knownVideo, lookupYouTubeVideos, relatedVideoIds, type VideoDetails } from "./youtube";

/**
 * Songs to play after a YouTube song. YouTube has no "related videos" for sites (removed in 2023)
 * and allows few searches a day, so:
 *
 *   1. Spotify's search says whose song the video is (it costs no YouTube allowance);
 *   2. one YouTube search finds that artist's videos, kept for a day for everyone;
 *   3. without an artist or a search to spare: the channel's own music videos (1 unit, not a search);
 *   4. if YouTube has nothing at all: the artist's songs on Spotify.
 *
 * The artist's own channels come first; other channels' videos only fill up a short list.
 * Other versions of the same song, jukeboxes, trailers and Shorts are left out.
 */

const MIN_MS = 90_000;
const MAX_MS = 10 * 60_000;
const MAX_TRACKS = 30;
/** With this many songs from the artist's own channels, nobody else's are needed. */
const ENOUGH = 8;

type Match = { track: ExternalTrack; artist: string };

const has = (text: string, part: string) => part !== "" && ` ${text} `.includes(` ${part} `);

/** The song a video is of, going by its title and channel. */
async function identify(video: VideoDetails, visitor: string): Promise<Match | null> {
  const title = normalTitle(video.title);
  const where = `${title} ${normalTitle(video.channel)}`;
  const squeezed = where.replace(/ /g, ""); // "AlanWalkerVEVO"
  const segments = videoSegments(video.title);
  const queries = [segments.slice(0, 2).join(" "), `${segments[0] ?? ""} ${normalTitle(video.channel)}`, segments[0] ?? ""];
  for (const q of new Set(queries.map((s) => s.trim().slice(0, 100)).filter(Boolean))) {
    const found = await searchSpotify(q, visitor, true);
    if (found.status !== "ok") return null;
    const same = found.tracks.filter((t) => has(title, normalTitle(baseTitle(t.title))));
    for (const track of same) {
      const named = track.artists.find((a) => {
        const name = normalTitle(a.name);
        // A short name must stand on its own; a longer one may be run together with other words.
        return has(where, name) || (name.length > 5 && squeezed.includes(name.replace(/ /g, "")));
      });
      if (named) return { track, artist: named.name };
    }
    // Film songs on a label's channel often don't name the singer: then the film (the album) has to be in the title.
    const exact = same.find((t) => {
      const album = normalTitle(baseTitle(t.album?.name ?? ""));
      return normalTitle(baseTitle(t.title)) === segments[0] || (album !== normalTitle(baseTitle(t.title)) && has(title, album));
    });
    if (exact?.artists[0]) return { track: exact, artist: exact.artists[0].name };
  }
  return null;
}

function toTrack(v: VideoDetails): ExternalTrack {
  return {
    source: "youtube",
    id: v.id,
    title: v.title,
    artists: [{ name: v.channel, url: v.channelId ? `https://www.youtube.com/channel/${encodeURIComponent(v.channelId)}` : null }],
    album: null,
    artwork: v.artwork ? { url: v.artwork, width: null, height: null } : null,
    durationMs: v.durationMs,
    explicit: null,
    playable: true,
    publishedAt: null,
    url: `https://www.youtube.com/watch?v=${v.id}`,
  };
}

/** Which of these videos are single songs, each once, and not the seed. */
async function songsAmong(ids: string[], seed: VideoDetails, match: Match | null): Promise<ExternalTrack[]> {
  const details = await lookupYouTubeVideos(ids.filter((id) => id !== seed.id));
  if (!details) return [];
  const artists = match ? match.track.artists.map((a) => a.name) : [];
  const songOf = (v: VideoDetails) => videoSegments(v.title, [...artists, v.channel])[0] ?? normalTitle(v.title);
  const seen = new Set([songOf(seed)]);
  const seedSong = match ? normalTitle(baseTitle(match.track.title)) : songOf(seed);
  const own: ExternalTrack[] = [];
  const others: ExternalTrack[] = [];
  const artist = match ? normalTitle(match.artist) : "";
  // "Sanam", "Sanam - Topic", "SanamVEVO", but not "Sanam Fan Songs".
  const isOwn = (channel: string) => normalTitle(channel).replace(/ ?(topic|vevo|official|music)$/, "").replace(/ /g, "") === artist.replace(/ /g, "");
  for (const id of ids) {
    const v = details.get(id);
    if (!v || !v.embeddable || !v.music || v.durationMs === null || v.durationMs < MIN_MS || v.durationMs > MAX_MS) continue;
    const song = songOf(v);
    if (seen.has(song) || has(normalTitle(v.title), seedSong)) continue;
    // Covers and remixes "in the style of" somebody aren't theirs.
    const theirs = !artist || isOwn(v.channel);
    if (!theirs && (!has(normalTitle(v.title), artist) || /\b(style|cover|remix|mashup|karaoke)\b/i.test(v.title))) continue;
    seen.add(song);
    (theirs ? own : others).push(toTrack(v));
  }
  return (own.length >= ENOUGH ? own : [...own, ...others]).slice(0, MAX_TRACKS);
}

const remember = makeCache(60 * 60 * 1000);

/** `page`: 0 for the first songs; later ones come from the channel, for a queue that has had the artist's. */
export async function relatedOnYouTube(id: string, page: number, visitor: string): Promise<SearchOutcome> {
  const nothing: SearchOutcome = { status: "error", kind: "unavailable", message: "No related songs right now." };
  const found = await remember(`${id}:${Math.min(page, 1)}`, async () => {
    const seed = knownVideo(id) ?? (await lookupYouTubeVideos([id]))?.get(id);
    if (!seed) return nothing;
    const match = await identify(seed, visitor);
    let tracks: ExternalTrack[] = [];
    if (match && page === 0) tracks = await songsAmong(await relatedVideoIds(match.artist, visitor), seed, match);
    if (tracks.length === 0 && seed.channelId) tracks = await songsAmong(await channelVideoIds(seed.channelId), seed, match);
    // A label's channel may have nothing newer by this artist: its other music is still better than silence.
    if (tracks.length === 0 && seed.channelId) tracks = await songsAmong(await channelVideoIds(seed.channelId), seed, null);
    return tracks.length > 0 ? { status: "ok", tracks, cached: false } : nothing;
  });
  if (found.status === "ok") return found;
  // Outside the cache: YouTube may be back sooner than that.
  const seed = knownVideo(id);
  const match = seed && (await identify(seed, visitor));
  return match ? relatedOnSpotify(match.track.id, page, visitor) : found;
}
