"use client";

import gsap from "gsap";
import { useCallback, useEffect, useRef, type RefObject } from "react";
import { site } from "@/config/site";
import type { Artwork } from "@/data/artworks";
import type { PointerState } from "./pointer";

/**
 * Desktop mouse interactions on the collage, without React renders:
 *
 * - Feeds the shared pointer state (position + hovered artwork) that
 *   useFloatingArtwork turns into parallax and hover lift.
 * - Hover: the tile under the mouse gets `data-hover` (pink rim and a soft
 *   pink light that follows the mouse inside the frame, see
 *   globals.css). `data-lit` lingers through the fade-out so the light layer
 *   isn't torn down mid-fade.
 * - Caption: a tiny two-line label (title, artist · verb) that trails the
 *   mouse. No box, no card. It flips to stay on screen.
 * - Play: clicking the dominant artwork toggles a "playing" state (pink light
 *   pulse, equaliser marks); clicking any other artwork brings it forward, as
 *   before. There is no audio yet: this is the visual state for a later
 *   player. Play works for every pointer type; hover only for a fine pointer.
 *
 * Hit-testing uses elementFromPoint (on mouse move, at most once per frame,
 * and every 250ms while still), because tiles float and travel under a
 * resting mouse, which pointerover/out events don't report.
 *
 * Read-then-write: all DOM reads (hit test, tile rect for the light) happen
 * in one GSAP ticker callback registered with priority, so it runs first in
 * every frame while layout is still clean from the last paint. The motion
 * hooks write after it, and nothing reads after them, so there's no forced
 * layout between frames.
 */

const CAPTION_OFFSET_X = 18;
const CAPTION_OFFSET_Y = 20;
/** Edge margin the caption keeps from the viewport, in px. */
const CAPTION_MARGIN = 12;
/** Time constant (s) of the caption trailing the mouse. */
const CAPTION_EASE = 0.07;
/** How long the light layer outlives the hover (ms): covers the CSS fade-out. */
const LIGHT_LINGER = 700;
/** Hit-test interval while the mouse rests (ms): tiles keep floating under it. */
const IDLE_HIT_TEST = 250;

type Options = {
  heroRef: RefObject<HTMLElement | null>;
  captionRef: RefObject<HTMLElement | null>;
  pointer: RefObject<PointerState>;
  artworks: readonly Artwork[];
  selected: number;
};

