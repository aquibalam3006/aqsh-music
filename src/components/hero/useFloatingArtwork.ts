"use client";

import gsap from "gsap";
import { useEffect, useRef, type RefObject } from "react";
import type { PointerState } from "./pointer";
import type { SceneState } from "./scene";

/**
 * Independent floating motion for the collage tiles.
 *
 * Each tile gets its own character from a seeded random: GSAP drives two
 * normalised oscillators per axis (a main sway and a slow drift, different
 * periods, random phases) plus a slow "breath" in scale. A single GSAP ticker
 * mixes them into pixels and writes the CSS `translate` property on the tile.
 * It composes with the tile's React-owned `transform` without touching it,
 * and it is not in the tile's CSS transition, so nothing fights: the collage
 * can still travel to a new artwork while everything floats.
 *
 * The breath scales the artwork inside its frame (a slow push-in, never below
 * 1, clipped by the tile) rather than the tile itself: the CSS `scale`
 * property would pivot on the stage centre and drift off-centre tiles.
 *
 * Amplitude follows depth (parallax: far tiles barely move, near ones a little
 * more), read live from the sphere (useCollageSphere), so it follows tiles as
 * the sphere turns. The dominant artwork is almost still and never breathes,
 * so it stays readable. Amplitudes glide to new targets instead of jumping. Every offset is clamped to a hard limit, so a tile never
 * leaves the place the layout gave it by more than ~1.4% of the viewport.
 *
 * Mouse parallax and hover lift (desktop) join in the same per-frame pass:
 *  - Parallax: tiles shift against the pointer by depth (near tiles more, far
 *    tiles barely), following a heavily smoothed copy of the pointer so even a
 *    jump from one screen edge to the other glides. Capped like the float.
 *  - Lift: the hovered tile grows ~4% (the dominant ~1.5%). The CSS `scale`
 *    property pivots on the tile's layout origin, not its visual centre, so the
 *    translate is compensated with the tile's current transform offset to keep
 *    it growing in place.
 * The pointer state comes from useArtworkHover; on touch it stays at rest.
 *
 * Tiles sit on their own compositor layers while floating (see globals.css),
 * so each frame is compositing only, with no repaint. Writes below a visible
 * step (0.05px, or a 0.0002 artwork scale) are skipped: far, slow tiles are
 * then written every few frames instead of every frame, which saves style
 * recalculation on phones. The only read (a lifted tile's transform) is
 * cached until the sphere moves that tile.
 *
 * Motion fades in after the entrance animation has settled, stops for
 * `prefers-reduced-motion` (also when the setting changes live), and pauses
 * with the page because the GSAP ticker runs on requestAnimationFrame.
 */

/** Deterministic 0..1 noise from a tile index and a salt. */
const seeded = (i: number, salt: number) => {
  const v = Math.sin((i + 1) * 12.9898 + salt * 78.233) * 43758.5453;
  return v - Math.floor(v);
};

type Oscillators = { x: number; x2: number; y: number; y2: number; s: number };

type Float = {
  el: HTMLElement;
  /** The artwork inside the tile (generated art or <img>): carries the breath. */
  art: HTMLElement | null;
  osc: Oscillators;
  /** Per-tile shape: how much of the sway each axis gets (0..1). */
  shapeX: number;
  shapeY: number;
  /** Current and target amplitude, in viewport units (1 = 1% of the short side). */
  amp: number;
  ampTarget: number;
  /** Current and target breath: the artwork zooms between 1 and 1 + 2 × breath. */
  breath: number;
  breathTarget: number;
  /** Current and target parallax reach, in viewport units at full pointer deflection. */
  par: number;
  parTarget: number;
  /** Current hover lift (scale - 1) and the tile's transform offset from its origin, in px. */
  lift: number;
  originX: number;
  originY: number;
  /** The tile transform the origin was read for: re-read only when the sphere changed it. */
  originFor: string;
  /** Last values written, so sub-threshold changes are skipped. */
  outX: number;
  outY: number;
  outScale: string;
  outArt: number;
};

/** Smallest translate change (px) worth a style write: invisible, and saves a style recalc on far, slow tiles. */
const MIN_STEP_PX = 0.05;
/** Smallest artwork-scale change worth a write (~0.06px on a 300px tile). */
const MIN_STEP_SCALE = 0.0002;

