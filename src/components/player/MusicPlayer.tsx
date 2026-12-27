"use client";

import { preconnect } from "react-dom";
import { Logo } from "@/components/ui/Logo";
import { Thumb } from "@/components/ui/Thumb";
import { Fragment, useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from "react";
import { externalFields, isExternalTrack } from "@/lib/external-ref";
import { ExternalPlayer } from "./ExternalPlayer";
import { useLibrary } from "./LibraryProvider";
import { AddToPlaylist, SaveToggle } from "./SongActions";
import { usePlayer } from "./PlayerProvider";
import type { PlayerTrack } from "./queue";
import {
  NextIcon,
  PauseIcon,
  PlayIcon,
  PrevIcon,
  QueueIcon,
  RepeatIcon,
  ShuffleIcon,
  VolumeIcon,
} from "./icons";
import "./player.css";

/**
 * The site's music player: a box at the side of the page.
 *
 *   desktop  a box on the right with everything in it: artwork, title, save,
 *            add to playlist, seek, shuffle / previous / play / next / repeat,
 *            volume, and the queue. It opens when a song is played and can be
 *            tucked away to a small disc on the right edge.
 *   mobile   a small floating pill (artwork, title, play); a tap opens the box.
 *
 * Every song gets the same box and the same buttons, whatever it plays in, and
 * minimising never stops it. Uploads use the site's audio element. A Spotify or
 * YouTube song plays in that service's own player, which may not be hidden:
 * Spotify's is a slim strip below everything else (scroll the box to it), and
 * stays on screen as that strip while the box is minimised; YouTube's video
 * takes the place of the artwork.
 */

const SEEK_STEP = 5;

export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) seconds = 0;
  const s = Math.floor(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/**
 * Fills the queue with the published songs once, paused (never autoplaying),
 * coming back to the last session's song and position if it is still there.
 * Navigation keeps the layout, so this runs once per page load. It waits for
 * the listener's preferences first (briefly), so a listener who turned
 * explicit songs off never sees them queued.
 */
export function MusicPlayer({ initialQueue, audioOrigin }: { initialQueue: PlayerTrack[]; audioOrigin?: string }) {
  // The audio comes from Storage: a ready connection saves a handshake when Play is pressed.
  if (audioOrigin) preconnect(audioOrigin);
  const player = usePlayer();
  const library = useLibrary();
  const { restore, current, setUploads } = player;
  const seeded = useRef(false);
  const waiting = library.status === "loading";
  const explicitOk = library.prefs.explicit;
  useEffect(() => {
    if (seeded.current || current || waiting) return;
    seeded.current = true;
    const tracks = explicitOk ? initialQueue : initialQueue.filter((t) => !t.explicit);
    if (tracks.length > 0) restore(tracks);
  }, [initialQueue, restore, current, waiting, explicitOk]);
  useEffect(() => {
    if (!waiting) setUploads(explicitOk ? initialQueue : initialQueue.filter((t) => !t.explicit));
  }, [initialQueue, setUploads, waiting, explicitOk]);

  if (!current) return null;
  return (
    <>
      <ListenTracker />
      <Player />
    </>
  );
}

const WIDE = "(min-width: 901px)";
function useWide(): boolean {
  return useSyncExternalStore(
    (change) => {
      const m = window.matchMedia(WIDE);
      m.addEventListener("change", change);
      return () => m.removeEventListener("change", change);
    },
    () => window.matchMedia(WIDE).matches,
    () => true,
  );
}

const SOURCE_NAME = { spotify: "Spotify", youtube: "YouTube" } as const;

function Player() {
  const p = usePlayer();
  const wide = useWide();
  const current = p.current!;
  const external = current.external;
  // What the listener chose for this queue; a new queue goes back to the automatic view.
  const [choice, setChoice] = useState<{ key: number; open: boolean } | null>(null);
  const auto = wide && (p.openKey > 0 || p.started);
  const open = choice?.key === p.openKey ? choice.open : auto;
  const setOpen = (value: boolean) => setChoice({ key: p.openKey, open: value });
  const rootRef = useRef<HTMLDivElement>(null);
  const [queueOpen, setQueueOpen] = useState(false);

  // On a phone the box covers the page: Escape or a tap outside puts it away.
  const { openKey } = p;
  const dismissable = open && !wide;
  useEffect(() => {
    if (!dismissable) return;
    const close = () => setChoice({ key: openKey, open: false });
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) close();
    };
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape" && !rootRef.current?.querySelector(".add-menu")) close();
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [dismissable, openKey]);

  const playButton = (
    <IconButton
      label={p.playing ? "Pause" : "Play"}
      onClick={p.toggle}
      onPointerEnter={p.prime}
      onFocus={p.prime}
      onTouchStart={p.prime}
      className="player-play"
    >
      {p.playing ? <PauseIcon /> : <PlayIcon />}
    </IconButton>
  );

  return (
    <div
      ref={rootRef}
      className="player"
      role="region"
      aria-label="Music player"
      data-view={open ? "box" : "mini"}
      data-kind={external ? external.source : "aqsh"}
      data-state={p.playing ? "playing" : "paused"}
      data-buffering={p.buffering ? "" : undefined}
    >
      {!open ? (
        <MiniProgress key="mini">
          <button type="button" className="player-mini-open" aria-label={`${current.title} by ${current.artist}. Open the player`} title="Open the player" onClick={() => setOpen(true)}>
            <Artwork track={current} size={52} />
            <span className="player-mini-text">
              <span className="player-title">{current.title}</span>
              <span className="player-artist">{p.error ? <span className="player-error">{p.error}</span> : current.artist}</span>
            </span>
          </button>
          {playButton}
        </MiniProgress>
      ) : (
        <Fragment key="box">
          <div className="player-head">
            <span>
              {p.playing && <Eq />}
              {p.playing ? "Now playing" : "Paused"}
            </span>
            <button
              type="button"
              className="player-icon player-close"
              aria-label="Minimise the player"
              title="Minimise"
              onClick={() => setOpen(false)}
            >
              <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                <path d="m3.5 6 4.5 4.5L12.5 6" />
              </svg>
            </button>
          </div>

          {external?.source !== "youtube" && <Artwork track={current} size={320} />}

          <div className="player-now">
            <div className="player-now-text">
              <span className="player-title">{current.title}</span>
              <span className="player-artist">{current.artist}</span>
            </div>
            <div className="player-actions" key={current.id}>
              <SaveToggle track={current} />
              <AddToPlaylist track={current} />
            </div>
          </div>
          {p.error && (
            <p className="player-error" role="status">
              {p.error}
            </p>
          )}
          {external && !p.playing && !p.error && p.autoplay && <PressPlay key={p.loadKey} name={SOURCE_NAME[external.source]} />}

          <div className="player-progress">
            <Scrubber />
          </div>

          <div className="player-transport">
            <IconButton label="Shuffle" pressed={p.shuffle} onClick={p.toggleShuffle} className="player-mode">
              <ShuffleIcon />
            </IconButton>
            <IconButton label="Previous" onClick={p.prev}>
              <PrevIcon />
            </IconButton>
            {playButton}
            <IconButton label="Next" onClick={p.next} disabled={!p.canNext}>
              <NextIcon />
            </IconButton>
            <RepeatButton />
          </div>

          <div className="player-foot">
            <div className="player-volume" title={external?.source === "spotify" ? "Spotify doesn't let sites change its volume: use your device's." : undefined}>
              <Volume disabled={external?.source === "spotify"} />
            </div>
            {p.upcoming.length > 1 && (
              <button type="button" className="player-queue-toggle" aria-expanded={queueOpen} onClick={() => setQueueOpen(!queueOpen)}>
                <QueueIcon /> Queue <span className="player-muted">{p.upcoming.length}</span>
              </button>
            )}
          </div>
          {queueOpen && p.upcoming.length > 1 && <QueueList />}
        </Fragment>
      )}
      {/* Outside the two views above, so opening or minimising never restarts the song. */}
      {external && (
        <ExternalPlayer
          key={external.source}
          source={external.source}
          externalId={external.externalId}
          title={current.title}
          loadKey={p.loadKey}
          autoplay={p.autoplay}
          onPlaying={p.embed.onPlaying}
          onPaused={p.embed.onPaused}
          onEnded={p.embed.onEnded}
          onProgress={p.embed.onProgress}
          onError={p.embed.onError}
          volume={p.muted ? 0 : p.volume}
          controlRef={p.embed.control}
        />
      )}
    </div>
  );
}

