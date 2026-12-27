/**
 * Taste-based hero personalization (Phase 5.2). Pure and deterministic: the same library always
 * gives the same hero, and every choice carries the reason it was made.
 *
 * 1. Taste profile: artists, genres and moods scored from the listener's own signals:
 *      favourite (chosen on the Preferences page)   5
 *      a saved song by / tagged with it             3 (artist) · 2 (each genre, mood)
 *      a playlist upload by / tagged with it        2 (artist) · 1 (each genre, mood)
 *      a Spotify / YouTube playlist song credited
 *      to an artist who is also in the catalogue    1 (artist)
 *    Ties go by name, so the order never flips between visits.
 * 2. Featured songs: published catalogue songs scored by how well they match that profile
 *    (artist + genres + moods). Songs that match nothing are never picked: no random fill.
 * 3. Artwork: the picked songs' real cover art, placed in the collage's square slots (covers are
 *    square), so the collage keeps its composition: the same 28 tiles, ratios and order.
 * 4. Atmosphere: the strongest mood (or, failing that, a mood that suits the strongest genre)
 *    tints the hero's fog and the generated tiles that remain.
 * 5. Fallbacks: no taste signals → the default hero; signals but no matching songs with artwork
 *    → the default artworks in the listener's atmosphere.
 *
 * Path-alias free so tests can import it directly.
 */
import type { Artwork, ArtworkKind, Palette } from "../data/artworks";
import type { PlayerTrack } from "../components/player/queue";

export type TagRef = { slug: string; name: string };

/** What the scoring needs to know about a catalogue song. */
export type SongFacts = {
  id: string;
  title: string;
  artist: TagRef;
  genres: TagRef[];
  moods: TagRef[];
  explicit: boolean;
  albumKind: "album" | "ep" | "single" | "compilation" | "live" | null;
  year: number | null;
  artwork: { url: string } | null;
  /** ISO time, for the tie-break (newer first). */
  publishedAt: string | null;
};

export type TasteInput = {
  favouriteArtists: TagRef[];
  favouriteGenres: TagRef[];
  favouriteMoods: TagRef[];
  /** Published songs the listener saved. */
  saved: SongFacts[];
  /** Published uploads in the listener's playlists (each once). */
  playlist: SongFacts[];
  /** Artist names of the Spotify / YouTube songs in the listener's playlists (each entry once). */
  externalArtists: string[];
};

export type Signal = { favourite: boolean; saved: number; playlist: number; external: number };
export type Preference = TagRef & { score: number; because: Signal };
export type TasteProfile = { artists: Preference[]; genres: Preference[]; moods: Preference[] };

export type AtmosphereName =
  | "calm" | "melancholic" | "dreamy" | "nocturnal" | "euphoric"
  | "romantic" | "energetic" | "dark" | "hopeful" | "introspective";

export type Atmosphere = {
  name: AtmosphereName;
  /** Where it came from: the listener's strongest mood, or a mood that suits their strongest genre. */
  from: { kind: "mood" | "genre"; slug: string; name: string };
  /** RGB triplets ("r g b") for the hero fog: the soft highlight and the shadow tone. */
  glow: string;
  /** A subtle accent (hover light, rim, play marks) in place of the site's lime. */
  accent: string;
  shade: string;
  glowAlpha: number;
  /** Muted palettes for the generated tiles. */
  palettes: Palette[];
};

/** A collage tile; a song's tile also carries what the site player needs to play it (added on the server). */
export type HeroTile = Artwork & { songId?: string; reason?: string; track?: PlayerTrack };

export type PersonalHero = {
  mode: "personal" | "atmosphere";
  profile: TasteProfile;
  atmosphere: Atmosphere | null;
  /** Featured songs, best match first, with the reason each was picked. */
  featured: { id: string; title: string; artist: string; score: number; reason: string; artworkUrl: string | null }[];
  /** The collage: same length, order and ratios as the default artworks. */
  artworks: HeroTile[];
  /** Slot to bring forward: the best-matching song with artwork (or 0). */
  initial: number;
  /** One-line, human explanation. */
  summary: string;
};

export const SIGNAL_WEIGHTS = {
  favourite: 5,
  savedArtist: 3,
  savedTag: 2,
  playlistArtist: 2,
  playlistTag: 1,
  externalArtist: 1,
} as const;

const TOP = 3;
const MAX_FEATURED = 12;

