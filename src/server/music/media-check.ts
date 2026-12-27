import "server-only";
import type { AudioMimeType, ImageMimeType } from "./types";

/*
 * Content checks by file signature ("magic bytes"). The browser's MIME type and
 * the file extension are only claims: Storage's allowed_mime_types checks the
 * declared Content-Type, not the bytes. These look at the first bytes instead,
 * so a renamed or mislabelled file is refused.
 */

/** How many leading bytes the checks need (ID3 tags are skipped using their header). */
export const SNIFF_BYTES = 64;

const ascii = (b: Uint8Array, at: number, text: string) => [...text].every((c, i) => b[at + i] === c.charCodeAt(0));

/** Audio families a file's bytes can belong to. */
type AudioFamily = "mpeg" | "aac" | "id3" | "wav" | "flac" | "ogg" | "webm" | "mp4";

function audioFamily(b: Uint8Array): AudioFamily | null {
  if (b.length < 12) return null;
  if (ascii(b, 0, "ID3")) return "id3"; // ID3v2 tag: MP3 (or, rarely, AAC/FLAC) follows
  if (ascii(b, 0, "RIFF") && ascii(b, 8, "WAVE")) return "wav";
  if (ascii(b, 0, "fLaC")) return "flac";
  if (ascii(b, 0, "OggS")) return "ogg";
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return "webm"; // EBML
  if (ascii(b, 4, "ftyp")) return "mp4";
  if (b[0] === 0xff && (b[1] & 0xe0) === 0xe0) {
    const layer = (b[1] >> 1) & 0x03;
    if (layer === 0 && (b[1] & 0xf6) === 0xf0) return "aac"; // ADTS
    if (layer !== 0) return "mpeg"; // MPEG audio frame (MP3 is layer III)
  }
  return null;
}

const ACCEPTS: Record<AudioMimeType, AudioFamily[]> = {
  "audio/mpeg": ["mpeg", "id3"],
  "audio/aac": ["aac", "id3"],
  "audio/wav": ["wav"],
  "audio/flac": ["flac", "id3"],
  "audio/ogg": ["ogg"],
  "audio/webm": ["webm"],
  "audio/mp4": ["mp4"],
};

const AUDIO_NAMES: Record<AudioFamily, string> = {
  mpeg: "MP3", aac: "AAC", id3: "MP3", wav: "WAV", flac: "FLAC", ogg: "OGG", webm: "WebM", mp4: "M4A/MP4",
};

/** null if the bytes match the declared audio type, otherwise a message for the editor. */
export function checkAudioBytes(bytes: Uint8Array, declared: AudioMimeType): string | null {
  const family = audioFamily(bytes);
  if (!family) return "The file's contents aren't a recognised audio format. It may be damaged or not really audio.";
  if (!ACCEPTS[declared].includes(family)) {
    return `The file says it is ${declared} but its contents are ${AUDIO_NAMES[family]}. Export it again or rename it to match.`;
  }
  return null;
}

/** The image type the bytes really are, or null. */
export function detectImage(b: Uint8Array): ImageMimeType | null {
  if (b.length < 12) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b[0] === 0x89 && ascii(b, 1, "PNG\r\n\x1a\n")) return "image/png";
  if (ascii(b, 0, "RIFF") && ascii(b, 8, "WEBP")) return "image/webp";
  if (ascii(b, 4, "ftyp") && (ascii(b, 8, "avif") || ascii(b, 8, "avis"))) return "image/avif";
  return null;
}

/** null if the bytes match the declared image type, otherwise a message for the editor. */
export function checkImageBytes(bytes: Uint8Array, declared: ImageMimeType): string | null {
  const real = detectImage(bytes);
  if (!real) return "The file's contents aren't a JPEG, PNG, WebP or AVIF image. It may be damaged or renamed.";
  if (real !== declared) return `The file says it is ${declared} but its contents are ${real}. Save it again in the right format.`;
  return null;
}
