/** Working out what a song is from its file: tidy tags, read file names, map genres. Pure. */

export type Guess = { title: string; artists: string[] };

/** What the browser reads from an audio file (src/app/admin/_lib/read-song.ts). */
export type FileFacts = {
  fileName: string;
  title: string;
  artists: string[];
  album: string;
  trackNumber: number | null;
  discNumber: number | null;
  releaseDate: string | null;
  isrc: string | null;
  bpm: number | null;
  musicalKey: string | null;
  genres: string[];
  lyrics: string | null;
  durationMs: number | null;
  hasCover: boolean;
};

const SITE = /\b(?:www\.)?[\w-]+\.(?:com|net|org|in|info|co|se|me|io|pk|mobi|cc|fm|online|site|xyz)(?:\.\w{2})?\b/gi;
const NOISE =
  /\b(?:official(?: (?:music|lyric|lyrical|audio|hd))*(?: (?:video|audio|visualizer))?|lyrics?(?:al)?(?: video)?|full (?:audio|song|video)|audio|video|visualizer|\d{2,3} ?kbps|hq|hd|4k|mp3|free download|pagal(?:world|new|songs)\w*|djpunjab|mr-?jatt|spotifydown(?:loader)?|y2mate|ytmp3)\b/gi;

/** Drops download-site names, "(Official Video)", bitrates and leftover brackets. */
export function cleanText(raw: string): string {
  return raw
    .replace(/_/g, " ")
    .replace(SITE, " ")
    .replace(/[([{][^)\]}]*[)\]}]/g, (group) => (group.replace(NOISE, "").replace(/[^\p{L}\p{N}]/gu, "") === "" ? " " : /official|kbps|lyric/i.test(group) ? " " : group))
    .replace(/\s*[-–—|]\s*(?:official|lyric)[^-–—|]*$/i, "")
    .replace(/\b\d{2,3} ?kbps\b/gi, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s\-–—|.,:]+|[\s\-–—|,:]+$/g, "")
    .trim();
}

/** "Alan Walker, K-391 feat. Mira" → each name. "&" and "x" stay: they are part of many band names. */
export function splitArtists(raw: string): string[] {
  const names = raw.split(/\s*(?:[,;]|\s\/\s|\0|\b(?:feat|ft|featuring)\b\.?)\s*/i).map(cleanText).filter(Boolean);
  return [...new Set(names)].slice(0, 8);
}

/** Takes "(feat. X)" out of a title. */
export function splitTitle(raw: string): Guess {
  const artists: string[] = [];
  const title = raw.replace(/\s*[([]?\b(?:feat|ft|featuring)\b\.?\s+([^)\]]+)[)\]]?/i, (_, who: string) => {
    artists.push(...splitArtists(who));
    return " ";
  });
  return { title: cleanText(title), artists };
}

/** Both readings of "One - Two.mp3" (artist first is the more common), or just a title. */
export function guessesFromFileName(fileName: string): Guess[] {
  const base = cleanText(fileName.replace(/\.[a-z0-9]{2,5}$/i, "")).replace(/^\d{1,3}[\s.\-)]+(?=\D)/, "");
  const parts = base.split(/\s+[-–—|]\s+/).map((p) => p.trim()).filter(Boolean);
  if (parts.length < 2) return [splitTitle(base)];
  const read = (title: string, who: string): Guess => {
    const t = splitTitle(title);
    return { title: t.title, artists: [...new Set([...splitArtists(who), ...t.artists])] };
  };
  return [read(parts[1], parts[0]), read(parts[0], parts[1])];
}

export const normal = (s: string) =>
  s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[([].*?[)\]]/g, " ").replace(/&/g, " and ").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

export const sameTitle = (a: string, b: string) => {
  const x = normal(a), y = normal(b);
  return x !== "" && x === y;
};
/** Whether any of the names appears in the other credit, as whole words. */
export const sharesArtist = (names: readonly string[], credit: string) => {
  const c = ` ${normal(credit)} `;
  return names.some((n) => normal(n) !== "" && (c.includes(` ${normal(n)} `) || ` ${normal(n)} `.includes(c)));
};

const GENRES: [RegExp, string][] = [
  [/hip.?hop|\brap\b|\btrap\b/i, "hip-hop"],
  [/r ?(?:&|and|n) ?b|\bsoul\b/i, "r-and-b"],
  [/soundtrack|\bost\b|\bscore\b|filmi|bollywood/i, "soundtrack"],
  [/downtempo|trip.?hop|lo.?fi|chill/i, "downtempo"],
  [/ambient/i, "ambient"],
  [/electro|\bedm\b|house|techno|trance|dance|dubstep|synth|drum.{0,5}bass/i, "electronic"],
  [/indie|alternative/i, "indie"],
  [/jazz|blues/i, "jazz"],
  [/classical|orchestra|hindustani|carnatic|opera/i, "classical"],
  [/folk|acoustic|country|singer.?songwriter/i, "folk"],
  [/experimental|avant/i, "experimental"],
  [/\bpop\b|k-?pop|indi-?pop/i, "pop"],
];
/** The site's genres (slugs) that the given tags belong to. */
export const mapGenres = (tags: readonly string[]) => [...new Set(tags.flatMap((t) => GENRES.filter(([re]) => re.test(t)).map(([, slug]) => slug)))].slice(0, 3);
