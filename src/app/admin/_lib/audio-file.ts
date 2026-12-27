import type { FileFacts } from "@/lib/song-guess";

/** Reading and sending audio files in the admin's browser (AudioUploader, SmartUpload, AutoFill). */

const TYPES: Record<string, string> = {
  "audio/mpeg": "audio/mpeg", "audio/mp3": "audio/mpeg", "audio/mp4": "audio/mp4", "audio/x-m4a": "audio/mp4", "audio/aac": "audio/aac",
  "audio/ogg": "audio/ogg", "audio/webm": "audio/webm", "audio/flac": "audio/flac", "audio/x-flac": "audio/flac",
  "audio/wav": "audio/wav", "audio/x-wav": "audio/wav", "audio/wave": "audio/wav",
};
const BY_EXTENSION: Record<string, string> = { mp3: "audio/mpeg", m4a: "audio/mp4", aac: "audio/aac", ogg: "audio/ogg", weba: "audio/webm", flac: "audio/flac", wav: "audio/wav" };
const MAX = 100 * 1024 * 1024;

/** The Storage type of a file (some systems report none: then by its extension), or why it can't be used. */
export function checkAudioFile(file: File): { type: string } | { problem: string } {
  const type = TYPES[file.type] ?? (file.type ? undefined : BY_EXTENSION[file.name.split(".").pop()?.toLowerCase() ?? ""]);
  if (!type) return { problem: `"${file.name}" isn't a supported audio file. Use MP3, M4A, AAC, OGG, WebM, FLAC or WAV.` };
  if (file.size > MAX) return { problem: `The file is ${(file.size / 1048576).toFixed(0)} MB; the limit is 100 MB.` };
  return { type };
}

/** Duration of a local audio file, read by the browser (null if it can't tell). */
export function readDuration(file: Blob): Promise<number | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const a = new Audio();
    const done = (v: number | null) => {
      URL.revokeObjectURL(url);
      resolve(v);
    };
    a.preload = "metadata";
    a.onloadedmetadata = () => done(Number.isFinite(a.duration) && a.duration > 0 ? a.duration * 1000 : null);
    a.onerror = () => done(null);
    setTimeout(() => done(null), 8000);
    a.src = url;
  });
}

/** PUT with progress events (fetch has no upload progress). */
export function put(url: string, file: File, type: string, onProgress: (pct: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.setRequestHeader("content-type", type);
    xhr.setRequestHeader("x-upsert", "false");
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(Math.round((e.loaded / e.total) * 100));
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) return resolve();
      let msg = `Storage refused the upload (HTTP ${xhr.status}).`;
      try {
        const body = JSON.parse(xhr.responseText) as { message?: string; error?: string };
        const m = body.message ?? body.error ?? "";
        if (/exceeded|too large|maximum/i.test(m)) msg = "The file is larger than the storage upload limit.";
        else if (/mime/i.test(m)) msg = "Storage refused this audio type.";
        else if (m) msg = `Storage refused the upload: ${m}`;
      } catch {}
      reject(new Error(msg));
    };
    xhr.onerror = () => reject(new Error("The upload failed: network error. Check your connection and try again."));
    xhr.onabort = () => reject(new Error("The upload was cancelled."));
    xhr.send(file);
  });
}

/** Everything the file says about itself, and its embedded cover. A file with no tags gives empty fields. */
export async function readSong(file: Blob, fileName: string): Promise<{ facts: FileFacts; cover: File | null }> {
  const { parseBlob } = await import("music-metadata");
  const [meta, heard] = await Promise.all([parseBlob(file).catch(() => null), readDuration(file)]);
  const c = meta?.common;
  const picture = c?.picture?.find((p) => /front/i.test(p.type ?? "")) ?? c?.picture?.[0];
  const type = picture ? (/png/i.test(picture.format) ? "image/png" : /jpe?g/i.test(picture.format) ? "image/jpeg" : null) : null;
  const cover = picture && type && picture.data.length < 10 * 1024 * 1024 ? new File([new Uint8Array(picture.data)], `cover.${type.slice(6)}`, { type }) : null;
  const seconds = meta?.format.duration;
  const lyrics = c?.lyrics?.map((l) => l.text || l.syncText?.map((s) => s.text).join("\n") || "").find((t) => t.trim());
  return {
    cover,
    facts: {
      fileName,
      title: c?.title ?? "",
      artists: c?.artists?.length ? c.artists : c?.artist ? [c.artist] : [],
      album: c?.album ?? "",
      trackNumber: c?.trackNumber ?? null,
      discNumber: c?.discNumber ?? null,
      releaseDate: c?.date ?? null,
      isrc: c?.isrcs?.[0] ?? null,
      bpm: c?.bpm ?? null,
      musicalKey: c?.key ?? null,
      genres: c?.genres ?? [],
      lyrics: lyrics ?? null,
      durationMs: heard ?? (seconds ? seconds * 1000 : null),
      hasCover: cover !== null,
    },
  };
}

/** The form fields uploadArtwork expects. */
export async function coverForm(cover: File): Promise<FormData> {
  const fd = new FormData();
  fd.set("artwork", cover);
  const size = await createImageBitmap(cover).catch(() => null);
  fd.set("width", String(size?.width ?? ""));
  fd.set("height", String(size?.height ?? ""));
  return fd;
}