const Eq = () => (
  <span aria-hidden="true" className="eq player-eq">
    <i />
    <i />
    <i />
  </span>
);

/** Some browsers don't let a page start an embedded player: say what to do if it hasn't started after a while. */
function PressPlay({ name }: { name: string }) {
  const [show, setShow] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setShow(true), 5000);
    return () => window.clearTimeout(timer);
  }, []);
  return show ? (
    <p className="player-muted" role="status" data-hint="press-play">
      Press play in the {name} player to start.
    </p>
  ) : null;
}

/** Counts a song as listened to after 20 seconds of it (or half, if it's shorter), for "top this month" on the profile. */
function ListenTracker() {
  const p = usePlayer();
  const { signedIn } = useLibrary();
  const heard = useRef({ load: -1, ms: 0, sent: false });
  const { current, playing, loadKey, buffering } = p;
  const counting = signedIn && playing && !buffering;
  useEffect(() => {
    if (!current || !counting) return;
    if (heard.current.load !== loadKey) heard.current = { load: loadKey, ms: 0, sent: false };
    const h = heard.current;
    if (h.sent) return;
    const need = Math.min(20_000, (current.durationMs ?? 40_000) / 2);
    const from = Date.now();
    const timer = window.setTimeout(() => {
      h.sent = true;
      const body = isExternalTrack(current) ? externalFields(current) : { songId: current.id };
      fetch("/api/me/listens", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), keepalive: true }).catch(() => {});
    }, Math.max(0, need - h.ms));
    return () => {
      window.clearTimeout(timer);
      h.ms += Date.now() - from;
    };
  }, [current, counting, loadKey]);
  return null;
}

