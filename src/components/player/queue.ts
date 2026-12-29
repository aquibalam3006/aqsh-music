/**
 * Player queue: pure state and reducer, no audio. The audio element lives in
 * PlayerProvider and follows this state.
 *
 * `queue` keeps the order songs were added in; `order` is the play order
 * (indexes into `queue`), identical to it unless shuffle is on; `pos` is the
 * current position in `order`. `load` increments whenever a track should be
 * (re)loaded, so selecting the same song again restarts it.
 */

import type { ExternalRefSource } from "@/lib/external-ref";
import { baseTitle } from "@/lib/titles";

/** What the player needs to know about a song. Built on the server from published songs. */
export type PlayerTrack = {
  id: string;
  title: string;
  /** Display credit, e.g. "AQSH feat. Mira". */
  artist: string;
  album: string | null;
  artworkUrl: string | null;
  /** From the database, shown before the audio's own metadata has loaded. */
  durationMs: number | null;
  /** Marked explicit in the catalogue: left out for listeners who turned explicit songs off. */
  explicit?: boolean;
  /** A Spotify track or YouTube video: played only in that service's own player (ExternalPlayer), never by the audio element. */
  external?: { source: ExternalRefSource; externalId: string };
};

export type RepeatMode = "off" | "all" | "one";

export type QueueState = {
  queue: PlayerTrack[];
  order: number[];
  pos: number;
  shuffle: boolean;
  repeat: RepeatMode;
  /** Whether the track selected by the last `load` should start playing. */
  autoplay: boolean;
  load: number;
};

export type QueueAction =
  | { type: "load"; tracks: PlayerTrack[]; index: number; autoplay: boolean; seed: number; modes?: { shuffle: boolean; repeat: RepeatMode } }
  | { type: "jump"; pos: number }
  /**
   * `skip`: ids of songs known to be unavailable, passed over. `auto`: the current song ended by itself.
   * `hold`: select the next song but don't start it (the listener turned autoplay off).
   */
  | { type: "next"; auto: boolean; seed: number; skip?: readonly string[]; hold?: boolean }
  | { type: "prev"; skip?: readonly string[] }
  | { type: "shuffle"; seed: number }
  | { type: "repeat" }
  | { type: "enqueue"; track: PlayerTrack }
  /** Add related songs at the end, leaving out what is queued already (other versions of it too). */
  | { type: "extend"; tracks: PlayerTrack[] }
  | { type: "remove"; pos: number }
  /** Remove every queued song with one of these ids, except the one playing now. */
  | { type: "drop"; ids: readonly string[] };

export const emptyQueue: QueueState = { queue: [], order: [], pos: 0, shuffle: false, repeat: "off", autoplay: false, load: 0 };

/** Small seeded PRNG, so the reducer stays pure: randomness arrives as a seed in the action. */
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A shuffled play order of 0..n-1, starting with `first` when it is given (>= 0). */
export function shuffledOrder(n: number, first: number, seed: number): number[] {
  const rand = mulberry32(seed);
  const rest = Array.from({ length: n }, (_, i) => i).filter((i) => i !== first);
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [rest[i], rest[j]] = [rest[j], rest[i]];
  }
  return first >= 0 ? [first, ...rest] : rest;
}

const identity = (n: number) => Array.from({ length: n }, (_, i) => i);

export const currentTrack = (s: QueueState): PlayerTrack | null => s.queue[s.order[s.pos]] ?? null;

const playableAt = (s: QueueState, order: number[], p: number, skip: readonly string[]) => {
  const t = s.queue[order[p]];
  return !!t && !skip.includes(t.id);
};
/** First playable position in `order` from `from` going in `step` direction, or -1. */
function findPlayable(s: QueueState, order: number[], from: number, step: 1 | -1, skip: readonly string[]): number {
  for (let p = from; p >= 0 && p < order.length; p += step) if (playableAt(s, order, p, skip)) return p;
  return -1;
}

export const canGoNext = (s: QueueState, skip: readonly string[] = []) =>
  findPlayable(s, s.order, s.pos + 1, 1, skip) >= 0 ||
  (s.repeat === "all" && s.order.some((_, p) => playableAt(s, s.order, p, skip)));

