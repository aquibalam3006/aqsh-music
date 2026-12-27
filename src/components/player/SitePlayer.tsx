import { connection } from "next/server";
import { listPublishedSongs } from "@/server/music/catalogue";
import { toPlayerTrack } from "@/server/music/player-tracks";
import type { Song } from "@/server/music/types";
import { MusicPlayer } from "./MusicPlayer";

/**
 * Starts the player's queue with the published songs that have audio, newest
 * first. Rendered per request inside a Suspense boundary (the catalogue
 * depends on publish times, so it isn't cached), and quietly renders nothing
 * if the catalogue is unavailable: the site must never fail because of it.
 */
export async function SitePlayer() {
  await connection();
  let songs: Song[] = [];
  try {
    songs = await listPublishedSongs({ limit: 200 });
  } catch (error) {
    console.error("[player]", error);
  }
  const tracks = songs.filter((s) => s.hasAudio).map(toPlayerTrack);
  if (tracks.length === 0) return null;
  // Audio streams from Supabase Storage: let the browser open that connection early (Phase 5.4).
  let audioOrigin: string | undefined;
  try {
    audioOrigin = new URL(process.env.SUPABASE_URL ?? "").origin;
  } catch {}
  return <MusicPlayer initialQueue={tracks} audioOrigin={audioOrigin} />;
}
