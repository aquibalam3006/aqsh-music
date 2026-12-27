import type { AudioMimeType, ImageMimeType } from "./types";

/**
 * Storage layout. Every path starts with the owning row's UUID, so an
 * unpublished cover in the public artwork bucket can't be found by guessing:
 *
 *   artwork  songs/<song id>/cover-<stamp>.<ext>
 *            albums/<album id>/cover-<stamp>.<ext>
 *            artists/<artist id>/photo-<stamp>.<ext>
 *   audio    songs/<song id>/audio-<stamp>.<ext>
 *
 * The timestamp makes every replacement a new URL, so CDN caches never serve
 * a stale file.
 */

export const BUCKETS = { artwork: "artwork", audio: "audio" } as const;

export const AUDIO_EXTENSIONS: Record<AudioMimeType, string> = {
  "audio/mpeg": "mp3",
  "audio/mp4": "m4a",
  "audio/aac": "aac",
  "audio/ogg": "ogg",
  "audio/webm": "webm",
  "audio/flac": "flac",
  "audio/wav": "wav",
};

export const IMAGE_EXTENSIONS: Record<ImageMimeType, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/avif": "avif",
};

export const isAudioMimeType = (t: string): t is AudioMimeType => t in AUDIO_EXTENSIONS;
export const isImageMimeType = (t: string): t is ImageMimeType => t in IMAGE_EXTENSIONS;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const stamp = () => Date.now().toString(36);

function assertId(id: string) {
  if (!UUID.test(id)) throw new Error(`Not a UUID: ${id}`);
}

export function songAudioPath(songId: string, type: AudioMimeType): string {
  assertId(songId);
  return `songs/${songId}/audio-${stamp()}.${AUDIO_EXTENSIONS[type]}`;
}

export function artworkPath(owner: "songs" | "albums" | "artists", id: string, type: ImageMimeType): string {
  assertId(id);
  return `${owner}/${id}/${owner === "artists" ? "photo" : "cover"}-${stamp()}.${IMAGE_EXTENSIONS[type]}`;
}