export function queueReducer(s: QueueState, a: QueueAction): QueueState {
  const n = s.order.length;
  switch (a.type) {
    case "load": {
      const tracks = a.tracks.filter((t, i, all) => all.findIndex((u) => u.id === t.id) === i);
      if (tracks.length === 0) return { ...emptyQueue, shuffle: s.shuffle, repeat: s.repeat, load: s.load + 1 };
      const index = Math.min(Math.max(a.index, 0), tracks.length - 1);
      const { shuffle, repeat } = a.modes ?? s;
      const order = shuffle ? shuffledOrder(tracks.length, index, a.seed) : identity(tracks.length);
      return { ...s, shuffle, repeat, queue: tracks, order, pos: shuffle ? 0 : index, autoplay: a.autoplay, load: s.load + 1 };
    }
    case "jump":
      if (a.pos < 0 || a.pos >= n) return s;
      return { ...s, pos: a.pos, autoplay: true, load: s.load + 1 };
    case "next": {
      if (n === 0) return s;
      const skip = a.skip ?? [];
      const go = !a.hold;
      const ahead = findPlayable(s, s.order, s.pos + 1, 1, skip);
      if (ahead >= 0) return { ...s, pos: ahead, autoplay: go, load: s.load + 1 };
      if (s.repeat === "all") {
        let order = s.order;
        if (s.shuffle && n > 1) {
          // A fresh shuffle for the next round, never repeating the song that just ended.
          order = shuffledOrder(n, -1, a.seed);
          if (order[0] === s.order[s.pos]) [order[0], order[1]] = [order[1], order[0]];
        }
        const first = findPlayable(s, order, 0, 1, skip);
        if (first >= 0) return { ...s, order, pos: first, autoplay: go, load: s.load + 1 };
      }
      // The last song ended with repeat off: back to the first playable song, paused.
      if (a.auto) {
        const first = findPlayable(s, s.order, 0, 1, skip);
        return { ...s, pos: first >= 0 ? first : s.pos, autoplay: false, load: s.load + 1 };
      }
      return s;
    }
    case "prev": {
      if (n === 0) return s;
      const skip = a.skip ?? [];
      const behind = findPlayable(s, s.order, s.pos - 1, -1, skip);
      if (behind >= 0) return { ...s, pos: behind, autoplay: true, load: s.load + 1 };
      if (s.repeat === "all") {
        const last = findPlayable(s, s.order, n - 1, -1, skip);
        if (last >= 0 && last !== s.pos) return { ...s, pos: last, autoplay: true, load: s.load + 1 };
      }
      return s;
    }
    case "shuffle": {
      // The current song keeps playing; only what comes after it changes.
      const cur = s.order[s.pos] ?? 0;
      if (s.shuffle) return { ...s, shuffle: false, order: identity(n), pos: n ? cur : 0 };
      return { ...s, shuffle: true, order: n ? shuffledOrder(n, cur, a.seed) : [], pos: 0 };
    }
    case "repeat":
      return { ...s, repeat: s.repeat === "off" ? "all" : s.repeat === "all" ? "one" : "off" };
    case "enqueue": {
      if (s.queue.some((t) => t.id === a.track.id)) return s;
      const queue = [...s.queue, a.track];
      const order = [...s.order, queue.length - 1];
      if (n === 0) return { ...s, queue, order, pos: 0, autoplay: false, load: s.load + 1 };
      return { ...s, queue, order };
    }
    case "extend": {
      const titles = new Set(s.queue.map((t) => baseTitle(t.title)));
      // A video's title often starts with the artist ("Alan Walker - Faded"), so it says nothing here: the server has sorted those out.
      const version = (t: PlayerTrack) => t.external?.source !== "youtube" && titles.has(baseTitle(t.title));
      const fresh = a.tracks.filter((t) => !s.queue.some((u) => u.id === t.id) && !version(t));
      if (n === 0 || fresh.length === 0) return s;
      return { ...s, queue: [...s.queue, ...fresh], order: [...s.order, ...fresh.map((_, i) => s.queue.length + i)] };
    }
    case "remove": {
      // The playing song can't be removed; everything else can.
      if (a.pos === s.pos || a.pos < 0 || a.pos >= n) return s;
      const qi = s.order[a.pos];
      return {
        ...s,
        queue: s.queue.filter((_, i) => i !== qi),
        order: s.order.filter((_, p) => p !== a.pos).map((i) => (i > qi ? i - 1 : i)),
        pos: a.pos < s.pos ? s.pos - 1 : s.pos,
      };
    }
    case "drop": {
      let next = s;
      for (let p = n - 1; p >= 0; p--) {
        const t = s.queue[s.order[p]];
        if (t && p !== s.pos && a.ids.includes(t.id)) next = queueReducer(next, { type: "remove", pos: p });
      }
      return next;
    }
  }
}

export const canGoPrev = (s: QueueState, skip: readonly string[] = []) =>
  findPlayable(s, s.order, s.pos - 1, -1, skip) >= 0 ||
  (s.repeat === "all" && findPlayable(s, s.order, s.order.length - 1, -1, skip) > s.pos);
