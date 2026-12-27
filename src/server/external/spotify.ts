import "server-only";
import { allowVisitor, coolDown, cooling, inTime, makeCache, retryAfter } from "./guard";
import { baseTitle } from "@/lib/titles";
import type { ExternalTrack, SearchOutcome } from "./types";

/**
 * Spotify catalogue search (Phase 4.3), server-side only.
 *
 * Uses the Web API's Client Credentials flow: the app's own token, no
 * listener sign-in, which is what catalogue search needs. The client secret
 * and the token never leave this module. Since February 2026 a search returns
 * at most 10 tracks.
 *
 * Playback is not done here: the page shows Spotify's official Embed player,
 * which decides what can be heard (a preview, or the full song for someone
 * signed in to Spotify in that browser).
 *
 *   SPOTIFY_CLIENT_ID, SPOTIFY_CLIENT_SECRET   from developer.spotify.com/dashboard
 *   SPOTIFY_MARKET                             country for availability (default US)
 */

const ACCOUNTS = (process.env.SPOTIFY_ACCOUNTS_URL ?? "https://accounts.spotify.com").replace(/\/+$/, "");
const API = (process.env.SPOTIFY_API_URL ?? "https://api.spotify.com").replace(/\/+$/, "");
const TIMEOUT_MS = 8000;
const LIMIT = 10;

const creds = () => {
  const id = process.env.SPOTIFY_CLIENT_ID?.trim();
  const secret = process.env.SPOTIFY_CLIENT_SECRET?.trim();
  return id && secret ? { id, secret } : null;
};
export const spotifyConfigured = () => creds() !== null;
const market = () => (/^[A-Z]{2}$/.test(process.env.SPOTIFY_MARKET?.trim() ?? "") ? process.env.SPOTIFY_MARKET!.trim() : "US");

let token: { value: string; expires: number } | null = null;
let tokenRequest: Promise<string> | null = null;

class SpotifyError extends Error {
  constructor(
    readonly outcome: SearchOutcome & { status: "error" },
    detail: string,
  ) {
    super(detail);
  }
}

const unavailable = (detail: string) =>
  new SpotifyError({ status: "error", kind: "unavailable", message: "Spotify search isn't available right now. Try again in a little while." }, detail);

function rateLimited(res: Response, body: string): SpotifyError {
  const quota = /QUOTA_EXCEEDED/.test(body);
  const seconds = retryAfter(res.headers.get("retry-after"), quota ? 3600 : 30);
  const message = quota
    ? `Spotify search has reached its limit for now. Try again ${inTime(seconds)}.`
    : `Spotify is busy. Try again ${inTime(seconds)}.`;
  coolDown("spotify", seconds, quota ? "quota" : "rate-limited", message);
  return new SpotifyError({ status: "error", kind: quota ? "quota" : "rate-limited", message, retryAfterSeconds: seconds }, `429 ${body.slice(0, 200)}`);
}

