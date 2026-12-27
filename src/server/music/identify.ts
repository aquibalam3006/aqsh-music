import "server-only";
import { guessesFromFileName, normal, sameTitle, sharesArtist, splitArtists, splitTitle, type FileFacts } from "@/lib/song-guess";

/**
 * Fills in what a song's own tags leave out, from two free, open services:
 * LRCLIB (lyrics, and which song a file name means) and MusicBrainz (release
 * date, ISRC, genres, album). Only the title, artist and length are sent,
 * never the audio. A match must agree on the title and on the artist, or on
 * the length to the second; without one, the field is left empty.
 */

export type Identified = {
  title: string;
  artists: string[];
  /** False when nothing confirmed the artist: the editor should look. */
  sure: boolean;
  album: string | null;
  releaseDate: string | null;
  isrc: string | null;
  genreTags: string[];
  lyrics: string | null;
  /** MusicBrainz releases that may have a cover, best first. */
  releaseIds: string[];
};

const AGENT = "Mozilla/5.0 (compatible; MusicCatalogue/1.0)";

async function getJson(url: string, tries = 2): Promise<unknown> {
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, { headers: { "User-Agent": AGENT, Accept: "application/json" }, cache: "no-store", signal: AbortSignal.timeout(8000) });
      const body = await res.text();
      if (res.ok) return JSON.parse(body);
      if (res.status < 500 && res.status !== 429) return null;
    } catch {}
    if (i < tries - 1) await new Promise((r) => setTimeout(r, 1200));
  }
  return null;
}

type Lrc = { trackName: string; artistName: string; albumName: string | null; duration: number | null; plainLyrics: string | null };
type Known = { title: string; artists: string[] };

const apart = (a: number | null | undefined, ms: number | null) => (a && ms ? Math.abs(a - ms / 1000) : null);

async function lrclib(known: Known, durationMs: number | null): Promise<{ hit: Lrc; byArtist: boolean } | null> {
  const q = new URLSearchParams(known.artists[0] ? { track_name: known.title, artist_name: known.artists[0] } : { q: known.title });
  const list = await getJson(`https://lrclib.net/api/search?${q}`);
  if (!Array.isArray(list)) return null;
  const ranked = (list as Lrc[])
    .filter((x) => x && typeof x.trackName === "string" && typeof x.artistName === "string" && sameTitle(x.trackName, known.title))
    .map((hit) => ({ hit, byArtist: known.artists.length > 0 && sharesArtist(known.artists, hit.artistName), off: apart(hit.duration, durationMs) }))
    // Another version of the song (a remix, a live take) has another length.
    .filter((x) => (x.byArtist ? x.off === null || x.off <= 12 : known.artists.length === 0 && x.off !== null && x.off <= 1.5))
    .sort((a, b) => Number(!!b.hit.plainLyrics) - Number(!!a.hit.plainLyrics) || (a.off ?? 99) - (b.off ?? 99));
  return ranked[0] ?? null;
}

type Recording = {
  score?: number;
  title: string;
  length?: number;
  isrcs?: string[];
  "first-release-date"?: string;
  "artist-credit"?: { name: string }[];
  tags?: { name: string; count: number }[];
  releases?: { id: string; title: string; status?: string; "release-group"?: { "primary-type"?: string; "secondary-types"?: string[] } }[];
};

async function musicbrainz(known: Known, durationMs: number | null): Promise<Recording | null> {
  if (!known.artists[0]) return null;
  const quote = (s: string) => `"${s.replace(/["\\]/g, " ")}"`;
  const query = `recording:${quote(known.title)} AND artist:${quote(known.artists[0])}`;
  const body = (await getJson(`https://musicbrainz.org/ws/2/recording/?${new URLSearchParams({ query, fmt: "json", limit: "25" })}`, 5)) as { recordings?: Recording[] } | null;
  const fits = (body?.recordings ?? []).filter((r) => {
    const off = apart(r.length ? r.length / 1000 : null, durationMs);
    return sameTitle(r.title, known.title) && sharesArtist(known.artists, (r["artist-credit"] ?? []).map((a) => a.name).join(", ")) && (off === null || off <= 12);
  });
  // The original release: the earliest dated one.
  return fits.sort((a, b) => (a["first-release-date"] || "9999").localeCompare(b["first-release-date"] || "9999"))[0] ?? null;
}