// Muted palettes in the site's theme (as in src/data/artworks.ts): the moods keep softer colours.
const PAL = {
  charcoal: ["#0c0d0a", "#2c3614", "#c8f73c"],
  fog: ["#17191a", "#4a4f4c", "#ffffff"],
  rose: ["#1c0a14", "#8c2d5f", "#ff8cc6"],
  mauve: ["#160d14", "#5d2f4c", "#ffb3d9"],
  smoke: ["#0c0d0d", "#2f3231", "#b9bdb8"],
  dusk: ["#0f1012", "#3a3f33", "#dcf79a"],
  ember: ["#221a19", "#6e4b45", "#d8b4a6"],
  slate: ["#18191d", "#3b4048", "#b9bcc4"],
  tide: ["#161b1d", "#3d5058", "#a9c2c6"],
  moss: ["#181b17", "#4a5444", "#c2cbb3"],
  dawn: ["#221d1a", "#7a6450", "#e6cfb4"],
} as const satisfies Record<string, Palette>;

/** One preset per mood in the catalogue's moods table. */
export const ATMOSPHERES: Record<AtmosphereName, Omit<Atmosphere, "name" | "from">> = {
  calm: { glow: "169 194 198", accent: "#a9c2c6", shade: "52 60 62", glowAlpha: 0.08, palettes: [PAL.tide, PAL.fog, PAL.slate] },
  melancholic: { glow: "185 188 196", accent: "#b9bcc4", shade: "48 52 60", glowAlpha: 0.07, palettes: [PAL.slate, PAL.smoke, PAL.dusk] },
  dreamy: { glow: "184 162 182", accent: "#c4b0d4", shade: "60 54 70", glowAlpha: 0.09, palettes: [PAL.dusk, PAL.mauve, PAL.fog] },
  nocturnal: { glow: "150 160 200", accent: "#a8b0d8", shade: "36 38 52", glowAlpha: 0.07, palettes: [PAL.dusk, PAL.charcoal, PAL.slate] },
  euphoric: { glow: "230 190 170", accent: "#e6b8a6", shade: "70 52 50", glowAlpha: 0.1, palettes: [PAL.ember, PAL.rose, PAL.dawn] },
  romantic: { glow: "255 92 171", accent: "#ff8cc6", shade: "66 48 58", glowAlpha: 0.1, palettes: [PAL.rose, PAL.mauve, PAL.charcoal] },
  energetic: { glow: "216 180 166", accent: "#e0ae96", shade: "72 50 46", glowAlpha: 0.1, palettes: [PAL.ember, PAL.dawn, PAL.rose] },
  dark: { glow: "169 158 166", accent: "#b5a9b0", shade: "30 28 32", glowAlpha: 0.05, palettes: [PAL.smoke, PAL.charcoal, PAL.slate] },
  hopeful: { glow: "230 207 180", accent: "#e6cfa4", shade: "64 58 50", glowAlpha: 0.09, palettes: [PAL.dawn, PAL.moss, PAL.fog] },
  introspective: { glow: "201 179 192", accent: "#c9b3c0", shade: "54 48 56", glowAlpha: 0.07, palettes: [PAL.mauve, PAL.fog, PAL.smoke] },
};

/** When a listener has genres but no moods: the mood each genre usually carries. */
export const GENRE_ATMOSPHERE: Record<string, AtmosphereName> = {
  electronic: "nocturnal",
  ambient: "calm",
  downtempo: "dreamy",
  indie: "introspective",
  pop: "euphoric",
  "hip-hop": "energetic",
  "r-and-b": "romantic",
  jazz: "nocturnal",
  classical: "calm",
  soundtrack: "dreamy",
  experimental: "dark",
  folk: "hopeful",
};

const KIND: Record<NonNullable<SongFacts["albumKind"]>, ArtworkKind> = {
  album: "Album",
  ep: "EP",
  single: "Single",
  compilation: "Album",
  live: "Live",
};

/**
 * Songs into the collage's square slots, in the order given; every other tile stays. A song without
 * artwork keeps the slot's drawn artwork under its own title. The slot keeps its id (the tile's
 * React key), so swapping in a song never remounts the tile.
 */
export function withSongs(tiles: readonly HeroTile[], tracks: readonly PlayerTrack[]): HeroTile[] {
  const out = tiles.map((t) => ({ ...t }));
  const slots = squareSlots(tiles);
  tracks.slice(0, slots.length).forEach((track, k) => {
    const base = tiles[slots[k]];
    out[slots[k]] = { id: base.id, ratio: base.ratio, motif: base.motif, palette: base.palette, title: track.title, artist: track.artist || undefined, kind: "Song", src: track.artworkUrl ?? undefined, songId: track.id, track };
  });
  return out;
}
export const squareSlots = (tiles: readonly Artwork[]) => tiles.flatMap((t, i) => (Math.abs(t.ratio - 1) < 0.01 ? [i] : []));

