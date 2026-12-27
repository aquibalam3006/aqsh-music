/**
 * Artworks shown in the hero collage.
 *
 * Every entry is a temporary placeholder until the real music library is
 * available. `motif` and `palette` draw generated album-style artwork; add
 * `src` (for example "/artworks/sodium.jpg" in /public) and it replaces the
 * generated art. Keep `ratio` equal to the image's real width / height.
 *
 * The first one is the AQSH logo itself (brand/make-logo.mjs), shown in front on arrival.
 *
 * Order and ratios define the collage composition: change them deliberately.
 */

export type ArtworkKind = "Single" | "EP" | "Album" | "Music Video" | "Live" | "Artist" | "Song";

/**
 * Generated placeholder styles.
 * Covers: vinyl, waveform, split, orb.
 * Music photography: bokeh (stage lights), beam (spotlight), haze, horizon.
 * Artist visuals: silhouette.
 */
export type Motif =
  | "vinyl"
  | "waveform"
  | "split"
  | "orb"
  | "bokeh"
  | "beam"
  | "haze"
  | "horizon"
  | "silhouette";

/** Background, mid tone, highlight: 6-digit hex values. */
export type Palette = readonly [string, string, string];

export type Artwork = {
  id: string;
  title: string;
  /** Credited artist; defaults to the site's artist name (site.name). */
  artist?: string;
  kind: ArtworkKind;
  /** Left out for songs whose year isn't known. */
  year?: number;
  /** Width / height. */
  ratio: number;
  motif: Motif;
  palette: Palette;
  src?: string;
};

/**
 * Palettes built around the site theme: black, white, lime and pink.
 */
const P = {
  charcoal: ["#0c0d0a", "#2c3614", "#c8f73c"],
  fog: ["#17191a", "#4a4f4c", "#ffffff"],
  rose: ["#1c0a14", "#8c2d5f", "#ff8cc6"],
  mauve: ["#160d14", "#5d2f4c", "#ffb3d9"],
  smoke: ["#0c0d0d", "#2f3231", "#b9bdb8"],
  dusk: ["#0f1012", "#3a3f33", "#dcf79a"],
  ember: ["#190c12", "#b0386f", "#ffd3e8"],
  slate: ["#0f1111", "#4d5450", "#e6eae4"],
  blush: ["#ffe3f1", "#ff8cc6", "#2a0d1b"],
  ash: ["#eef7d3", "#a9cf3a", "#1b2208"],
} as const satisfies Record<string, Palette>;

const WIDE = 16 / 9;
const SCOPE = 2.39;
const SQUARE = 1;
const PHOTO = 3 / 2;
const PORTRAIT = 4 / 5;

export const artworks: readonly Artwork[] = [
  { id: "aqsh-music", title: "AQSH Music", kind: "Artist", year: 2026, ratio: WIDE, motif: "silhouette", palette: P.rose, src: "/brand/aqsh-logo-lime.jpg" },
  { id: "night-bus-hymns", title: "Night Bus Hymns", kind: "Album", year: 2025, ratio: SQUARE, motif: "vinyl", palette: P.charcoal },
  { id: "sodium", title: "Sodium", kind: "Single", year: 2025, ratio: SQUARE, motif: "split", palette: P.ember },
  { id: "glasshouse", title: "Glasshouse", kind: "Music Video", year: 2024, ratio: SCOPE, motif: "horizon", palette: P.slate },
  { id: "saffron-static", title: "Saffron Static", kind: "EP", year: 2024, ratio: SQUARE, motif: "waveform", palette: P.mauve },
  { id: "blue-room-sessions", title: "Blue Room Sessions", kind: "Live", year: 2025, ratio: PHOTO, motif: "bokeh", palette: P.dusk },
  { id: "paper-moons", title: "Paper Moons", kind: "Single", year: 2023, ratio: SQUARE, motif: "orb", palette: P.blush },
  { id: "monsoon-choir", title: "Monsoon Choir", kind: "Music Video", year: 2023, ratio: WIDE, motif: "haze", palette: P.fog },
  { id: "velvet-machine", title: "Velvet Machine", kind: "Album", year: 2022, ratio: SQUARE, motif: "vinyl", palette: P.rose },
  { id: "slow-orbit", title: "Slow Orbit", kind: "Live", year: 2024, ratio: PORTRAIT, motif: "silhouette", palette: P.smoke },
  { id: "signal-noise", title: "Signal / Noise", kind: "Single", year: 2026, ratio: SQUARE, motif: "waveform", palette: P.charcoal },
  { id: "low-light-prayer", title: "Low Light Prayer", kind: "Music Video", year: 2025, ratio: SCOPE, motif: "beam", palette: P.mauve },
  { id: "tape-hiss", title: "Tape Hiss", kind: "EP", year: 2021, ratio: SQUARE, motif: "vinyl", palette: P.ash },
  { id: "coastline", title: "Coastline", kind: "Live", year: 2023, ratio: PHOTO, motif: "horizon", palette: P.fog },
  { id: "halogen", title: "Halogen", kind: "Single", year: 2024, ratio: SQUARE, motif: "orb", palette: P.ember },
  { id: "small-hours", title: "Small Hours", kind: "Music Video", year: 2022, ratio: WIDE, motif: "bokeh", palette: P.rose },
  { id: "dust-and-brass", title: "Dust & Brass", kind: "Album", year: 2020, ratio: SQUARE, motif: "haze", palette: P.ember },
  { id: "heatwave", title: "Heatwave", kind: "Single", year: 2021, ratio: SQUARE, motif: "split", palette: P.rose },
  { id: "second-sun", title: "Second Sun", kind: "Music Video", year: 2024, ratio: WIDE, motif: "orb", palette: P.dusk },
  { id: "fog-lights", title: "Fog Lights", kind: "Live", year: 2022, ratio: PORTRAIT, motif: "bokeh", palette: P.slate },
  { id: "overpass", title: "Overpass", kind: "Single", year: 2020, ratio: SQUARE, motif: "beam", palette: P.smoke },
  { id: "ember", title: "Ember", kind: "EP", year: 2023, ratio: SQUARE, motif: "silhouette", palette: P.ember },
  { id: "quiet-engine", title: "Quiet Engine", kind: "Music Video", year: 2021, ratio: SCOPE, motif: "haze", palette: P.smoke },
  { id: "rooftop-static", title: "Rooftop Static", kind: "Live", year: 2026, ratio: PHOTO, motif: "silhouette", palette: P.dusk },
  { id: "long-exposure", title: "Long Exposure", kind: "Album", year: 2019, ratio: SQUARE, motif: "horizon", palette: P.blush },
  { id: "satellite-love", title: "Satellite Love", kind: "Single", year: 2022, ratio: SQUARE, motif: "vinyl", palette: P.dusk },
  { id: "undertow", title: "Undertow", kind: "Music Video", year: 2020, ratio: WIDE, motif: "beam", palette: P.fog },
  { id: "low-tide-radio", title: "Low Tide Radio", kind: "EP", year: 2019, ratio: SQUARE, motif: "waveform", palette: P.ash },
];
