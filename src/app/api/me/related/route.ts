import type { NextRequest } from "next/server";
import type { PlayerTrack } from "@/components/player/queue";
import { isExternalId } from "@/lib/external-ref";
import { isUuid } from "@/lib/profile-validation";
import { getListener } from "@/server/accounts";
import { artistOnSpotify, relatedOnSpotify } from "@/server/external/spotify";
import { relatedOnYouTube } from "@/server/external/youtube-related";
import { toQueueTrack } from "@/server/external/types";
import { getPublishedSongsByIds, listPublishedSongs } from "@/server/music/catalogue";
import { toPlayerTrack } from "@/server/music/player-tracks";

/*
 * What to play after a song found by searching:
 *
 *   GET /api/me/related?source=spotify|youtube|aqsh&id=…&page=0 → { tracks }
 *
 * Spotify: more by the same artists and from the same album. An upload: the site's other songs, the
 * same artist's first, then that artist's songs on Spotify. YouTube: the same
 * artist's songs on YouTube (see youtube-related.ts). For listeners only, like the search itself.
 */

const headers = { "Cache-Control": "private, no-store" };
const answer = (tracks: PlayerTrack[], status = 200) => Response.json({ tracks }, { status, headers });

export async function GET(request: NextRequest) {
  const p = request.nextUrl.searchParams;
  const [source, id] = [p.get("source"), p.get("id")];
  const page = Math.min(Math.max(Math.trunc(Number(p.get("page")) || 0), 0), 9);
  try {
    const listener = await getListener();
    if (!listener) return answer([], 401);
    if (source === "spotify" && isExternalId("spotify", id)) {
      const found = await relatedOnSpotify(id, page, listener.id);
      return answer(found.status === "ok" ? found.tracks.map(toQueueTrack) : []);
    }
    if (source === "youtube" && isExternalId("youtube", id)) {
      const found = await relatedOnYouTube(id, page, listener.id);
      return answer(found.status === "ok" ? found.tracks.map(toQueueTrack) : []);
    }
    if (source === "aqsh" && isUuid(id)) {
      const [[song], all] = await Promise.all([getPublishedSongsByIds([id]), listPublishedSongs()]);
      const others = all.filter((s) => s.id !== id && s.hasAudio);
      const same = (name: string) => name === song?.artist.name;
      const more = song ? await artistOnSpotify(song.artist.name, song.title, listener.id) : null;
      return answer([
        ...[...others.filter((s) => same(s.artist.name)), ...others.filter((s) => !same(s.artist.name))].slice(0, 30).map(toPlayerTrack),
        ...(more?.status === "ok" ? more.tracks.map(toQueueTrack) : []),
      ]);
    }
    return answer([], 400);
  } catch (error) {
    console.error("[me/related]", error);
    return answer([], 503);
  }
}