const byScoreThenName = (a: Preference, b: Preference) => b.score - a.score || a.name.localeCompare(b.name) || a.slug.localeCompare(b.slug);

class Tally {
  private items = new Map<string, Preference>();
  add(ref: TagRef, points: number, kind: keyof Signal) {
    const p = this.items.get(ref.slug) ?? { ...ref, score: 0, because: { favourite: false, saved: 0, playlist: 0, external: 0 } };
    p.score += points;
    if (kind === "favourite") p.because.favourite = true;
    else p.because[kind] += 1;
    this.items.set(ref.slug, p);
  }
  score(slug: string) {
    return this.items.get(slug)?.score ?? 0;
  }
  get(slug: string) {
    return this.items.get(slug);
  }
  sorted() {
    return [...this.items.values()].sort(byScoreThenName);
  }
}

/** Every catalogue artist the listener's signals touch, scored. */
function tallies(input: TasteInput, catalogueArtists: readonly TagRef[]) {
  const artists = new Tally();
  const genres = new Tally();
  const moods = new Tally();
  const W = SIGNAL_WEIGHTS;
  for (const a of input.favouriteArtists) artists.add(a, W.favourite, "favourite");
  for (const g of input.favouriteGenres) genres.add(g, W.favourite, "favourite");
  for (const m of input.favouriteMoods) moods.add(m, W.favourite, "favourite");
  for (const s of input.saved) {
    artists.add(s.artist, W.savedArtist, "saved");
    for (const g of s.genres) genres.add(g, W.savedTag, "saved");
    for (const m of s.moods) moods.add(m, W.savedTag, "saved");
  }
  for (const s of input.playlist) {
    artists.add(s.artist, W.playlistArtist, "playlist");
    for (const g of s.genres) genres.add(g, W.playlistTag, "playlist");
    for (const m of s.moods) moods.add(m, W.playlistTag, "playlist");
  }
  const byName = new Map(catalogueArtists.map((a) => [a.name.trim().toLowerCase(), a]));
  for (const name of input.externalArtists) {
    // A Spotify credit can list several artists ("A, B"): any of them in the catalogue counts.
    for (const part of name.split(/,|&| feat\.? | ft\.? | x /i)) {
      const a = byName.get(part.trim().toLowerCase());
      if (a) artists.add(a, W.externalArtist, "external");
    }
  }
  return { artists, genres, moods };
}

export function tasteProfile(input: TasteInput, catalogueArtists: readonly TagRef[] = []): TasteProfile {
  const t = tallies(input, catalogueArtists);
  return { artists: t.artists.sorted().slice(0, TOP), genres: t.genres.sorted().slice(0, TOP), moods: t.moods.sorted().slice(0, TOP) };
}

export function pickAtmosphere(profile: TasteProfile): Atmosphere | null {
  const mood = profile.moods.find((m) => m.slug in ATMOSPHERES);
  if (mood) return { name: mood.slug as AtmosphereName, from: { kind: "mood", slug: mood.slug, name: mood.name }, ...ATMOSPHERES[mood.slug as AtmosphereName] };
  const genre = profile.genres.find((g) => g.slug in GENRE_ATMOSPHERE);
  if (genre) {
    const name = GENRE_ATMOSPHERE[genre.slug];
    return { name, from: { kind: "genre", slug: genre.slug, name: genre.name }, ...ATMOSPHERES[name] };
  }
  return null;
}

function describe(signal: Signal): string {
  const parts: string[] = [];
  if (signal.favourite) parts.push("a favourite");
  if (signal.saved) parts.push(`${signal.saved} saved song${signal.saved === 1 ? "" : "s"}`);
  if (signal.playlist) parts.push(`${signal.playlist} playlist song${signal.playlist === 1 ? "" : "s"}`);
  if (signal.external) parts.push(`${signal.external} Spotify/YouTube song${signal.external === 1 ? "" : "s"} in your playlists`);
  return parts.join(", ");
}

/**
 * The personalized hero for an eligible listener, or null when there is nothing to personalize
 * with (no favourites and no catalogue songs in their library): the default hero then.
 */
