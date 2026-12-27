import type { PlayerTrack } from "@/components/player/queue";
import type { Song } from "./types";

/** A published song as the player needs it (see SitePlayer and the listener's library). */
export function toPlayerTrack(song: Song): PlayerTrack {
  const featured = song.featuring.filter((f) => f.role === "featured").map((f) => f.name);
  return {
    id: song.id,
    title: song.title,
    artist: featured.length ? `${song.artist.name} feat. ${featured.join(", ")}` : song.artist.name,
    album: song.album?.title ?? null,
    artworkUrl: song.artwork?.url ?? null,
    durationMs: song.durationMs,
    explicit: song.explicit,
  };
}