const fullDate = (d: string | undefined) => (d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null);

export async function identifySong(f: FileFacts): Promise<Identified> {
  const tagTitle = splitTitle(f.title);
  const tagArtists = [...new Set([...f.artists.flatMap(splitArtists), ...tagTitle.artists])];
  const fromName = guessesFromFileName(f.fileName);
  // The file's own tags first; what they lack, the file name may say.
  const guesses: Known[] =
    tagTitle.title && tagArtists.length
      ? [{ title: tagTitle.title, artists: tagArtists }]
      : tagTitle.title
        ? [...fromName.filter((g) => g.artists.length && sameTitle(g.title, tagTitle.title)), { title: tagTitle.title, artists: [] }]
        : tagArtists.length
          ? fromName.map((g) => ({ title: g.title, artists: tagArtists }))
          : fromName;

  const found = await Promise.all(guesses.map((g) => lrclib(g, f.durationMs)));
  const at = found.findIndex(Boolean);
  const lrc = at >= 0 ? found[at] : null;
  let known = guesses[Math.max(at, 0)];
  if (lrc && !known.artists.length) known = { title: known.title, artists: splitArtists(lrc.hit.artistName) };
  let sure = tagArtists.length > 0 || !!lrc?.byArtist;

  let mb = await musicbrainz(known, f.durationMs);
  // "One - Two" with no lyrics match: the other reading may be the right one.
  if (!mb && at < 0 && guesses[1]?.artists.length) {
    mb = await musicbrainz(guesses[1], f.durationMs);
    if (mb) known = guesses[1];
  }
  if (mb) {
    sure = true;
    const credit = (mb["artist-credit"] ?? []).map((a) => a.name);
    known = { ...known, artists: [...known.artists, ...credit.filter((c) => !sharesArtist(known.artists, c))] };
  }

  const release =
    mb?.releases?.find((r) => r.status === "Official" && r["release-group"]?.["primary-type"] === "Album" && !r["release-group"]["secondary-types"]?.length) ??
    mb?.releases?.find((r) => r.status === "Official") ??
    null;
  const album = lrc?.hit.albumName?.replace(/\s+-\s+(?:single|ep)$/i, "") || (release?.["release-group"]?.["primary-type"] === "Album" ? release.title : null);
  return {
    title: known.title,
    artists: known.artists,
    sure,
    album: album && normal(album) !== normal(known.title) && !/^(?:null|unknown.*|-)$/i.test(album) ? album : null,
    releaseDate: fullDate(mb?.["first-release-date"]),
    isrc: mb?.isrcs?.[0] ?? null,
    genreTags: (mb?.tags ?? []).filter((t) => t.count > 0).sort((a, b) => b.count - a.count).map((t) => t.name),
    lyrics: lrc?.hit.plainLyrics?.trim().slice(0, 20000) || null,
    releaseIds: [...new Set([release, ...(mb?.releases ?? []).filter((r) => r.status === "Official")].flatMap((r) => (r ? [r.id] : [])))].slice(0, 3),
  };
}

/** The release's front cover (Cover Art Archive), or null. */
export async function fetchCover(releaseId: string): Promise<Blob | null> {
  if (!/^[0-9a-f-]{36}$/.test(releaseId)) return null;
  try {
    const res = await fetch(`https://coverartarchive.org/release/${releaseId}/front-1200`, { headers: { "User-Agent": AGENT }, cache: "no-store", signal: AbortSignal.timeout(15000) });
    const body = await res.arrayBuffer();
    const type = res.headers.get("content-type")?.split(";")[0] ?? "";
    return res.ok && /^image\/(?:jpeg|png)$/.test(type) && body.byteLength < 10 * 1024 * 1024 ? new Blob([body], { type }) : null;
  } catch {
    return null;
  }
}
