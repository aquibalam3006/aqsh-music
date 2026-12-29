import "server-only";
import { allowVisitor, coolDown, cooling, inTime, makeCache, retryAfter, secondsUntilPacificMidnight } from "./guard";
import type { ExternalTrack, SearchOutcome } from "./types";

/**
 * YouTube search (Phase 4.3) through the official YouTube Data API v3,
 * server-side only: the API key never reaches the browser.
 *
 * Searches music videos (category 10) that their owners allow to be embedded.
 * A new project may run 100 searches a day (quota resets at midnight Pacific
 * Time), so results are kept for six hours (within YouTube's 30-day limit for
 * stored API data) and identical searches share one request.
 *
 * Playback is YouTube's own embedded player, shown visibly on the page: never
 * audio alone, never in the background, never modified (YouTube API policies).
 *
 *   YOUTUBE_API_KEY      Google Cloud project with the YouTube Data API v3 enabled
 *   YOUTUBE_REGION       optional, two-letter region for results
 */

const API = (process.env.YOUTUBE_API_URL ?? "https://www.googleapis.com/youtube/v3").replace(/\/+$/, "");
const TIMEOUT_MS = 8000;
const LIMIT = 10;

const apiKey = () => process.env.YOUTUBE_API_KEY?.trim() || null;
export const youtubeConfigured = () => apiKey() !== null;
const region = () => (/^[A-Z]{2}$/.test(process.env.YOUTUBE_REGION?.trim() ?? "") ? process.env.YOUTUBE_REGION!.trim() : null);

type Thumb = { url: string; width?: number; height?: number };
type SearchItem = {
  id: { kind: string; videoId?: string };
  snippet: { title: string; channelId: string; channelTitle: string; publishedAt: string; liveBroadcastContent?: string; thumbnails: Record<string, Thumb> };
};

/** The Data API returns titles HTML-escaped ("Rock &amp; Roll"). */
const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", "#39": "'", nbsp: " " };
export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (m, code: string) => {
    const lower = code.toLowerCase();
    if (lower in ENTITIES) return ENTITIES[lower];
    if (lower.startsWith("#x")) return String.fromCodePoint(parseInt(lower.slice(2), 16));
    if (lower.startsWith("#")) return String.fromCodePoint(parseInt(lower.slice(1), 10));
    return m;
  });
}

function toTrack(item: SearchItem): ExternalTrack | null {
  const id = item.id.videoId;
  if (!id || !/^[A-Za-z0-9_-]{11}$/.test(id)) return null;
  const s = item.snippet;
  const thumb = s.thumbnails.high ?? s.thumbnails.medium ?? s.thumbnails.default ?? null;
  return {
    source: "youtube",
    id,
    title: decodeEntities(s.title),
    artists: [{ name: decodeEntities(s.channelTitle), url: `https://www.youtube.com/channel/${encodeURIComponent(s.channelId)}` }],
    album: null,
    artwork: thumb ? { url: thumb.url, width: thumb.width ?? null, height: thumb.height ?? null } : null,
    durationMs: null,
    explicit: null,
    playable: true,
    publishedAt: s.publishedAt ?? null,
    url: `https://www.youtube.com/watch?v=${id}`,
  };
}

/** Google API errors: { error: { code, message, errors: [{ reason }] } }. */
function reasons(body: string): string[] {
  try {
    const data = JSON.parse(body) as { error?: { errors?: { reason?: string }[]; status?: string } };
    return [...(data.error?.errors ?? []).map((e) => e.reason ?? ""), data.error?.status ?? ""].filter(Boolean);
  } catch {
    return [];
  }
}