async function getToken(fresh = false): Promise<string> {
  if (!fresh && token && token.expires > Date.now() + 60_000) return token.value;
  tokenRequest ??= (async () => {
    const c = creds()!;
    const res = await fetch(`${ACCOUNTS}/api/token`, {
      method: "POST",
      headers: {
        Authorization: `Basic ${Buffer.from(`${c.id}:${c.secret}`).toString("base64")}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: "grant_type=client_credentials",
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const text = await res.text();
    if (res.status === 429) throw rateLimited(res, text);
    if (res.status === 400 || res.status === 401) {
      throw new SpotifyError(
        { status: "error", kind: "unavailable", message: "Spotify search isn't set up correctly on this site." },
        `token ${res.status}: ${text.slice(0, 200)}`,
      );
    }
    if (!res.ok) throw unavailable(`token ${res.status}`);
    const data = JSON.parse(text) as { access_token: string; expires_in: number };
    token = { value: data.access_token, expires: Date.now() + data.expires_in * 1000 };
    return token.value;
  })().finally(() => (tokenRequest = null));
  return tokenRequest;
}

type SpotifyImage = { url: string; width: number | null; height: number | null };
type SpotifyTrack = {
  id: string;
  name: string;
  duration_ms: number;
  explicit: boolean;
  is_playable?: boolean;
  external_urls: { spotify?: string };
  artists: { id?: string; name: string; external_urls?: { spotify?: string } }[];
  album: { id?: string; name: string; release_date?: string; images: SpotifyImage[]; external_urls?: { spotify?: string } };
};

/** The smallest image at least 300 px wide (Spotify lists them largest first), else the largest. */
function pickImage(images: SpotifyImage[]): SpotifyImage | null {
  const sorted = [...images].sort((a, b) => (a.width ?? 0) - (b.width ?? 0));
  return sorted.find((i) => (i.width ?? 0) >= 300) ?? sorted.at(-1) ?? null;
}

function toTrack(t: SpotifyTrack): ExternalTrack {
  const image = pickImage(t.album.images ?? []);
  return {
    source: "spotify",
    id: t.id,
    title: t.name,
    artists: t.artists.map((a) => ({ name: a.name, url: a.external_urls?.spotify ?? null })),
    album: { name: t.album.name, url: t.album.external_urls?.spotify ?? null, releaseDate: t.album.release_date ?? null },
    artwork: image ? { url: image.url, width: image.width, height: image.height } : null,
    durationMs: t.duration_ms ?? null,
    explicit: t.explicit ?? null,
    playable: t.is_playable !== false,
    publishedAt: null,
    url: t.external_urls.spotify ?? `https://open.spotify.com/track/${t.id}`,
  };
}

/** One GET to the Web API, with the app's token. Throws a SpotifyError when it can't be answered. */
async function get<T>(path: string, params: Record<string, string>): Promise<T> {
  const url = `${API}/v1/${path}?${new URLSearchParams({ ...params, market: market() })}`;
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${await getToken(attempt > 0)}` },
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const text = await res.text();
    if (res.status === 401 && attempt === 0) continue; // token expired early: get a new one once
    if (res.status === 429) throw rateLimited(res, text);
    if (res.status === 403) {
      // Development Mode apps need a Premium owner (since Feb 2026), among other account limits.
      throw new SpotifyError(
        { status: "error", kind: "unavailable", message: "Spotify refused the search. The site's Spotify app may need attention." },
        `search 403: ${text.slice(0, 300)}`,
      );
    }
    if (!res.ok) throw unavailable(`${path.split("/")[0]} ${res.status}: ${text.slice(0, 200)}`);
    return JSON.parse(text) as T;
  }
  throw unavailable("401 twice");
}

async function searchTracks(q: string, offset = 0): Promise<SpotifyTrack[]> {
  const data = await get<{ tracks?: { items?: (SpotifyTrack | null)[] } }>("search", { q, type: "track", limit: String(LIMIT), ...(offset ? { offset: String(offset) } : {}) });
  return (data.tracks?.items ?? []).filter((t): t is SpotifyTrack => !!t && typeof t.id === "string");
}

const remember = makeCache(60 * 60 * 1000);

/** Runs an upstream request inside the guards. Never throws: problems come back as an error outcome. */
async function guarded(visitor: string, limit: number | undefined, load: () => Promise<ExternalTrack[]>): Promise<SearchOutcome> {
  const cool = cooling("spotify");
  if (cool) return cool;
  const wait = allowVisitor(visitor, limit);
  if (wait) return { status: "error", kind: "rate-limited", message: `You've searched a lot just now. Try again ${inTime(wait)}.`, retryAfterSeconds: wait };
  try {
    return { status: "ok", tracks: await load(), cached: false };
  } catch (error) {
    if (error instanceof SpotifyError) {
      console.error("[spotify]", error.message);
      return error.outcome;
    }
    console.error("[spotify]", error instanceof Error ? `${error.name}: ${error.message}` : error);
    return { status: "error", kind: "unavailable", message: "Couldn't reach Spotify. Try again in a little while." };
  }
}

/** Suggestions while typing and related songs have allowances of their own, so they never use up the searches. */
const SUGGEST_LIMIT = 60;
const RELATED_LIMIT = 30;

/** Search Spotify for tracks. `typing`: suggestions for a search still being typed (the same cache, a separate allowance). */
export async function searchSpotify(q: string, visitor: string, typing = false): Promise<SearchOutcome> {
  if (!spotifyConfigured()) return { status: "error", kind: "not-configured", message: "Spotify search isn't set up on this site yet." };
  return remember(`${market()}:${q.toLowerCase()}`, () =>
    guarded(`spotify${typing ? "-typing" : ""}:${visitor}`, typing ? SUGGEST_LIMIT : undefined, async () => (await searchTracks(q)).map(toTrack)),
  );
}

const rememberRelated = makeCache(60 * 60 * 1000);

/**
 * Songs to play after this one: more by its artists, and the rest of its album or film, taken in
 * turns. Spotify's own recommendations and related artists are closed to apps like this one (403
 * and 404, December 2026), so this works from what the song itself says. `page`: further along the
 * same artists' songs, for a queue that has already had the first ones.
 */
export async function relatedOnSpotify(id: string, page: number, visitor: string): Promise<SearchOutcome> {
  if (!spotifyConfigured()) return { status: "error", kind: "not-configured", message: "Spotify search isn't set up on this site yet." };
  return rememberRelated(`${market()}:${id}:${page}`, () =>
    guarded(`spotify-related:${visitor}`, RELATED_LIMIT, async () => {
      const seed = await get<SpotifyTrack>(`tracks/${id}`, {});
      // One list failing leaves the others.
      const orEmpty = (p: Promise<SpotifyTrack[]>) => p.catch((e: unknown) => (console.error("[spotify] related", e instanceof Error ? e.message : e), []));
      const byArtist = seed.artists.slice(0, 3).map((a) =>
        orEmpty(searchTracks(`artist:"${a.name.replace(/"/g, "")}"`, page * LIMIT).then((all) => all.filter((t) => t.artists.some((b) => b.id === a.id)))),
      );
      const album = page === 0 && seed.album.id
        ? orEmpty(get<{ items?: SpotifyTrack[] }>(`albums/${seed.album.id}/tracks`, { limit: "20" }).then((d) => (d.items ?? []).map((t) => ({ ...t, album: seed.album }))))
        : Promise.resolve([]);
      const [first = [], ...others] = await Promise.all(byArtist);
      return takeTurns([first, await album, ...others], seed).map(toTrack);
    }),
  );
}

/** Songs by an artist of exactly this name: what follows an upload once the site's own songs are through. */
export async function artistOnSpotify(name: string, title: string, visitor: string): Promise<SearchOutcome> {
  if (!spotifyConfigured()) return { status: "error", kind: "not-configured", message: "Spotify search isn't set up on this site yet." };
  const same = (s: string) => s.toLowerCase() === name.toLowerCase();
  return rememberRelated(`${market()}:artist:${name.toLowerCase()}:${baseTitle(title)}`, () =>
    guarded(`spotify-related:${visitor}`, RELATED_LIMIT, async () => {
      const found = await searchTracks(`artist:"${name.replace(/"/g, "")}"`);
      return takeTurns([found.filter((t) => t.artists.some((a) => same(a.name)))], { name: title }).map(toTrack);
    }),
  );
}

/** One from each list in turn, leaving out the seed, repeats, and other versions of the same song. */
function takeTurns(lists: SpotifyTrack[][], seed: { name: string }): SpotifyTrack[] {
  const seen = new Set([baseTitle(seed.name)]);
  const out: SpotifyTrack[] = [];
  for (let i = 0; i < Math.max(0, ...lists.map((l) => l.length)); i++) {
    for (const t of lists.map((l) => l[i])) {
      if (!t || t.is_playable === false || seen.has(baseTitle(t.name))) continue;
      seen.add(baseTitle(t.name));
      out.push(t);
    }
  }
  return out.slice(0, 20);
}
