import type { NextRequest } from "next/server";
import type { PlayerTrack } from "@/components/player/queue";
import { getListener } from "@/server/accounts";
import { searchSpotify, spotifyConfigured } from "@/server/external/spotify";
import { normaliseQuery, toQueueTrack } from "@/server/external/types";
import { searchPublishedSongs } from "@/server/music/catalogue";
import { toPlayerTrack } from "@/server/music/player-tracks";

/*
 * Suggestions while a search is being typed:
 *
 *   GET /api/me/suggest?q=alfa → { artists, tracks }
 *
 * The site's own songs first, then Spotify's; those whose title or artist has the typed letters
 * come before the rest. A source that can't answer is left out: these are only suggestions.
 */

export type Suggestions = { artists: string[]; tracks: PlayerTrack[] };

const headers = { "Cache-Control": "private, no-store" };

export async function GET(request: NextRequest) {
  const q = normaliseQuery(request.nextUrl.searchParams.get("q"));
  const none: Suggestions = { artists: [], tracks: [] };
  if (!q || q.length < 2) return Response.json(none, { headers });
  try {
    const listener = await getListener();
    if (!listener) return Response.json(none, { status: 401, headers });
    const [own, spotify] = await Promise.all([
      searchPublishedSongs(q, 4)
        .then((songs) => songs.filter((s) => s.hasAudio).map(toPlayerTrack))
        .catch((error) => (console.error("[me/suggest]", error), [])),
      spotifyConfigured() ? searchSpotify(q, listener.id, true) : null,
    ]);
    const found = spotify?.status === "ok" ? spotify.tracks.filter((t) => t.playable) : [];
    // A word that starts with what was typed.
    const typed = q.toLowerCase();
    const has = (s: string) => ` ${s.toLowerCase()}`.includes(` ${typed}`);
    const near = (t: (typeof found)[number]) => (has(t.title) ? 0 : t.artists.some((a) => has(a.name)) ? 1 : 2);
    const artists = [...new Set(found.flatMap((t) => t.artists.map((a) => a.name)).filter(has))].slice(0, 2);
    const tracks = [...own, ...found.sort((a, b) => near(a) - near(b)).map(toQueueTrack)].slice(0, 7);
    return Response.json({ artists, tracks } satisfies Suggestions, { headers });
  } catch (error) {
    console.error("[me/suggest]", error);
    return Response.json(none, { status: 503, headers });
  }
}