export function buildPersonalHero(
  input: TasteInput,
  catalogue: readonly SongFacts[],
  defaults: readonly Artwork[],
  opts: { explicitAllowed: boolean },
): PersonalHero | null {
  const catalogueArtists = [...new Map(catalogue.map((s) => [s.artist.slug, s.artist])).values()];
  const t = tallies(input, catalogueArtists);
  const profile = { artists: t.artists.sorted().slice(0, TOP), genres: t.genres.sorted().slice(0, TOP), moods: t.moods.sorted().slice(0, TOP) };
  if (!profile.artists.length && !profile.genres.length && !profile.moods.length) return null;
  const atmosphere = pickAtmosphere(profile);

  // Score every catalogue song against the whole profile (not only the top 3, so a long tail still counts).
  const scored = catalogue
    .filter((s) => opts.explicitAllowed || !s.explicit)
    .map((s) => {
      const artist = t.artists.score(s.artist.slug);
      const genre = s.genres.reduce((n, g) => n + t.genres.score(g.slug), 0);
      const mood = s.moods.reduce((n, m) => n + t.moods.score(m.slug), 0);
      return { s, score: artist + genre + mood, artist, genre, mood };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || (b.s.publishedAt ?? "").localeCompare(a.s.publishedAt ?? "") || a.s.id.localeCompare(b.s.id))
    .slice(0, MAX_FEATURED);

  const reasonFor = (x: (typeof scored)[number]): string => {
    // The strongest single reason, named.
    const bestGenre = x.s.genres.map((g) => t.genres.get(g.slug)).filter((p): p is Preference => !!p).sort(byScoreThenName)[0];
    const bestMood = x.s.moods.map((m) => t.moods.get(m.slug)).filter((p): p is Preference => !!p).sort(byScoreThenName)[0];
    const artistPref = t.artists.get(x.s.artist.slug);
    const options: [number, string][] = [];
    if (artistPref) options.push([x.artist, `By ${artistPref.name} (${describe(artistPref.because)})`]);
    if (bestGenre) options.push([t.genres.score(bestGenre.slug), `${bestGenre.name} (${describe(bestGenre.because)})`]);
    if (bestMood) options.push([t.moods.score(bestMood.slug), `${bestMood.name} mood (${describe(bestMood.because)})`]);
    options.sort((a, b) => b[0] - a[0]);
    return options[0]?.[1] ?? "";
  };

  const featured = scored.map((x) => ({
    id: x.s.id,
    title: x.s.title,
    artist: x.s.artist.name,
    score: x.score,
    reason: reasonFor(x),
    artworkUrl: x.s.artwork?.url ?? null,
  }));

  // Collage: cover art into the square slots, in collage order; everything else keeps its slot.
  const withArt = scored.filter((x) => x.s.artwork);
  const slots = squareSlots(defaults);
  const palettes = atmosphere?.palettes ?? null;
  const artworks: HeroTile[] = defaults.map((a, i) => (palettes && !a.src ? { ...a, palette: palettes[i % palettes.length] } : { ...a }));
  withArt.slice(0, slots.length).forEach((x, k) => {
    const slot = slots[k];
    const base = defaults[slot];
    artworks[slot] = {
      // The slot keeps its id (the tile's React key), so swapping in a song never remounts the tile.
      id: base.id,
      songId: x.s.id,
      title: x.s.title,
      artist: x.s.artist.name,
      kind: x.s.albumKind ? KIND[x.s.albumKind] : "Single",
      year: x.s.year ?? base.year,
      ratio: base.ratio,
      motif: base.motif,
      palette: artworks[slot].palette,
      src: x.s.artwork!.url,
      reason: featured[scored.indexOf(x)].reason,
    };
  });

  const named = (list: Preference[]) => list.map((p) => p.name).join(", ");
  const bits = [
    profile.moods.length ? `moods: ${named(profile.moods)}` : "",
    profile.genres.length ? `genres: ${named(profile.genres)}` : "",
    profile.artists.length ? `artists: ${named(profile.artists)}` : "",
  ].filter(Boolean);
  if (!withArt.length && !atmosphere) return null; // nothing visible to change: the default hero
  const mode = withArt.length ? "personal" : "atmosphere";
  return {
    mode,
    profile,
    atmosphere,
    featured,
    artworks,
    initial: withArt.length ? slots[0] : 0,
    summary: `Based on your ${bits.join("; ")}.${mode === "atmosphere" ? " No catalogue songs with artwork match yet, so the hero keeps its artwork in your atmosphere." : ""}`,
  };
}
