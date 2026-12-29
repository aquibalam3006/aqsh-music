"use client";

import { useEffect, useRef, type RefObject } from "react";

/*
 * Spotify and YouTube songs play only in the sources' own embedded players,
 * shown in the site's player box (MusicPlayer) and driven through their
 * official JavaScript APIs: Spotify's iFrame API and YouTube's IFrame Player
 * API. Nothing is downloaded, re-streamed, or played through the site's own
 * audio element.
 *
 * - The player is shown unmodified, at least 200 × 200 for YouTube (YouTube's
 *   minimum), with nothing drawn over it.
 * - The queue moves on when the embed reports the end. Playback starts by
 *   itself only after the listener pressed a play button, and for YouTube only
 *   while more than half of the player is on screen (YouTube's rule for
 *   scripted playback). Browsers may still block it (Safari does): the
 *   listener then presses play in the embed.
 * - When the tab is hidden or the phone locked, YouTube pauses, and goes on when
 *   the listener is back. YouTube's developer policies forbid playing from a
 *   tab or screen that isn't being viewed.
 *
 * Spotify plays full songs only for people signed in to Spotify (Premium) in
 * this browser; everyone else hears a preview of up to 30 seconds, and the
 * queue moves on when it ends.
 */

export type ExternalSourceName = "spotify" | "youtube";

type Props = {
  source: ExternalSourceName;
  externalId: string;
  title: string;
  /** Changes whenever this player should load (and maybe start) `externalId`. */
  loadKey: number;
  /** Whether that load should start playing. */
  autoplay: boolean;
  onPlaying: () => void;
  onPaused: () => void;
  onEnded: () => void;
  /** Position and length in seconds, and whether it is playing. */
  onProgress: (position: number, duration: number, playing: boolean) => void;
  /** `skip`: the source refused this item (removed, private, not embeddable). Otherwise its player couldn't be loaded. */
  onError: (message: string, skip: boolean) => void;
  /** 0 to 1. YouTube only: Spotify's player has no volume control for pages. */
  volume: number;
  /** Play, pause and seek for the site's own buttons, while the embed is there. */
  controlRef: RefObject<{ play: () => void; pause: () => void; seek: (seconds: number) => void } | null>;
};

// ---------------------------------------------------------------------------
// Script loaders (each API is loaded once, on first use)
// ---------------------------------------------------------------------------

type YTPlayer = {
  cueVideoById: (id: string) => void;
  loadVideoById: (id: string) => void;
  playVideo: () => void;
  pauseVideo: () => void;
  getPlayerState: () => number;
  seekTo: (seconds: number, allowSeekAhead: boolean) => void;
  getCurrentTime: () => number;
  getDuration: () => number;
  setVolume: (percent: number) => void;
  unMute: () => void;
  destroy: () => void;
};
type YTNamespace = { Player: new (el: HTMLElement, options: unknown) => YTPlayer };
type SpotifyController = {
  loadUri: (uri: string) => void;
  play: () => void;
  pause: () => void;
  resume: () => void;
  seek: (seconds: number) => void;
  destroy: () => void;
  addListener: (event: string, handler: (e: { data?: Record<string, unknown> }) => void) => void;
};
type SpotifyApi = {
  createController: (el: HTMLElement, options: { uri: string; width: string | number; height: number }, ready: (c: SpotifyController) => void) => void;
};

declare global {
  interface Window {
    YT?: YTNamespace;
    onYouTubeIframeAPIReady?: () => void;
    onSpotifyIframeApiReady?: (api: SpotifyApi) => void;
  }
}

let youtubeApi: Promise<YTNamespace> | null = null;
function loadYouTube(): Promise<YTNamespace> {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  youtubeApi ??= new Promise<YTNamespace>((resolve, reject) => {
    const previous = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      previous?.();
      if (window.YT) resolve(window.YT);
    };
    const script = document.createElement("script");
    script.src = "https://www.youtube.com/iframe_api";
    script.async = true;
    script.onerror = () => {
      youtubeApi = null;
      reject(new Error("YouTube's player couldn't be loaded."));
    };
    document.head.append(script);
  });
  return youtubeApi;
}