async function searchUpstream(q: string, key: string, limit = LIMIT): Promise<SearchOutcome> {
  const params = new URLSearchParams({
    part: "snippet",
    q,
    type: "video",
    videoCategoryId: "10",
    videoEmbeddable: "true",
    safeSearch: "moderate",
    maxResults: String(limit),
    key,
  });
  const r = region();
  if (r) params.set("regionCode", r);
  const res = await fetch(`${API}/search?${params}`, { cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS) });
  const text = await res.text();
  if (res.ok) {
    const data = JSON.parse(text) as { items?: SearchItem[] };
    const tracks = (data.items ?? []).filter((i) => i.snippet?.liveBroadcastContent !== "upcoming").map(toTrack).filter((t): t is ExternalTrack => !!t);
    for (const i of data.items ?? []) if (i.id.videoId) keep(i.id.videoId, i.snippet);
    return { status: "ok", tracks, cached: false };
  }
  const why = reasons(text);
  const log = `search ${res.status} ${why.join(",")}`;
  if (why.some((r) => /quotaExceeded|dailyLimitExceeded/i.test(r))) {
    const seconds = secondsUntilPacificMidnight();
    const message = `YouTube search has reached its daily limit. It resets ${inTime(seconds)}.`;
    coolDown("youtube", seconds, "quota", message);
    console.error("[youtube]", log);
    return { status: "error", kind: "quota", message, retryAfterSeconds: seconds };
  }
  if (res.status === 429 || why.some((r) => /rateLimitExceeded|userRateLimitExceeded|RESOURCE_EXHAUSTED/i.test(r))) {
    const seconds = retryAfter(res.headers.get("retry-after"), 60);
    const message = `YouTube is busy. Try again ${inTime(seconds)}.`;
    coolDown("youtube", seconds, "rate-limited", message);
    console.error("[youtube]", log);
    return { status: "error", kind: "rate-limited", message, retryAfterSeconds: seconds };
  }
  // Never log the URL: it carries the key.
  console.error("[youtube]", log);
  if (why.some((r) => /keyInvalid|keyExpired|accessNotConfigured|forbidden|API_KEY_INVALID|PERMISSION_DENIED/i.test(r)) || res.status === 400 || res.status === 403) {
    return { status: "error", kind: "unavailable", message: "YouTube search isn't set up correctly on this site." };
  }
  return { status: "error", kind: "unavailable", message: "YouTube search isn't available right now. Try again in a little while." };
}

/** Videos seen in searches, so asking what follows one needs no further request. */
const known = new Map<string, VideoDetails>();
function keep(id: string, s: SearchItem["snippet"]) {
  known.delete(id);
  known.set(id, { id, title: decodeEntities(s.title), channel: decodeEntities(s.channelTitle), channelId: s.channelId, music: true, artwork: null, durationMs: null, embeddable: true });
  while (known.size > 2000) known.delete(known.keys().next().value as string);
}
export const knownVideo = (id: string): VideoDetails | null => known.get(id) ?? null;

const remember = makeCache(6 * 60 * 60 * 1000);

/** Search YouTube music videos. Never throws: problems come back as an error outcome. */
export async function searchYouTube(q: string, visitor: string): Promise<SearchOutcome> {
  const key = apiKey();
  if (!key) return { status: "error", kind: "not-configured", message: "YouTube search isn't set up on this site yet." };
  return remember(`${region() ?? ""}:${q.toLowerCase()}`, async () => {
    const cool = cooling("youtube");
    if (cool) return cool;
    const wait = allowVisitor(`youtube:${visitor}`);
    if (wait) return { status: "error", kind: "rate-limited", message: `You've searched a lot just now. Try again ${inTime(wait)}.`, retryAfterSeconds: wait };
    try {
      return await searchUpstream(q, key);
    } catch (error) {
      console.error("[youtube]", error instanceof Error ? `${error.name}: ${error.message.replace(key, "<key>")}` : "request failed");
      return { status: "error", kind: "unavailable", message: "Couldn't reach YouTube. Try again in a little while." };
    }
  });
}

/** Fresh details for stored YouTube references (Phase 4.4), from videos.list: 1 quota unit per 50 videos. */
export type VideoDetails = { id: string; title: string; channel: string; channelId: string | null; /** In YouTube's music category. */ music: boolean; artwork: string | null; durationMs: number | null; embeddable: boolean };

/** ISO 8601 durations as YouTube gives them ("PT3M21S"). */
export function parseIsoDuration(s: string | undefined): number | null {
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(s ?? "");
  if (!m) return null;
  const [d, h, min, sec] = m.slice(1).map((v) => Number(v ?? 0));
  return (((d * 24 + h) * 60 + min) * 60 + sec) * 1000;
}

/**
 * Look videos up by id. Returns a map of the videos YouTube still has (a
 * missing id was deleted or made private), or null when YouTube can't be
 * asked (no key, cooling down, or an error): callers then keep what they know.
 */
