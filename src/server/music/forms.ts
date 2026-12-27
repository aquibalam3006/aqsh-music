import "server-only";
import type { AlbumInput, AlbumKind, ArtistInput, ArtistRole, SongInput } from "./types";

/**
 * Parsing and validation of admin form submissions. The database enforces the
 * same rules (constraints, RLS); validating here first gives field-level
 * messages instead of a constraint name.
 */

export type FieldErrors = Record<string, string>;
export type Parsed<T> = { ok: true; value: T } | { ok: false; errors: FieldErrors };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID.test(v);

export function slugify(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120)
    .replace(/-+$/g, "");
}

class Reader {
  errors: FieldErrors = {};
  constructor(private fd: FormData) {}

  text(name: string, { required = false, max = 5000, label = name } = {}): string | null {
    const raw = this.fd.get(name);
    const v = typeof raw === "string" ? raw.trim() : "";
    if (!v) {
      if (required) this.errors[name] = `${label} is required.`;
      return null;
    }
    if (v.length > max) this.errors[name] = `${label} must be at most ${max} characters.`;
    return v;
  }

  slug(name: string, fallbackFrom: string | null): string {
    const given = this.text(name, { max: 120, label: "Slug" });
    const v = given ?? (fallbackFrom ? slugify(fallbackFrom) : "");
    if (!v) this.errors[name] ??= "Slug is required.";
    else if (!SLUG.test(v)) this.errors[name] = "Use lowercase letters, numbers and single hyphens (e.g. night-bus-hymns).";
    return v;
  }

  uuid(name: string, { required = false, label = name } = {}): string | null {
    const v = this.text(name, { max: 36, required, label });
    if (v && !UUID.test(v)) this.errors[name] = `Choose a valid ${label.toLowerCase()}.`;
    return v;
  }

  int(name: string, { min = 0, max = 2147483647, label = name } = {}): number | null {
    const v = this.text(name, { max: 12, label });
    if (v === null) return null;
    const n = Number(v);
    if (!Number.isInteger(n) || n < min || n > max) {
      this.errors[name] = `${label} must be a whole number from ${min} to ${max}.`;
      return null;
    }
    return n;
  }

  decimal(name: string, { min = 0, max = 1e6, label = name } = {}): number | null {
    const v = this.text(name, { max: 12, label });
    if (v === null) return null;
    const n = Number(v);
    if (!Number.isFinite(n) || n <= min || n >= max) {
      this.errors[name] = `${label} must be a number between ${min} and ${max}.`;
      return null;
    }
    return Math.round(n * 10) / 10;
  }

  date(name: string, label = name): string | null {
    const v = this.text(name, { max: 10, label });
    if (v && (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v)))) {
      this.errors[name] = `${label} must be a date (YYYY-MM-DD).`;
      return null;
    }
    return v;
  }

  /** "3:45", "1:02:03" or plain seconds → milliseconds. */
  duration(name: string): number | null {
    const v = this.text(name, { max: 10, label: "Duration" });
    if (v === null) return null;
    const parts = v.split(":").map((p) => p.trim());
    if (parts.length > 3 || parts.some((p) => !/^\d+$/.test(p))) {
      this.errors[name] = "Duration looks like 3:45 (minutes:seconds).";
      return null;
    }
    const seconds = parts.reduce((acc, p) => acc * 60 + Number(p), 0);
    if (seconds <= 0 || seconds > 24 * 3600) {
      this.errors[name] = "Duration must be between 0:01 and 24:00:00.";
      return null;
    }
    if (parts.length > 1 && parts.slice(1).some((p) => Number(p) >= 60)) {
      this.errors[name] = "Seconds and minutes after the first part must be under 60.";
      return null;
    }
    return seconds * 1000;
  }

  bool(name: string): boolean {
    const v = this.fd.get(name);
    return v === "on" || v === "true" || v === "1";
  }

  list(name: string, max = 20): string[] {
    const values = this.fd.getAll(name).filter((v): v is string => typeof v === "string" && v.length > 0 && v.length <= 60);
    return [...new Set(values)].slice(0, max);
  }

  done<T>(value: T): Parsed<T> {
    return Object.keys(this.errors).length ? { ok: false, errors: this.errors } : { ok: true, value };
  }
}

export type SongForm = SongInput & { genres: string[]; moods: string[]; credits: { artistId: string; role: ArtistRole }[] };

const ROLES: ArtistRole[] = ["featured", "remixer", "producer", "composer"];