export function useArtworkHover({ heroRef, captionRef, pointer, artworks, selected }: Options) {
  const selectedRef = useRef(selected);
  const artworksRef = useRef(artworks);
  const playing = useRef<number | null>(null);
  /** Refreshes the caption for the hovered tile (set while hover is active). */
  const refreshCaption = useRef<() => void>(() => {});

  useEffect(() => {
    artworksRef.current = artworks;
  }, [artworks]);

  // Reflect the play state in the DOM: hero, tile and caption read it from attributes.
  const applyPlaying = useCallback(() => {
    const hero = heroRef.current;
    if (!hero) return;
    hero.querySelectorAll(".collage-tile[data-playing]").forEach((t) => t.removeAttribute("data-playing"));
    const index = playing.current;
    if (index === null) delete hero.dataset.playing;
    else {
      hero.dataset.playing = "";
      hero.querySelector(`.collage-tile[data-index="${index}"]`)?.setAttribute("data-playing", "");
    }
    refreshCaption.current();
  }, [heroRef]);

  const togglePlay = useCallback(
    (index: number) => {
      playing.current = playing.current === index ? null : index;
      applyPlaying();
    },
    [applyPlaying],
  );
  /** Set the play state directly: a song tile follows the site player (Phase 5.3). */
  const setPlaying = useCallback(
    (index: number | null) => {
      if (playing.current === index) return;
      playing.current = index;
      applyPlaying();
    },
    [applyPlaying],
  );

  // A new selection stops whatever was playing (play belongs to the dominant artwork).
  useEffect(() => {
    selectedRef.current = selected;
    if (playing.current !== null && playing.current !== selected) {
      playing.current = null;
      applyPlaying();
    } else {
      refreshCaption.current();
    }
  }, [selected, applyPlaying]);

  // Hover, parallax input and caption: fine pointers only, following live media changes.
  useEffect(() => {
    const hero = heroRef.current;
    const caption = captionRef.current;
    const state = pointer.current;
    if (!hero || !caption) return;
    const media = window.matchMedia("(hover: hover) and (pointer: fine)");
    let stop: (() => void) | null = null;

    const start = () => {
      const title = caption.querySelector<HTMLElement>("[data-caption-title]");
      const artist = caption.querySelector<HTMLElement>("[data-caption-artist]");
      const verb = caption.querySelector<HTMLElement>("[data-caption-verb]");
      const mouse = { x: 0, y: 0, inside: false };
      const pos = { x: 0, y: 0 };
      const size = { w: 0, h: 0 };
      let hovered: HTMLElement | null = null;
      let visible = false;
      let moved = false;
      let lastHitTest = 0;
      const light = { x: "", y: "" };
      const lightTimers = new Map<HTMLElement, number>();

      const fillCaption = () => {
        if (!hovered) return;
        const index = Number(hovered.dataset.index);
        const art = artworksRef.current[index];
        if (!art) return;
        const isFront = index === selectedRef.current;
        const isPlaying = playing.current === index;
        if (title) title.textContent = art.title;
        if (artist) artist.textContent = art.artist ?? site.name;
        if (verb) verb.textContent = isFront ? (isPlaying ? "Pause" : "Play") : "View";
        caption.dataset.verb = isFront ? "play" : "view";
        if (isPlaying) caption.dataset.playing = "";
        else delete caption.dataset.playing;
        size.w = caption.offsetWidth;
        size.h = caption.offsetHeight;
      };
      refreshCaption.current = fillCaption;

      const setHover = (tile: HTMLElement | null) => {
        if (tile === hovered) return;
        if (hovered) {
          const prev = hovered;
          prev.removeAttribute("data-hover");
          lightTimers.set(prev, window.setTimeout(() => prev.removeAttribute("data-lit"), LIGHT_LINGER));
        }
        hovered = tile;
        light.x = light.y = "";
        if (tile) {
          window.clearTimeout(lightTimers.get(tile));
          tile.setAttribute("data-hover", "");
          tile.setAttribute("data-lit", "");
          state.hover = Number(tile.dataset.index);
          fillCaption();
          if (!visible) {
            // Appear at the mouse, not flying in from the last position.
            pos.x = mouse.x;
            pos.y = mouse.y;
          }
          visible = true;
          caption.dataset.visible = "";
        } else {
          state.hover = -1;
          visible = false;
          delete caption.dataset.visible;
        }
      };

      const hitTest = () => {
        if (!mouse.inside) return setHover(null);
        const tile = document.elementFromPoint(mouse.x, mouse.y)?.closest<HTMLElement>(".collage-tile");
        setHover(tile && hero.contains(tile) ? tile : null);
      };

      // The light follows the mouse inside the frame (translate in % of the tile).
      const placeLight = () => {
        if (!hovered) return;
        const r = hovered.getBoundingClientRect();
        const u = (mouse.x - r.left) / r.width - 0.5;
        const v = (mouse.y - r.top) / r.height - 0.5;
        const x = `${(u * 100).toFixed(1)}%`;
        const y = `${(v * 100).toFixed(1)}%`;
        if (x !== light.x) hovered.style.setProperty("--lx", (light.x = x));
        if (y !== light.y) hovered.style.setProperty("--ly", (light.y = y));
      };

      const onMove = (e: PointerEvent) => {
        if (e.pointerType !== "mouse" && e.pointerType !== "pen") return;
        mouse.x = e.clientX;
        mouse.y = e.clientY;
        mouse.inside = true;
        moved = true;
        state.x = (e.clientX / window.innerWidth) * 2 - 1;
        state.y = (e.clientY / window.innerHeight) * 2 - 1;
      };
      // Mouse left the window: the scene drifts back to centre, hover ends.
      const onLeave = () => {
        mouse.inside = false;
        state.x = 0;
        state.y = 0;
        setHover(null);
      };

      // First in every frame: reads (hit test, light), then the caption follows the mouse and flips at the viewport edges.
      const tick = (_t: number, deltaMs: number) => {
        const now = performance.now();
        if (mouse.inside && (moved || now - lastHitTest > IDLE_HIT_TEST)) {
          moved = false;
          lastHitTest = now;
          hitTest();
          placeLight();
        }
        if (!visible) return;
        const k = 1 - Math.exp(-Math.min(deltaMs, 100) / 1000 / CAPTION_EASE);
        pos.x += (mouse.x - pos.x) * k;
        pos.y += (mouse.y - pos.y) * k;
        let x = pos.x + CAPTION_OFFSET_X;
        let y = pos.y + CAPTION_OFFSET_Y;
        if (x + size.w > window.innerWidth - CAPTION_MARGIN) x = pos.x - CAPTION_OFFSET_X - size.w;
        if (y + size.h > window.innerHeight - CAPTION_MARGIN) y = pos.y - CAPTION_OFFSET_Y / 2 - size.h;
        caption.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
      };
      gsap.ticker.add(tick, false, true); // prioritized: before the motion hooks write

      window.addEventListener("pointermove", onMove, { passive: true });
      document.documentElement.addEventListener("mouseleave", onLeave);
      window.addEventListener("blur", onLeave);

      stop = () => {
        gsap.ticker.remove(tick);
        window.removeEventListener("pointermove", onMove);
        document.documentElement.removeEventListener("mouseleave", onLeave);
        window.removeEventListener("blur", onLeave);
        setHover(null);
        for (const [tile, timer] of lightTimers) {
          window.clearTimeout(timer);
          tile.removeAttribute("data-lit");
        }
        refreshCaption.current = () => {};
        stop = null;
      };
    };

    const sync = () => {
      if (media.matches) {
        if (!stop) start();
      } else stop?.();
    };
    sync();
    media.addEventListener("change", sync);
    return () => {
      media.removeEventListener("change", sync);
      stop?.();
    };
  }, [heroRef, captionRef, pointer]);

  return { togglePlay, setPlaying };
}
