/**
 * Music catalogue shapes. Row types mirror supabase/migrations (snake_case);
 * DTOs are what the Data Access Layer hands to the app (camelCase, minimal,
 * with resolved URLs instead of storage paths).
 */

export type ReleaseStatus = "draft" | "published" | "archived";
export type AlbumKind = "album" | "ep" | "single" | "compilation" | "live";
export type ArtistRole = "featured" | "remixer" | "producer" | "composer";
export type AudioMimeType = "audio/mpeg" | "audio/mp4" | "audio/aac" | "audio/ogg" | "audio/webm" | "audio/flac" | "audio/wav";
export type ImageMimeType = "image/jpeg" | "image/png" | "image/webp" | "image/avif";

// ---------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------

export type ArtistRow = {
  id: string;
  slug: string;
  name: string;
  bio: string | null;
  image_path: string | null;
  created_at: string;
  updated_at: string;
};

export type AlbumRow = {
  id: string;
  slug: string;
  title: string;
  artist_id: string;
  kind: AlbumKind;
  release_date: string | null;
  label: string | null;
  description: string | null;
  artwork_path: string | null;
  artwork_width: number | null;
  artwork_height: number | null;
  status: ReleaseStatus;
  published_at: string | null;
  created_at: string;
  updated_at: string;
};

export type SongRow = {
  id: string;
  slug: string;
  title: string;
  artist_id: string;
  album_id: string | null;
  track_number: number | null;
  disc_number: number;
  duration_ms: number | null;
  release_date: string | null;
  isrc: string | null;
  explicit: boolean;
  bpm: number | null;
  musical_key: string | null;
  description: string | null;
  lyrics: string | null;
  artwork_path: string | null;
  artwork_width: number | null;
  artwork_height: number | null;
  audio_path: string | null;
  audio_mime_type: AudioMimeType | null;
  audio_size_bytes: number | null;
  audio_bitrate_kbps: number | null;
  is_featured: boolean;
  featured_order: number | null;
  status: ReleaseStatus;
  published_at: string | null;
  created_at: string;
  updated_at: string;
};

export type TagRow = { id: number; slug: string; name: string };

// ---------------------------------------------------------------------------
// DTOs
// ---------------------------------------------------------------------------

export type ArtistRef = { slug: string; name: string };
export type Tag = { slug: string; name: string };

export type Artwork = {
  /** Public CDN URL (artwork bucket). */
  url: string;
  width: number | null;
  height: number | null;
};

/** A published song as the app sees it. The audio itself is fetched separately (getPlaybackUrl). */
export type Song = {
  id: string;
  slug: string;
  title: string;
  artist: ArtistRef;
  featuring: (ArtistRef & { role: ArtistRole })[];
  album: { slug: string; title: string; kind: AlbumKind } | null;
  trackNumber: number | null;
  discNumber: number;
  durationMs: number | null;
  releaseDate: string | null;
  explicit: boolean;
  genres: Tag[];
  moods: Tag[];
  /** The song's own artwork, else its album's; null when neither has one. */
  artwork: Artwork | null;
  hasAudio: boolean;
  publishedAt: string | null;
};

/** Short-lived URL for streaming a published song's audio. */
export type PlaybackUrl = { url: string; mimeType: AudioMimeType; expiresAt: string };

// ---------------------------------------------------------------------------
// Admin inputs
// ---------------------------------------------------------------------------

export type SongInput = {
  slug: string;
  title: string;
  artistId: string;
  albumId?: string | null;
  trackNumber?: number | null;
  discNumber?: number;
  durationMs?: number | null;
  releaseDate?: string | null;
  isrc?: string | null;
  explicit?: boolean;
  bpm?: number | null;
  musicalKey?: string | null;
  description?: string | null;
  lyrics?: string | null;
};

export type ArtistInput = { slug: string; name: string; bio?: string | null };

export type AlbumInput = {
  slug: string;
  title: string;
  artistId: string;
  kind?: AlbumKind;
  releaseDate?: string | null;
  label?: string | null;
  description?: string | null;
};
