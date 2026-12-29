"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { flushSync } from "react-dom";
import {
  canGoNext,
  canGoPrev,
  currentTrack,
  emptyQueue,
  queueReducer,
  type PlayerTrack,
  type RepeatMode,
} from "./queue";

/**
 * One <audio> element for the whole public site, living in the (site) layout,
 * so playback carries on across page navigation. Components reach it through
 * usePlayer(). Audio is streamed from /api/songs/<id>/playback?redirect (a
 * short-lived signed URL, see Phase 3.3).
 *
 * Rules:
 * - Never plays on its own. Audio starts only after the visitor has used a
 *   control (`interacted`); until then nothing is even fetched. A restored
 *   session comes back paused.
 * - Errors are sorted out by asking the playback route: 404 means the song
 *   was deleted or unpublished (marked unavailable and skipped), 200 means the
 *   signed URL expired or the network hiccuped (fetched fresh once), anything
 *   else is a loading error the visitor can retry with play.
 *
 * Uploads keep playing with the tab in the background or the phone locked. The
 * next song has to start within the `ended` event itself: a phone may suspend
 * the page as soon as nothing is playing.
 *
 * Time and progress are not React state: they change many times a second, so
 * the UI reads them through clock() (see usePlayhead in MusicPlayer).
 */

/** Prev restarts the current song instead when it has played longer than this (s). */
const RESTART_THRESHOLD = 3;
/** A requested song that hasn't started after this long (ms) counts as a loading error. */
const LOAD_TIMEOUT = 20_000;
/** How long the "no longer available" message shows before the player moves on (ms). */
const SKIP_DELAY = 1_600;
const VOLUME_KEY = "aqsh-player";
const SESSION_KEY = "aqsh-player-session";

type Failure = { load: number; message: string };
type SavedSession = { id: string; time: number; shuffle: boolean; repeat: RepeatMode };

export type PlayerApi = {
  audioRef: RefObject<HTMLAudioElement | null>;
  /** Where the current song is now, in seconds, whichever player it is playing in. */
  clock: () => number;
  current: PlayerTrack | null;
  /** The queue in play order, and the current song's position in it. */
  upcoming: PlayerTrack[];
  position: number;
  /** Ids of queued songs found to be deleted or unpublished. */
  unavailable: readonly string[];
  shuffle: boolean;
  repeat: RepeatMode;
  playing: boolean;
  buffering: boolean;
  /** Seconds; the audio's own once known, else the database's. */
  duration: number;
  volume: number;
  muted: boolean;
  error: string | null;
  canNext: boolean;
  /** Changes whenever a song is (re)selected, and whether that selection should start by itself. */
  loadKey: number;
  autoplay: boolean;
  /** Changes whenever the listener starts a new queue from a page (the player box opens). */
  openKey: number;
  /** The site's own published songs (as the listener may hear them), for the home page. */
  uploads: readonly PlayerTrack[];
  setUploads: (tracks: PlayerTrack[]) => void;
  /** Something has been played since the page loaded. */
  started: boolean;
  /** Spotify and YouTube songs: how the player reaches their embed, and what the embed reports back. */
  embed: EmbedApi;
  /** Replace the queue. Starts `index` unless autoplay is false (and never before the visitor has interacted). */
  playQueue: (tracks: PlayerTrack[], index?: number, autoplay?: boolean, modes?: { shuffle: boolean; repeat: RepeatMode }) => void;
  /** Fill an empty player with the library, restoring the last session's song, position and modes, paused. */
  restore: (tracks: PlayerTrack[]) => void;
  /** Play one song found by searching, then songs related to it (/api/me/related), for as long as there are any. */
  playRelated: (track: PlayerTrack) => void;
  enqueue: (track: PlayerTrack) => void;
  remove: (position: number) => void;
  /** Take these songs out of the queue (all but the one playing now). */
  drop: (ids: readonly string[]) => void;
  /** Whether a song that ends leads straight into the next (the listener's autoplay preference). */
  setAutoAdvance: (on: boolean) => void;
  jump: (position: number) => void;
  play: () => void;
  pause: () => void;
  toggle: () => void;
  /**
   * The listener is about to press play (pointer over / focus on the button): fetch the current
   * song's address and metadata now, so playback starts sooner. Nothing plays. (Phase 5.4)
   */
  prime: () => void;
  next: () => void;
  prev: () => void;
  seek: (seconds: number) => void;
  setVolume: (volume: number) => void;
  toggleMute: () => void;
  toggleShuffle: () => void;
  cycleRepeat: () => void;
};