export async function lookupYouTubeVideos(ids: string[]): Promise<Map<string, VideoDetails> | null> {
  const key = apiKey();
  const wanted = [...new Set(ids.filter((id) => /^[A-Za-z0-9_-]{11}$/.test(id)))].slice(0, 50);
  if (!key || wanted.length === 0 || cooling("youtube")) return null;
  try {
    const params = new URLSearchParams({ part: "snippet,contentDetails,status", id: wanted.join(","), maxResults: "50", key });
    const res = await fetch(`${API}/videos?${params}`, { cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS) });
    const text = await res.text();
    if (!res.ok) {
      const why = reasons(text);
      if (why.some((r) => /quotaExceeded|dailyLimitExceeded/i.test(r))) {
        const seconds = secondsUntilPacificMidnight();
        coolDown("youtube", seconds, "quota", `YouTube has reached its daily limit. It resets ${inTime(seconds)}.`);
      } else if (res.status === 429 || why.some((r) => /rateLimitExceeded/i.test(r))) {
        const seconds = retryAfter(res.headers.get("retry-after"), 60);
        coolDown("youtube", seconds, "rate-limited", `YouTube is busy. Try again ${inTime(seconds)}.`);
      }
      console.error("[youtube] videos", res.status, why.join(","));
      return null;
    }
    type Video = {
      id: string;
      snippet?: { title?: string; channelTitle?: string; channelId?: string; categoryId?: string; thumbnails?: Record<string, Thumb> };
      contentDetails?: { duration?: string };
      status?: { embeddable?: boolean; privacyStatus?: string };
    };
    const data = JSON.parse(text) as { items?: Video[] };
    const found = new Map<string, VideoDetails>();
    for (const v of data.items ?? []) {
      const t = v.snippet?.thumbnails;
      const thumb = t?.high ?? t?.medium ?? t?.default ?? null;
      found.set(v.id, {
        id: v.id,
        title: decodeEntities(v.snippet?.title ?? "") || "YouTube video",
        channel: decodeEntities(v.snippet?.channelTitle ?? ""),
        channelId: v.snippet?.channelId ?? null,
        music: v.snippet?.categoryId === "10",
        artwork: thumb?.url ?? null,
        durationMs: parseIsoDuration(v.contentDetails?.duration),
        embeddable: v.status?.embeddable !== false && v.status?.privacyStatus !== "private",
      });
    }
    return found;
  } catch (error) {
    console.error("[youtube] videos", error instanceof Error ? `${error.name}: ${error.message.replace(key, "<key>")}` : "request failed");
    return null;
  }
}

/** Searches a day that finding related songs may use, of the 100 there are: the rest stay for listeners' own searches. */
const RELATED_A_DAY = 40;
let relatedSearches: number[] = [];
const rememberArtist = makeCache(24 * 60 * 60 * 1000);

/** Ids of an artist's videos: one search, of up to 50 results, a day per artist. Empty when there is none to spare. */
export async function relatedVideoIds(artist: string, visitor: string): Promise<string[]> {
  const key = apiKey();
  if (!key) return [];
  const none = (message: string): SearchOutcome => ({ status: "error", kind: "unavailable", message });
  const found = await rememberArtist(`${region() ?? ""}:${artist.toLowerCase()}`, async () => {
    const day = Date.now() - 24 * 60 * 60 * 1000;
    relatedSearches = relatedSearches.filter((t) => t > day);
    if (cooling("youtube") || relatedSearches.length >= RELATED_A_DAY || allowVisitor(`youtube-related:${visitor}`)) return none("No search to spare.");
    relatedSearches.push(Date.now());
    try {
      return await searchUpstream(`${artist} songs`, key, 50);
    } catch (error) {
      console.error("[youtube] related", error instanceof Error ? error.name : "request failed");
      return none("Couldn't reach YouTube.");
    }
  });
  return found.status === "ok" ? found.tracks.map((t) => t.id) : [];
}

/** Ids of a channel's newest videos, from its uploads playlist: 1 quota unit, not a search. */
export async function channelVideoIds(channelId: string): Promise<string[]> {
  const key = apiKey();
  if (!key || !/^UC[A-Za-z0-9_-]{22}$/.test(channelId) || cooling("youtube")) return [];
  try {
    const params = new URLSearchParams({ part: "contentDetails", playlistId: `UU${channelId.slice(2)}`, maxResults: "50", key });
    const res = await fetch(`${API}/playlistItems?${params}`, { cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS) });
    const text = await res.text();
    if (!res.ok) {
      console.error("[youtube] channel", res.status, reasons(text).join(","));
      return [];
    }
    const data = JSON.parse(text) as { items?: { contentDetails?: { videoId?: string } }[] };
    return (data.items ?? []).flatMap((i) => i.contentDetails?.videoId ?? []);
  } catch (error) {
    console.error("[youtube] channel", error instanceof Error ? error.name : "request failed");
    return [];
  }
}
