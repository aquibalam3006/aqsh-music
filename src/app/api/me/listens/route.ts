import type { NextRequest } from "next/server";
import { checkExternalRef } from "@/lib/external-ref";
import { isUuid } from "@/lib/profile-validation";
import { getListener } from "@/server/accounts";

/*
 * Records that the signed-in listener heard a song (see ListenTracker in MusicPlayer):
 *
 *   POST /api/me/listens  { songId } or an external reference's fields
 *
 * Only the listener ever sees these rows, and the database drops them after 30 days.
 */

const headers = { "Cache-Control": "private, no-store" };
const answer = (status: number) => new Response(null, { status, headers });

export async function POST(request: NextRequest) {
  // Only this site's own pages: the JSON type can't be sent by a plain cross-site form.
  const site = request.headers.get("sec-fetch-site");
  if ((site && site !== "same-origin") || !request.headers.get("content-type")?.startsWith("application/json")) return answer(403);
  const body: unknown = await request.json().catch(() => null);
  if (!body || typeof body !== "object") return answer(400);
  const input = body as Record<string, unknown>;
  let row: Record<string, unknown>;
  if ("songId" in input) {
    if (!isUuid(input.songId)) return answer(400);
    row = { song_id: input.songId };
  } else {
    const ref = checkExternalRef(input);
    if ("error" in ref) return answer(400);
    row = {
      source: ref.source,
      external_id: ref.externalId,
      ext_title: ref.title,
      ext_artist: ref.artist,
      ext_album: ref.album,
      ext_artwork: ref.artwork,
      ext_duration_ms: ref.durationMs,
      ext_explicit: ref.explicit,
    };
  }
  try {
    const listener = await getListener();
    if (!listener) return answer(401);
    const { error } = await listener.db.from("listens").insert(row);
    if (error) {
      console.error("[me/listens]", error.code, error.message);
      return answer(error.code === "42501" ? 404 : 500);
    }
    return answer(204);
  } catch (error) {
    console.error("[me/listens]", error);
    return answer(503);
  }
}