export type EmbedControl = { play: () => void; pause: () => void; seek: (seconds: number) => void };
export type EmbedApi = {
  control: RefObject<EmbedControl | null>;
  onPlaying: () => void;
  onPaused: () => void;
  onEnded: () => void;
  /** Where the embed is, in seconds. A preview reports the preview's own length. */
  onProgress: (position: number, duration: number, playing: boolean) => void;
  /** `skip`: this one can't be played (as opposed to the service being out of reach), so move on. */
  onError: (message: string, skip: boolean) => void;
};

const PlayerContext = createContext<PlayerApi | null>(null);

export function usePlayer(): PlayerApi {
  const api = useContext(PlayerContext);
  if (!api) throw new Error("usePlayer() needs a <PlayerProvider> above it.");
  return api;
}

const playbackPath = (id: string) => `/api/songs/${encodeURIComponent(id)}/playback`;
const playbackUrl = (id: string, bust?: number) => `${playbackPath(id)}?redirect${bust ? `&t=${bust}` : ""}`;
const seed = () => Math.floor(Math.random() * 2 ** 32);

function readJson<T>(key: string): T | null {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null") as T | null;
  } catch {
    return null;
  }
}
function writeJson(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {}
}

export function PlayerProvider({ children }: { children: ReactNode }) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [state, dispatch] = useReducer(queueReducer, emptyQueue);
  const [playing, setPlaying] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [mediaDuration, setMediaDuration] = useState<{ id: string; seconds: number } | null>(null);
  const [volume, setVolumeState] = useState(1);
  const [muted, setMuted] = useState(false);
  const [unavailable, setUnavailable] = useState<string[]>([]);
  const [started, setStarted] = useState(false);
  const [openKey, setOpenKey] = useState(0);
  const [uploads, setUploads] = useState<PlayerTrack[]>([]);
  /** The current queue began with a searched song and goes on with related ones; its number tells queues apart. */
  const [radio, setRadio] = useState(0);
  const radioRef = useRef({ id: 0, asked: new Set<string>(), page: 0, waiting: false });
  const [finding, setFinding] = useState(false);
  const embedControl = useRef<EmbedControl | null>(null);
  /** The embed's last reported position; it counts on by itself between reports. */
  const embedClock = useRef({ id: "", position: 0, at: 0, playing: false });
  // Errors belong to one load of one track, so a new selection clears them without a reset.
  const [failure, setFailure] = useState<Failure | null>(null);

  const current = currentTrack(state);
  /** Id of the track whose audio is set as the element's src, or null. */
  const loaded = useRef<string | null>(null);
  /** Where to seek once metadata arrives (a seek before loading, a retry, or a restored session). */
  const pendingSeek = useRef<number | null>(null);
  /** The visitor has used a control: only then may audio start. */
  const interacted = useRef(false);
  /** The visitor wants sound: set by play, cleared by pause. Survives errors, unlike `paused`. */
  const wanted = useRef(false);
  const retried = useRef(false);
  /** Off: when a song ends, the next one is selected but not started. */
  const autoAdvance = useRef(true);
  const latest = useRef({ state, current, unavailable, finding });
  useEffect(() => {
    latest.current = { state, current, unavailable, finding };
  });

  /** Point the element at a track's audio, optionally playing it. */
  const start = useCallback((track: PlayerTrack, { play = true, at = null as number | null, bust = 0 } = {}) => {
    const audio = audioRef.current;
    if (!audio) return;
    loaded.current = track.id;
    pendingSeek.current = at;
    audio.src = playbackUrl(track.id, bust);
    if (play && interacted.current) {
      wanted.current = true;
      audio.play().catch((e: unknown) => {
        // AbortError: superseded by another load. NotAllowedError: the browser wants a gesture first.
        if (e instanceof DOMException && e.name === "NotAllowedError") wanted.current = false;
      });
    } else {
      audio.preload = "metadata";
      audio.load();
    }
  }, []);

  /** Move on from a song that can't play, if the visitor was listening. */
  const skipFrom = useCallback((id: string) => {
    window.setTimeout(() => {
      const { current: now, unavailable: gone } = latest.current;
      if (now?.id !== id || !wanted.current) return;
      dispatch({ type: "next", auto: true, seed: seed(), skip: [...gone, id] });
    }, SKIP_DELAY);
  }, []);

  // Follow the selected track. A paused selection loads nothing until play.
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    retried.current = false;
    if (current && !current.external && state.autoplay && interacted.current) {
      if (unavailable.includes(current.id)) {
        // Selected by repeat or a wrap-around: the bar says so (see `error`), then moves on.
        skipFrom(current.id);
        return;
      }
      start(current);
    } else {
      // A Spotify or YouTube song: the audio element rests, and its own player follows `loadKey`.
      if (!state.autoplay) wanted.current = false;
      if (loaded.current !== null) {
        audio.pause();
        audio.removeAttribute("src");
        audio.load();
        loaded.current = null;
      }
    }
    // `load` changes on every selection, including the same song again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.id, state.load, start]);

  // Repeat one is the element's own loop, so the song restarts gaplessly and `ended` never fires.
  useEffect(() => {
    if (audioRef.current) audioRef.current.loop = state.repeat === "one";
  }, [state.repeat]);

  // Element events → React state.
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    let watchdog = 0;
    const clearWatchdog = () => window.clearTimeout(watchdog);
    const armWatchdog = () => {
      clearWatchdog();
      if (!wanted.current) return;
      const { state: s } = latest.current;
      const id = loaded.current;
      watchdog = window.setTimeout(() => {
        if (loaded.current !== id || !wanted.current || (!audio.paused && audio.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA)) return;
        // Locked phone or another tab: nobody is there to press play again, so keep waiting for the network.
        if (document.hidden) return armWatchdog();
        audio.pause();
        setBuffering(false);
        setFailure({ load: s.load, message: "This song is taking too long to load. Press play to try again." });
      }, LOAD_TIMEOUT);
    };

    const onPlay = () => {
      setPlaying(true);
      setStarted(true);
    };
    const onPause = () => {
      setPlaying(false);
      setBuffering(false);
      clearWatchdog();
    };
    const onWaiting = () => {
      setBuffering(true);
      armWatchdog();
    };
    const onPlaying = () => {
      setBuffering(false);
      clearWatchdog();
      retried.current = false;
    };
    const onMeta = () => {
      const id = loaded.current;
      if (id && Number.isFinite(audio.duration)) setMediaDuration({ id, seconds: audio.duration });
      if (pendingSeek.current !== null) {
        audio.currentTime = Math.min(pendingSeek.current, audio.duration || pendingSeek.current);
        pendingSeek.current = null;
      }
    };
    // flushSync: the effect that starts the next song runs before this event is over (see the top of the file).
    const onEnded = () =>
      flushSync(() => dispatch({ type: "next", auto: true, seed: seed(), skip: latest.current.unavailable, hold: !autoAdvance.current }));
    const onVolume = () => {
      setVolumeState(audio.volume);
      setMuted(audio.muted);
      writeJson(VOLUME_KEY, { volume: audio.volume, muted: audio.muted });
    };
    const onError = async () => {
      const { state: s, current: track } = latest.current;
      if (!track || loaded.current !== track.id || !audio.getAttribute("src")) return;
      clearWatchdog();
      const at = audio.currentTime || pendingSeek.current;
      // Ask the route why: it answers 404 for songs that were deleted or unpublished.
      let status: number | null = null;
      try {
        status = (await fetch(playbackPath(track.id), { cache: "no-store" })).status;
      } catch {}
      if (latest.current.current?.id !== track.id || loaded.current !== track.id) return; // moved on meanwhile
      if (status === 404) {
        setUnavailable((list) => (list.includes(track.id) ? list : [...list, track.id]));
        setBuffering(false);
        setPlaying(false);
        skipFrom(track.id);
        return;
      }
      // Still published: most likely the signed URL expired (1 h). Fetch a fresh one once, and resume.
      if (status === 200 && !retried.current) {
        retried.current = true;
        start(track, { play: wanted.current, at, bust: Date.now() });
        return;
      }
      setBuffering(false);
      setPlaying(false);
      setFailure({
        load: s.load,
        message:
          status === null
            ? "Couldn't reach the music server. Check your connection, then press play."
            : "This song couldn't be loaded. Press play to try again.",
      });
    };
    const events: [string, () => void][] = [
      ["play", onPlay],
      ["pause", onPause],
      ["waiting", onWaiting],
      ["loadstart", armWatchdog],
      ["playing", onPlaying],
      ["loadedmetadata", onMeta],
      ["durationchange", onMeta],
      ["ended", onEnded],
      ["volumechange", onVolume],
      ["error", () => void onError()],
      ["emptied", clearWatchdog],
    ];
    for (const [name, fn] of events) audio.addEventListener(name, fn);

    // Restore the visitor's volume. Some browsers (iOS) fix volume to the hardware buttons:
    // mark that so the slider can hide.
    const saved = readJson<{ volume?: unknown; muted?: unknown }>(VOLUME_KEY);
    if (typeof saved?.volume === "number" && saved.volume >= 0 && saved.volume <= 1) audio.volume = saved.volume;
    if (typeof saved?.muted === "boolean") audio.muted = saved.muted;
    const before = audio.volume;
    audio.volume = before === 1 ? 0.5 : 1;
    if (audio.volume === before) document.documentElement.dataset.fixedVolume = "";
    audio.volume = before;

    return () => {
      clearWatchdog();
      for (const [name, fn] of events) audio.removeEventListener(name, fn);
    };
  }, [start, skipFrom]);

  // Remember the song, position and modes, so a reload or a later visit comes back to them (paused).
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const save = () => {
      const { state: s, current: track } = latest.current;
      if (!track || track.external) return; // a reload comes back to the site's own songs
      const time = loaded.current === track.id ? audio.currentTime : (pendingSeek.current ?? 0);
      writeJson(SESSION_KEY, { id: track.id, time: Math.round(time * 10) / 10, shuffle: s.shuffle, repeat: s.repeat } satisfies SavedSession);
    };
    let last = 0;
    const onTime = () => {
      if (Date.now() - last < 2000) return;
      last = Date.now();
      save();
    };
    audio.addEventListener("timeupdate", onTime);
    audio.addEventListener("pause", save);
    audio.addEventListener("seeked", save);
    window.addEventListener("pagehide", save);
    return () => {
      audio.removeEventListener("timeupdate", onTime);
      audio.removeEventListener("pause", save);
      audio.removeEventListener("seeked", save);
      window.removeEventListener("pagehide", save);
    };
  }, []);
  useEffect(() => {
    if (!current || current.external) return;
    const saved = readJson<SavedSession>(SESSION_KEY);
    const time = saved?.id === current.id ? saved.time : 0;
    writeJson(SESSION_KEY, { id: current.id, time, shuffle: state.shuffle, repeat: state.repeat } satisfies SavedSession);
  }, [current, state.shuffle, state.repeat]);

  const play = useCallback(() => {
    const audio = audioRef.current;
    const track = latest.current.current;
    if (!audio || !track) return;
    interacted.current = true;
    wanted.current = true;
    if (latest.current.unavailable.includes(track.id)) {
      dispatch({ type: "next", auto: false, seed: seed(), skip: latest.current.unavailable });
      return;
    }
    if (track.external) return embedControl.current?.play();
    // Not loaded yet, or a failed load: (re)fetch a fresh URL, keeping the position.
    if (loaded.current !== track.id || !audio.getAttribute("src") || audio.error) {
      const at = loaded.current === track.id && audio.currentTime ? audio.currentTime : pendingSeek.current;
      retried.current = false;
      start(track, { at, bust: audio.error ? Date.now() : 0 });
      setFailure(null);
    } else audio.play().catch(() => {});
  }, [start]);
  const pause = useCallback(() => {
    wanted.current = false;
    if (latest.current.current?.external) embedControl.current?.pause();
    audioRef.current?.pause();
  }, []);
  const prime = useCallback(() => {
    const audio = audioRef.current;
    const track = latest.current.current;
    if (!audio || !track || track.external || latest.current.unavailable.includes(track.id)) return;
    if (loaded.current === track.id && audio.getAttribute("src")) return; // loaded, loading, or failed: a failed load is retried by play, which also clears the message
    start(track, { play: false, at: pendingSeek.current });
  }, [start]);
  const toggle = useCallback(() => {
    if (latest.current.current?.external ? playing : audioRef.current && !audioRef.current.paused) pause();
    else play();
  }, [play, pause, playing]);

  const seek = useCallback(
    (seconds: number) => {
      const audio = audioRef.current;
      const track = latest.current.current;
      if (!audio || !track) return;
      const t = Math.max(0, seconds);
      if (track.external) {
        embedControl.current?.seek(t);
        embedClock.current = { ...embedClock.current, id: track.id, position: t, at: performance.now() };
        return;
      }
      if (loaded.current === track.id && audio.readyState >= HTMLMediaElement.HAVE_METADATA) audio.currentTime = t;
      // Not loaded yet: fetch metadata now and seek once it arrives, without starting playback.
      else start(track, { play: false, at: t });
    },
    [start],
  );

  const clock = useCallback(() => {
    const track = latest.current.current;
    if (!track) return 0;
    if (track.external) {
      const c = embedClock.current;
      if (c.id !== track.id) return 0;
      return c.position + (c.playing ? (performance.now() - c.at) / 1000 : 0);
    }
    // A different song's audio may still be in the element until the new one loads.
    // Before loading, show where a restored session will resume.
    const audio = audioRef.current;
    return audio?.getAttribute("src")?.includes(track.id) ? audio.currentTime : (pendingSeek.current ?? 0);
  }, []);

  const next = useCallback(() => {
    interacted.current = true;
    wanted.current = true;
    const { state: s, unavailable: gone, finding: soon } = latest.current;
    // The related songs are on their way: go on as soon as they are here.
    if (soon && s.pos === s.order.length - 1) {
      radioRef.current.waiting = true;
      return;
    }
    dispatch({ type: "next", auto: false, seed: seed(), skip: gone });
  }, []);
  const prev = useCallback(() => {
    interacted.current = true;
    const audio = audioRef.current;
    const { state: s, unavailable: gone } = latest.current;
    if (currentTrack(s)?.external) {
      if (clock() > RESTART_THRESHOLD || !canGoPrev(s, gone)) return seek(0);
    } else if (audio && (audio.currentTime > RESTART_THRESHOLD || !canGoPrev(s, gone))) {
      if (loaded.current) audio.currentTime = 0;
      else pendingSeek.current = null;
      return;
    }
    wanted.current = true;
    dispatch({ type: "prev", skip: gone });
  }, [clock, seek]);

  const setVolume = useCallback((v: number) => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.volume = Math.min(Math.max(v, 0), 1);
    audio.muted = audio.volume === 0;
  }, []);
  const toggleMute = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.muted || audio.volume === 0) {
      if (audio.volume === 0) audio.volume = 0.5;
      audio.muted = false;
    } else audio.muted = true;
  }, []);

  const playQueue = useCallback((tracks: PlayerTrack[], index = 0, autoplay = true, modes?: { shuffle: boolean; repeat: RepeatMode }) => {
    // Called from a play button (e.g. in the library): that click is the visitor's go-ahead.
    setRadio(0);
    setFinding(false);
    radioRef.current = { id: 0, asked: new Set(), page: 0, waiting: false };
    if (autoplay) {
      interacted.current = true;
      wanted.current = true;
      setOpenKey((k) => k + 1);
    }
    dispatch({ type: "load", tracks, index, autoplay, seed: seed(), modes });
  }, []);
  const playRelated = useCallback(
    (track: PlayerTrack) => {
      playQueue([track], 0);
      radioRef.current.id = Date.now();
      setRadio(radioRef.current.id);
    },
    [playQueue],
  );
  // Near the end of such a queue, ask for songs related to the one playing now.
  const left = state.order.length - 1 - state.pos;
  useEffect(() => {
    const r = radioRef.current;
    if (!radio || r.id !== radio || !current || left > 1 || r.asked.has(current.id)) return;
    if (state.repeat !== "off" && state.queue.length > 1) return; // it goes round instead
    r.asked.add(current.id);
    const { source, externalId } = current.external ?? { source: "aqsh", externalId: current.id };
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the request starts here
    setFinding(true);
    fetch(`/api/me/related?${new URLSearchParams({ source, id: externalId, page: String(r.page++) })}`, { cache: "no-store", signal: AbortSignal.timeout(15_000) })
      .then(async (res) => (res.ok ? ((await res.json()) as { tracks: PlayerTrack[] }).tracks : []))
      .catch(() => [])
      .then((tracks) => {
        if (radioRef.current !== r) return; // another queue was started meanwhile
        setFinding(false);
        dispatch({ type: "extend", tracks });
        if (!r.waiting) return;
        r.waiting = false;
        dispatch({ type: "next", auto: false, seed: seed(), skip: latest.current.unavailable });
      });
  }, [radio, current, left, state.repeat, state.queue.length]);
  const restore = useCallback((tracks: PlayerTrack[]) => {
    const saved = readJson<SavedSession>(SESSION_KEY);
    const index = saved ? tracks.findIndex((t) => t.id === saved.id) : -1;
    const modes =
      saved && typeof saved.shuffle === "boolean" && ["off", "all", "one"].includes(saved.repeat)
        ? { shuffle: saved.shuffle, repeat: saved.repeat }
        : undefined;
    // The saved position applies only to the same song, and only once it loads.
    pendingSeek.current = index >= 0 && typeof saved?.time === "number" && saved.time > 0 ? saved.time : null;
    dispatch({ type: "load", tracks, index: Math.max(index, 0), autoplay: false, seed: seed(), modes });
  }, []);
  const enqueue = useCallback((track: PlayerTrack) => dispatch({ type: "enqueue", track }), []);
  const remove = useCallback((pos: number) => dispatch({ type: "remove", pos }), []);
  const drop = useCallback((ids: readonly string[]) => dispatch({ type: "drop", ids }), []);
  const setAutoAdvance = useCallback((on: boolean) => {
    autoAdvance.current = on;
  }, []);
  const jump = useCallback((pos: number) => {
    interacted.current = true;
    wanted.current = true;
    dispatch({ type: "jump", pos });
  }, []);
  const toggleShuffle = useCallback(() => dispatch({ type: "shuffle", seed: seed() }), []);
  const cycleRepeat = useCallback(() => dispatch({ type: "repeat" }), []);

  // What the Spotify or YouTube player reports (it plays outside the audio element).
  const embed = useMemo<EmbedApi>(
    () => ({
      control: embedControl,
      onPlaying: () => {
        setPlaying(true);
        setStarted(true);
      },
      onPaused: () => {
        embedClock.current = { ...embedClock.current, position: clock(), playing: false };
        setPlaying(false);
      },
      onProgress: (position, duration, isPlaying) => {
        const id = latest.current.current?.id;
        if (!id) return;
        embedClock.current = { id, position, at: performance.now(), playing: isPlaying };
        if (duration > 0) setMediaDuration((d) => (d?.id === id && Math.abs(d.seconds - duration) < 0.5 ? d : { id, seconds: duration }));
      },
      onEnded: () => {
        setPlaying(false);
        const { state: s, unavailable: gone } = latest.current;
        if (s.repeat === "one") dispatch({ type: "jump", pos: s.pos });
        else dispatch({ type: "next", auto: true, seed: seed(), skip: gone, hold: !autoAdvance.current });
      },
      onError: (message, skip) => {
        const { state: s, current: track, unavailable: gone } = latest.current;
        if (!track) return;
        setPlaying(false);
        setFailure({ load: s.load, message });
        if (!skip) return;
        window.setTimeout(() => {
          if (latest.current.state.load === s.load) dispatch({ type: "next", auto: false, seed: seed(), skip: [...gone, track.id] });
        }, SKIP_DELAY * 2);
      },
    }),
    [clock],
  );

  // System media controls (lock screen, keyboard media keys, headphones).
  useEffect(() => {
    if (!("mediaSession" in navigator)) return;
    // An embed announces its own song.
    navigator.mediaSession.metadata = current && !current.external
      ? new MediaMetadata({
          title: current.title,
          artist: current.artist,
          album: current.album ?? "",
          artwork: current.artworkUrl ? [{ src: current.artworkUrl, sizes: "512x512" }] : [],
        })
      : null;
  }, [current]);
  useEffect(() => {
    if (!("mediaSession" in navigator)) return;
    navigator.mediaSession.playbackState = current?.external ? "none" : playing ? "playing" : current ? "paused" : "none";
  }, [playing, current]);
  useEffect(() => {
    if (!("mediaSession" in navigator)) return;
    const session = navigator.mediaSession;
    const handlers: [MediaSessionAction, MediaSessionActionHandler][] = [
      ["play", play],
      ["pause", pause],
      ["previoustrack", prev],
      ["nexttrack", next],
      ["seekto", (d) => d.seekTime !== undefined && seek(d.seekTime)],
    ];
    for (const [action, handler] of handlers) {
      try {
        session.setActionHandler(action, handler);
      } catch {}
    }
    return () => {
      for (const [action] of handlers) {
        try {
          session.setActionHandler(action, null);
        } catch {}
      }
    };
  }, [play, pause, prev, next, seek]);

  const duration =
    current && mediaDuration?.id === current.id ? mediaDuration.seconds : current?.durationMs ? current.durationMs / 1000 : 0;
  const upcoming = useMemo(() => state.order.map((i) => state.queue[i]), [state.order, state.queue]);

  const api: PlayerApi = {
    audioRef,
    clock,
    current,
    upcoming,
    position: state.pos,
    unavailable,
    shuffle: state.shuffle,
    repeat: state.repeat,
    playing,
    buffering,
    duration,
    volume,
    muted,
    error:
      current && unavailable.includes(current.id)
        ? "This song is no longer available."
        : failure?.load === state.load
          ? failure.message
          : null,
    canNext: finding || canGoNext(state, unavailable),
    loadKey: state.load,
    autoplay: state.autoplay,
    openKey,
    uploads,
    setUploads,
    started,
    embed,
    playQueue,
    playRelated,
    restore,
    enqueue,
    remove,
    drop,
    setAutoAdvance,
    jump,
    play,
    pause,
    toggle,
    prime,
    next,
    prev,
    seek,
    setVolume,
    toggleMute,
    toggleShuffle,
    cycleRepeat,
  };

  return (
    <PlayerContext value={api}>
      {children}
      {/* No controls: the site draws its own (MusicPlayer). */}
      <audio ref={audioRef} preload="none" hidden />
    </PlayerContext>
  );
}
