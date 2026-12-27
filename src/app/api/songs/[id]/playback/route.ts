import type { NextRequest } from "next/server";
import { getPlaybackUrl } from "@/server/music/catalogue";
import { isUuid } from "@/server/music/forms";

/*
 * Playback URL for a song's audio.
 *
 *   GET /api/songs/<id>/playback            → { url, mimeType, expiresAt }
 *   GET /api/songs/<id>/playback?redirect   → 302 to the audio itself (usable as <audio src>)
 *
 * The audio bucket is private. The URL is a short-lived signed URL, created with the
 * public (publishable) key, so the database's own rules decide: only songs that are
 * published and already released can be signed. Drafts, scheduled and archived songs,
 * and songs without audio, all get the same 404, so nothing about them leaks.
 */

const headers = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex" };
const notFound = () => Response.json({ error: "No playable audio for this song." }, { status: 404, headers });

export async function GET(request: NextRequest, ctx: RouteContext<"/api/songs/[id]/playback">) {
  const { id } = await ctx.params;
  if (!isUuid(id)) return notFound();
  let playback;
  try {
    playback = await getPlaybackUrl(id);
  } catch (error) {
    console.error("[playback]", error);
    return Response.json({ error: "Playback is unavailable right now." }, { status: 503, headers });
  }
  if (!playback) return notFound();
  if (request.nextUrl.searchParams.has("redirect")) {
    return new Response(null, { status: 302, headers: { ...headers, Location: playback.url } });
  }
  return Response.json(playback, { headers });
}