export function parseSongForm(fd: FormData): Parsed<SongForm> {
  const r = new Reader(fd);
  const title = r.text("title", { required: true, max: 300, label: "Title" });
  const slug = r.slug("slug", title);
  const artistId = r.uuid("artistId", { required: true, label: "Artist" });
  const albumId = r.uuid("albumId", { label: "Album" });
  const trackNumber = r.int("trackNumber", { min: 1, max: 999, label: "Track number" });
  const discNumber = r.int("discNumber", { min: 1, max: 99, label: "Disc number" }) ?? 1;
  const durationMs = r.duration("duration");
  const releaseDate = r.date("releaseDate", "Release date");
  let isrc = r.text("isrc", { max: 15, label: "ISRC" });
  if (isrc) {
    isrc = isrc.toUpperCase().replace(/[-\s]/g, "");
    if (!/^[A-Z]{2}[A-Z0-9]{3}[0-9]{7}$/.test(isrc)) r.errors.isrc = "ISRC looks like GBAYE2400001 (12 characters).";
  }
  const bpm = r.decimal("bpm", { min: 0, max: 400, label: "BPM" });
  const musicalKey = r.text("musicalKey", { max: 12, label: "Key" });
  const description = r.text("description", { max: 5000, label: "Description" });
  const lyrics = r.text("lyrics", { max: 20000, label: "Lyrics" });
  const genres = r.list("genres");
  const moods = r.list("moods");

  // Credits: parallel lists creditArtist[] / creditRole[]; blank rows are ignored.
  const creditArtists = fd.getAll("creditArtist").map(String);
  const creditRoles = fd.getAll("creditRole").map(String);
  const credits: SongForm["credits"] = [];
  creditArtists.forEach((id, i) => {
    if (!id) return;
    const role = (creditRoles[i] ?? "featured") as ArtistRole;
    if (!UUID.test(id) || !ROLES.includes(role)) r.errors.credits = "Each credit needs an artist and a role.";
    else if (id === artistId) r.errors.credits = "The primary artist doesn't need a separate credit.";
    else if (!credits.some((c) => c.artistId === id && c.role === role)) credits.push({ artistId: id, role });
  });

  return r.done({
    title: title ?? "",
    slug,
    artistId: artistId ?? "",
    albumId,
    trackNumber,
    discNumber,
    durationMs,
    releaseDate,
    isrc,
    explicit: r.bool("explicit"),
    bpm,
    musicalKey,
    description,
    lyrics,
    genres,
    moods,
    credits,
  });
}

export function parseArtistForm(fd: FormData): Parsed<ArtistInput> {
  const r = new Reader(fd);
  const name = r.text("name", { required: true, max: 200, label: "Name" });
  const slug = r.slug("slug", name);
  const bio = r.text("bio", { max: 5000, label: "Bio" });
  return r.done({ name: name ?? "", slug, bio });
}

const KINDS: AlbumKind[] = ["album", "ep", "single", "compilation", "live"];

export function parseAlbumForm(fd: FormData): Parsed<AlbumInput> {
  const r = new Reader(fd);
  const title = r.text("title", { required: true, max: 300, label: "Title" });
  const slug = r.slug("slug", title);
  const artistId = r.uuid("artistId", { required: true, label: "Artist" });
  const kindRaw = r.text("kind", { max: 20 }) ?? "album";
  const kind = KINDS.includes(kindRaw as AlbumKind) ? (kindRaw as AlbumKind) : "album";
  const releaseDate = r.date("releaseDate", "Release date");
  const label = r.text("label", { max: 200, label: "Label" });
  const description = r.text("description", { max: 5000, label: "Description" });
  return r.done({ title: title ?? "", slug, artistId: artistId ?? "", kind, releaseDate, label, description });
}

export function parseFeatured(fd: FormData): Parsed<{ featured: boolean; order: number | null }> {
  const r = new Reader(fd);
  const featured = r.bool("featured");
  const order = r.int("featuredOrder", { min: 1, max: 999, label: "Order" });
  return r.done({ featured, order });
}

/** Publish now, or at an ISO time the browser computed from the editor's local date and time. */
export function parsePublish(fd: FormData): Parsed<{ at: Date | undefined }> {
  const r = new Reader(fd);
  const when = r.text("when", { max: 10 }) ?? "now";
  if (when !== "schedule") return r.done({ at: undefined });
  const iso = r.text("publishAtIso", { max: 40 });
  const at = iso ? new Date(iso) : null;
  if (!at || Number.isNaN(at.getTime())) r.errors.publishAt = "Choose a date and time for the release.";
  else if (at.getTime() < Date.now() - 60_000) r.errors.publishAt = "Scheduled time is in the past. Choose a future time, or publish now.";
  return r.done({ at: at ?? undefined });
}

export const ARTWORK_MAX_BYTES = 10 * 1024 * 1024;

/** The artwork file from a form, with dimensions measured in the browser. */
export function parseArtworkUpload(fd: FormData): Parsed<{ file: File; width?: number; height?: number }> {
  const r = new Reader(fd);
  const file = fd.get("artwork");
  const width = r.int("width", { min: 1, max: 20000, label: "Width" });
  const height = r.int("height", { min: 1, max: 20000, label: "Height" });
  if (!(file instanceof File) || file.size === 0) {
    r.errors.artwork = "Choose an image to upload.";
    return { ok: false, errors: r.errors };
  }
  if (file.size > ARTWORK_MAX_BYTES) r.errors.artwork = `The image is ${(file.size / 1048576).toFixed(1)} MB; the limit is 10 MB.`;
  if (!["image/jpeg", "image/png", "image/webp", "image/avif"].includes(file.type)) r.errors.artwork = "Use a JPEG, PNG, WebP or AVIF image.";
  return r.done({ file, width: width ?? undefined, height: height ?? undefined });
}