/** Amplitude (in viewport units) by depth: 0 = back of the sphere, 1 = front. */
const AMP_BACK = 0.3;
const AMP_FRONT = 1.05;
/** The dominant artwork: a slow, barely-there drift. */
const AMP_DOMINANT = 0.18;
/** Hard limit on any tile's offset, in viewport units. */
const MAX_OFFSET = 1.4;
/** Seconds for an amplitude change (new selection) to mostly settle. */
const AMP_GLIDE = 0.9;
/** Parallax reach by depth, in viewport units; the dominant moves gently with the scene. */
const PAR_BACK = 0.15;
const PAR_FRONT = 1.2;
const PAR_DOMINANT = 0.5;
/** Time constant (s) of the pointer smoothing: higher = softer, later. */
const PAR_EASE = 0.45;
/** Hover lift (scale - 1) and its time constant (s). */
const LIFT = 0.04;
const LIFT_DOMINANT = 0.015;
const LIFT_EASE = 0.22;

function targetsFor(scene: SceneState, i: number) {
  if (i === scene.current) return { amp: AMP_DOMINANT, breath: 0, par: PAR_DOMINANT };
  const depth = Math.min(1, Math.max(0, scene.depth[i] ?? 0.5));
  const amp = AMP_BACK + (AMP_FRONT - AMP_BACK) * depth;
  // Only nearer tiles breathe: on tiny far ones a scale change reads as flicker.
  const breath = depth > 0.5 ? 0.006 + seeded(i, 9) * 0.006 : 0;
  const par = PAR_BACK + (PAR_FRONT - PAR_BACK) * depth;
  return { amp, breath, par };
}