function IconButton({
  label,
  children,
  pressed,
  className,
  ...rest
}: {
  label: string;
  children: ReactNode;
  pressed?: boolean;
  className?: string;
  onClick?: () => void;
  disabled?: boolean;
  onPointerEnter?: () => void;
  onFocus?: () => void;
  onTouchStart?: () => void;
}) {
  return (
    <button
      type="button"
      className={`player-icon${className ? ` ${className}` : ""}`}
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      {...rest}
    >
      {children}
    </button>
  );
}

function RepeatButton() {
  const p = usePlayer();
  const label = p.repeat === "off" ? "Repeat: off" : p.repeat === "all" ? "Repeat: all" : "Repeat: one";
  return (
    <button type="button" className="player-icon player-mode" aria-label={label} title={label} aria-pressed={p.repeat !== "off"} data-repeat={p.repeat} onClick={p.cycleRepeat}>
      <RepeatIcon one={p.repeat === "one"} />
    </button>
  );
}

function Artwork({ track, size }: { track: PlayerTrack; size: number }) {
  return (
    <span className="player-art" aria-hidden="true">
      {track.artworkUrl ? <Thumb url={track.artworkUrl} size={size} referrerPolicy="no-referrer" /> : <Logo className="player-art-logo" />}
    </span>
  );
}

/**
 * Calls `paint` whenever the playhead may have moved: every frame while
 * playing, once on pause, seek or a new source. Writes go straight to the
 * DOM, so the player doesn't re-render 60 times a second.
 */
function usePlayhead(paint: () => void, deps: unknown[]) {
  const { audioRef, current, playing } = usePlayer();
  const embedPlaying = !!current?.external && playing;
  const paintRef = useRef(paint);
  useEffect(() => {
    paintRef.current = paint;
  });
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    let raf = 0;
    const once = () => paintRef.current();
    const loop = () => {
      once();
      raf = requestAnimationFrame(loop);
    };
    const run = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(loop);
    };
    const stop = () => {
      cancelAnimationFrame(raf);
      once();
    };
    const passive = ["seeked", "timeupdate", "emptied", "loadedmetadata", "durationchange"];
    audio.addEventListener("playing", run);
    for (const e of ["pause", "ended", "waiting"]) audio.addEventListener(e, stop);
    for (const e of passive) audio.addEventListener(e, once);
    if (!audio.paused || embedPlaying) run();
    else once();
    return () => {
      cancelAnimationFrame(raf);
      audio.removeEventListener("playing", run);
      for (const e of ["pause", "ended", "waiting"]) audio.removeEventListener(e, stop);
      for (const e of passive) audio.removeEventListener(e, once);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [audioRef, embedPlaying, ...deps]);
}

/** The tucked-away player, with the song's progress drawn around the disc (desktop) or along the pill (mobile). */
function MiniProgress({ children }: { children: ReactNode }) {
  const { duration, current, clock } = usePlayer();
  const root = useRef<HTMLDivElement>(null);
  usePlayhead(
    () => {
      root.current?.style.setProperty("--p", String(duration ? Math.min(clock() / duration, 1) : 0));
    },
    [duration, current?.id],
  );
  return (
    <div ref={root} className="player-mini">
      {children}
    </div>
  );
}