let spotifyApi: Promise<SpotifyApi> | null = null;
function loadSpotify(): Promise<SpotifyApi> {
  spotifyApi ??= new Promise<SpotifyApi>((resolve, reject) => {
    window.onSpotifyIframeApiReady = (api) => resolve(api);
    const script = document.createElement("script");
    script.src = "https://open.spotify.com/embed/iframe-api/v1";
    script.async = true;
    script.onerror = () => {
      spotifyApi = null;
      reject(new Error("Spotify's player couldn't be loaded."));
    };
    document.head.append(script);
  });
  return spotifyApi;
}

// ---------------------------------------------------------------------------

export function ExternalPlayer(props: Props) {
  const box = useRef<HTMLDivElement>(null);
  // Latest props for the players' event handlers (they're attached once).
  const latest = useRef(props);
  useEffect(() => {
    latest.current = props;
  });
  // The load the player has carried out.
  const handled = useRef<number | null>(null);
  const control = useRef<{ load: (id: string, play: boolean) => void; volume?: (v: number) => void } | null>(null);

  const { source, externalId, loadKey, controlRef } = props;

  // Create the embed while this component is on screen; remove it when it isn't.
  useEffect(() => {
    const host = box.current;
    if (!host) return;
    let gone = false;
    const mount = document.createElement("div");
    host.replaceChildren(mount);
    const cleanups: (() => void)[] = [];

    if (source === "youtube") {
      let player: YTPlayer | null = null;
      let ready = false;
      let wantPlay = false;
      let visible = false;
      /** Playing when the tab was hidden: goes on when it is shown again. */
      let resume = false;
      let first: { id: string; play: boolean } | null = null;
      const tryPlay = () => {
        // Scripted playback only while more than half the player is visible.
        if (!player || !ready || !wantPlay || document.hidden) return;
        if (!visible) {
          host.scrollIntoView({ block: "center", behavior: "smooth" });
          return;
        }
        wantPlay = false;
        player.playVideo();
      };
      const load = (id: string, play: boolean) => {
        if (!player || !ready) {
          first = { id, play };
          return;
        }
        resume = false;
        if (play && visible && !document.hidden) {
          // In one step: a playVideo() sent right after cueVideoById() gets lost.
          wantPlay = false;
          player.loadVideoById(id);
          return;
        }
        player.cueVideoById(id);
        wantPlay = play;
        tryPlay();
      };
      const volume = (v: number) => {
        if (!player || !ready) return;
        if (v > 0) player.unMute();
        player.setVolume(Math.round(v * 100));
      };
      control.current = { load, volume };
      controlRef.current = {
        seek: (s) => player && ready && player.seekTo(s, true),
        play: () => {
          wantPlay = true;
          tryPlay();
        },
        pause: () => {
          wantPlay = false;
          resume = false;
          if (player && ready) player.pauseVideo();
        },
      };
      const seen = new IntersectionObserver(
        ([e]) => {
          visible = e.intersectionRatio > 0.5;
          if (visible) tryPlay();
        },
        { threshold: [0, 0.5, 0.51, 1] },
      );
      seen.observe(host);
      // YouTube doesn't announce its position: ask twice a second.
      const ask = window.setInterval(() => {
        if (!player || !ready) return;
        const s = player.getPlayerState();
        if (s === 1 || s === 2) latest.current.onProgress(player.getCurrentTime() || 0, player.getDuration() || 0, s === 1);
      }, 500);
      const onHidden = () => {
        if (!player || !ready) return;
        if (document.hidden) {
          const s = player.getPlayerState();
          resume = s === 1 || s === 3; // playing or buffering
          // player.pauseVideo();
          return;
        }
        if (resume) wantPlay = true;
        resume = false;
        tryPlay();
      };
      document.addEventListener("visibilitychange", onHidden);
      cleanups.push(() => {
        seen.disconnect();
        window.clearInterval(ask);
        document.removeEventListener("visibilitychange", onHidden);
      });

      loadYouTube()
        .then((YT) => {
          if (gone) return;
          const createdWith = first?.id ?? latest.current.externalId;
          player = new YT.Player(mount, {
            width: "100%",
            height: "100%",
            videoId: createdWith,
            playerVars: { playsinline: 1, rel: 0, origin: window.location.origin },
            events: {
              onReady: () => {
                ready = true;
                volume(latest.current.volume);
                const f = first;
                first = null;
                if (!f) return;
                // Created with this video already: only start it if asked.
                if (f.id !== createdWith) player!.cueVideoById(f.id);
                wantPlay = f.play;
                tryPlay();
              },
              onStateChange: (e: { data: number }) => {
                if (e.data === 1) latest.current.onPlaying();
                else if (e.data === 2) latest.current.onPaused();
                else if (e.data === 0) latest.current.onEnded();
              },
              onError: (e: { data: number }) => {
                latest.current.onError(
                  e.data === 101 || e.data === 150 || e.data === 153
                    ? "The owner of this video doesn't allow it to be played on other sites."
                    : e.data === 100
                      ? "This video was removed or made private."
                      : "YouTube couldn't play this video.",
                  true,
                );
              },
            },
          });
          const frame = host.querySelector("iframe");
          if (frame) {
            frame.title = `YouTube player: ${latest.current.title}`;
            frame.referrerPolicy = "strict-origin-when-cross-origin";
          }
        })
        .catch((error: Error) => !gone && latest.current.onError(error.message, false));
      cleanups.push(() => player?.destroy());
    } else {
      let controller: SpotifyController | null = null;
      let current = "";
      let pendingPlay = false;
      let started = false;
      let ended = false;
      let last = { position: 0, duration: 0 };
      let first: { id: string; play: boolean } | null = null;
      const load = (id: string, play: boolean) => {
        if (!controller) {
          first = { id, play };
          return;
        }
        current = `spotify:track:${id}`;
        started = false;
        ended = false;
        last = { position: 0, duration: 0 };
        pendingPlay = play;
        controller.loadUri(current);
        // Some browsers need a moment after a load before play is accepted.
        if (play) window.setTimeout(() => pendingPlay && controller?.play(), 700);
      };
      control.current = { load };
      controlRef.current = {
        seek: (s) => controller?.seek(s),
        play: () => (started ? controller?.resume() : controller?.play()),
        pause: () => {
          pendingPlay = false;
          controller?.pause();
        },
      };
      loadSpotify()
        .then((api) => {
          if (gone) return;
          api.createController(mount, { uri: `spotify:track:${latest.current.externalId}`, width: "100%", height: 80 }, (c) => {
            if (gone) return c.destroy();
            controller = c;
            c.addListener("ready", () => {
              if (pendingPlay) c.play();
            });
            c.addListener("playback_update", (e) => {
              const d = e.data ?? {};
              const uri = typeof d.playingURI === "string" ? d.playingURI : current;
              if (current && uri && uri !== current) return;
              const paused = d.isPaused === true;
              const position = Number(d.position) || 0;
              const duration = Number(d.duration) || 0;
              if (duration > 0) latest.current.onProgress(position / 1000, duration / 1000, !paused && !d.isBuffering);
              if (!paused && !d.isBuffering && position > 0) {
                pendingPlay = false;
                started = true;
                latest.current.onPlaying();
              }
              // No "ended" event exists. Observed (Dec 2026): at the end of a track or preview the
              // embed reports position === duration (still "not paused") and then goes quiet; a
              // stop just before the end, or a jump back to 0 from there, also counts.
              if (started && !ended && duration > 0) {
                const atEnd = position >= duration - 250 || (paused && (position >= duration - 800 || (position === 0 && last.position >= duration - 2500)));
                if (atEnd) {
                  ended = true;
                  latest.current.onEnded();
                } else if (paused) latest.current.onPaused();
              }
              last = { position, duration };
            });
            const frame = host.querySelector("iframe");
            if (frame) frame.title = `Spotify player: ${latest.current.title}`;
            if (first) {
              const f = first;
              first = null;
              load(f.id, f.play);
            }
          });
        })
        .catch((error: Error) => !gone && latest.current.onError(error.message, false));
      cleanups.push(() => controller?.destroy());
    }

    return () => {
      gone = true;
      control.current = null;
      controlRef.current = null;
      latest.current.onPaused();
      for (const fn of cleanups) fn();
      host.replaceChildren();
      // Re-created (React's development double mount): carry the load out again.
      handled.current = null;
    };
  }, [source, controlRef]);

  // Carry out each requested load once.
  useEffect(() => {
    if (handled.current === loadKey) {
      control.current?.load(externalId, false);
      return;
    }
    handled.current = loadKey;
    latest.current.onPaused(); // the previous song's player has stopped
    control.current?.load(externalId, latest.current.autoplay);
  }, [externalId, loadKey, source]);

  const { volume } = props;
  useEffect(() => control.current?.volume?.(volume), [volume]);

  return <div ref={box} className={`external-player external-player-${source}`} data-embed={source} />;
}