export function useFloatingArtwork(
  heroRef: RefObject<HTMLElement | null>,
  scene: RefObject<SceneState>,
  pointer: RefObject<PointerState>,
) {
  const floats = useRef<Float[]>([]);

  // Start / stop the motion system (and follow live reduced-motion changes).
  useEffect(() => {
    const hero = heroRef.current;
    if (!hero) return;
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    let stop: (() => void) | null = null;

    const start = () => {
      const tiles = Array.from(hero.querySelectorAll<HTMLElement>(".collage-tile"));
      const tweens: gsap.core.Tween[] = [];
      // A yoyo sine between -1 and 1 with a random phase.
      const oscillate = (osc: Oscillators, key: keyof Oscillators, period: number, phase: number) => {
        const tween = gsap.fromTo(osc, { [key]: -1 }, { [key]: 1, duration: period / 2, ease: "sine.inOut", yoyo: true, repeat: -1 });
        tween.progress(phase);
        tweens.push(tween);
      };

      floats.current = tiles.map((el, i) => {
        const osc: Oscillators = { x: 0, x2: 0, y: 0, y2: 0, s: 0 };
        // Periods in seconds: every tile, every axis different; none in sync.
        oscillate(osc, "x", 9 + seeded(i, 1) * 7, seeded(i, 2));
        oscillate(osc, "x2", 19 + seeded(i, 3) * 11, seeded(i, 4));
        oscillate(osc, "y", 7 + seeded(i, 5) * 6, seeded(i, 6));
        oscillate(osc, "y2", 16 + seeded(i, 7) * 10, seeded(i, 8));
        oscillate(osc, "s", 11 + seeded(i, 10) * 8, seeded(i, 11));
        const { amp, breath, par } = targetsFor(scene.current, i);
        return {
          el,
          art: el.firstElementChild as HTMLElement | null,
          osc,
          shapeX: 0.55 + seeded(i, 12) * 0.45,
          shapeY: 0.65 + seeded(i, 13) * 0.35,
          amp,
          ampTarget: amp,
          breath,
          breathTarget: breath,
          par,
          parTarget: par,
          lift: 0,
          originX: 0,
          originY: 0,
          originFor: "",
          outX: NaN,
          outY: NaN,
          outScale: "",
          outArt: NaN,
        };
      });

      // Fade the motion in once the entrance has mostly settled (or soon, if it already played).
      const envelope = { v: 0 };
      const introRunning = hero.dataset.intro !== undefined;
      const fadeIn = gsap.to(envelope, { v: 1, duration: 3, delay: introRunning ? 1.8 : 0.3, ease: "power1.inOut" });

      let unit = Math.min(window.innerWidth, window.innerHeight) / 100;
      const onResize = () => {
        unit = Math.min(window.innerWidth, window.innerHeight) / 100;
        for (const f of floats.current) f.originFor = ""; // same transform string, new pixel values
      };
      window.addEventListener("resize", onResize);

      const limit = (v: number) => Math.max(-MAX_OFFSET, Math.min(MAX_OFFSET, v));
      // Smoothed pointer: the scene follows this, never the raw mouse.
      const eye = { x: 0, y: 0 };
      const tick = (_time: number, deltaMs: number) => {
        const dt = Math.min(deltaMs, 100) / 1000;
        const glide = 1 - Math.exp(-dt / (AMP_GLIDE / 3));
        const follow = 1 - Math.exp(-dt / PAR_EASE);
        const liftStep = 1 - Math.exp(-dt / LIFT_EASE);
        const env = envelope.v;
        const p = pointer.current;
        const sc = scene.current;
        eye.x += (p.x - eye.x) * follow;
        eye.y += (p.y - eye.y) * follow;

        // Reads first (lifted tiles only, and only when the sphere changed their transform), so the
        // writes below never force a style flush mid-loop. With the sphere still, nothing is read.
        floats.current.forEach((f, i) => {
          const t = targetsFor(sc, i);
          f.ampTarget = t.amp;
          f.breathTarget = t.breath;
          f.parTarget = t.par;
          const target = p.hover === i ? (i === sc.current ? LIFT_DOMINANT : LIFT) : 0;
          f.lift += (target - f.lift) * liftStep;
          if (f.lift < 1e-4 && target === 0) f.lift = 0;
          // The intro tweens --is / --ir without changing the transform string: read every frame while it runs.
          if (f.lift > 0 && (f.el.style.transform !== f.originFor || hero.dataset.intro !== undefined)) {
            f.originFor = f.el.style.transform;
            const m = new DOMMatrixReadOnly(getComputedStyle(f.el).transform);
            f.originX = m.e;
            f.originY = m.f;
          }
        });

        for (const f of floats.current) {
          f.amp += (f.ampTarget - f.amp) * glide;
          f.breath += (f.breathTarget - f.breath) * glide;
          f.par += (f.parTarget - f.par) * glide;
          const { x, x2, y, y2, s } = f.osc;
          const a = f.amp * env;
          const floatX = limit(a * f.shapeX * (0.72 * x + 0.28 * x2));
          const floatY = limit(a * f.shapeY * (0.7 * y + 0.3 * y2));
          // Against the pointer, so the scene seems to turn toward where you look.
          // Eased in with the float, so a mouse already resting at an edge never snaps the scene.
          const parX = -eye.x * f.par * env;
          const parY = -eye.y * f.par * 0.8 * env;
          // Scale pivots on the layout origin: pull the tile back so it grows about its centre.
          const dx = (floatX + parX) * unit - f.lift * f.originX;
          const dy = (floatY + parY) * unit - f.lift * f.originY;
          if (Math.abs(dx - f.outX) >= MIN_STEP_PX || Math.abs(dy - f.outY) >= MIN_STEP_PX || Number.isNaN(f.outX)) {
            f.outX = dx;
            f.outY = dy;
            f.el.style.translate = `${dx.toFixed(2)}px ${dy.toFixed(2)}px`;
          }
          const scale = f.lift > 0 ? (1 + f.lift).toFixed(4) : "";
          if (scale !== f.outScale) {
            f.outScale = scale;
            if (scale) f.el.style.scale = scale;
            else f.el.style.removeProperty("scale");
          }
          const art = 1 + (1 + s) * f.breath * env;
          if (f.art && (Math.abs(art - f.outArt) >= MIN_STEP_SCALE || Number.isNaN(f.outArt))) {
            f.outArt = art;
            f.art.style.scale = art.toFixed(4);
          }
        }
      };
      gsap.ticker.add(tick);


      stop = () => {
        gsap.ticker.remove(tick);
        window.removeEventListener("resize", onResize);
        fadeIn.kill();
        for (const t of tweens) t.kill();
        for (const f of floats.current) {
          f.el.style.removeProperty("translate");
          f.el.style.removeProperty("scale");
          f.art?.style.removeProperty("scale");
        }
        floats.current = [];
        stop = null;
      };
    };

    const sync = () => {
      if (media.matches) stop?.();
      else if (!stop) start();
    };
    sync();
    media.addEventListener("change", sync);
    return () => {
      media.removeEventListener("change", sync);
      stop?.();
    };
  }, [heroRef, scene, pointer]);
}