function Scrubber() {
  const { duration, current, seek, clock } = usePlayer();
  const input = useRef<HTMLInputElement>(null);
  const elapsed = useRef<HTMLSpanElement>(null);
  const dragging = useRef(false);

  const show = (t: number, d: number) => {
    const el = input.current;
    if (!el) return;
    const ratio = d ? Math.min(Math.max(t / d, 0), 1) : 0;
    el.value = String(Math.round(ratio * 1000));
    el.style.setProperty("--p", String(ratio));
    el.setAttribute("aria-valuetext", `${formatTime(t)} of ${formatTime(d)}`);
    if (elapsed.current) elapsed.current.textContent = formatTime(t);
  };

  usePlayhead(
    () => {
      if (!dragging.current) show(Math.min(clock(), duration || Infinity), duration);
    },
    [duration, current?.id],
  );

  const commit = () => {
    const el = input.current;
    dragging.current = false;
    if (el && duration) seek((Number(el.value) / 1000) * duration);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    const audio = input.current && duration ? (Number(input.current.value) / 1000) * duration : 0;
    if (e.key === "ArrowLeft" || e.key === "ArrowDown") seek(Math.max(audio - SEEK_STEP, 0));
    else if (e.key === "ArrowRight" || e.key === "ArrowUp") seek(Math.min(audio + SEEK_STEP, duration));
    else if (e.key === "Home") seek(0);
    else if (e.key === "End") seek(Math.max(duration - 0.25, 0));
    else return;
    e.preventDefault();
  };

  return (
    <>
      <span ref={elapsed} className="player-time">
        0:00
      </span>
      <input
        ref={input}
        type="range"
        className="player-range player-seek"
        aria-label="Seek"
        min={0}
        max={1000}
        step={1}
        defaultValue={0}
        disabled={!duration}
        onPointerDown={() => (dragging.current = true)}
        onPointerUp={commit}
        onPointerCancel={() => (dragging.current = false)}
        onKeyDown={onKeyDown}
        onChange={(e) => {
          const d = duration;
          const t = (Number(e.currentTarget.value) / 1000) * d;
          e.currentTarget.style.setProperty("--p", String(Number(e.currentTarget.value) / 1000));
          if (elapsed.current) elapsed.current.textContent = formatTime(t);
          // Pointer drags seek on release; anything else (assistive tech) seeks now.
          if (!dragging.current) seek(t);
        }}
      />
      <span className="player-time player-duration">{formatTime(duration)}</span>
    </>
  );
}

/** `disabled`: this song's own player offers no volume control. */
function Volume({ disabled }: { disabled?: boolean }) {
  const p = usePlayer();
  const shown = disabled ? 1 : p.muted ? 0 : p.volume;
  const level = shown === 0 ? "muted" : shown < 0.5 ? "low" : "high";
  return (
    <>
      <IconButton label={!disabled && shown === 0 ? "Unmute" : "Mute"} pressed={!disabled && p.muted} disabled={disabled} onClick={p.toggleMute}>
        <VolumeIcon level={level} />
      </IconButton>
      <input
        type="range"
        className="player-range player-volume-range"
        aria-label="Volume"
        disabled={disabled}
        aria-valuetext={`${Math.round(shown * 100)}%`}
        min={0}
        max={100}
        step={5}
        value={Math.round(shown * 100)}
        style={{ "--p": shown } as React.CSSProperties}
        onChange={(e) => p.setVolume(Number(e.currentTarget.value) / 100)}
      />
    </>
  );
}

function QueueList() {
  const p = usePlayer();
  const listRef = useRef<HTMLOListElement>(null);

  // Open with the current song in view.
  useEffect(() => {
    listRef.current?.querySelector("[aria-current]")?.scrollIntoView({ block: "nearest" });
  }, []);

  return (
    <ol ref={listRef} className="player-queue" aria-label="Queue">
        {p.upcoming.map((track, i) => {
          const isCurrent = i === p.position;
          const gone = p.unavailable.includes(track.id);
          return (
            <li
              key={track.id}
              className="player-queue-item"
              aria-current={isCurrent ? "true" : undefined}
              data-unavailable={gone ? "" : undefined}
            >
              <button type="button" className="player-queue-play" onClick={() => p.jump(i)} disabled={gone}>
                <span className="player-queue-index" aria-hidden="true">
                  {isCurrent ? (
                    <Eq />
                  ) : (
                    String(i + 1).padStart(2, "0")
                  )}
                </span>
                <Artwork track={track} size={36} />
                <span className="player-queue-text">
                  <span className="player-queue-title">{track.title}</span>
                  <span className="player-muted">{track.artist}</span>
                </span>
                <span className="player-muted player-queue-time">
                  {gone ? "Unavailable" : track.durationMs ? formatTime(track.durationMs / 1000) : ""}
                </span>
                <span className="sr-only">{gone ? "" : isCurrent ? ", now playing" : ", play"}</span>
              </button>
              {!isCurrent && (
                <button
                  type="button"
                  className="player-icon player-queue-remove"
                  aria-label={`Remove ${track.title} from the queue`}
                  title="Remove"
                  onClick={() => p.remove(i)}
                >
                  <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round">
                    <path d="m3 3 6 6M9 3 3 9" />
                  </svg>
                </button>
              )}
            </li>
          );
        })}
      </ol>
  );
}
