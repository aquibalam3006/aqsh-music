"use client";

import gsap from "gsap";
import { Observer } from "gsap/Observer";
import { useEffect, useRef, type RefObject } from "react";
import { FRONT, TILE_BASE, depthOf, normalize, project, spherePoints, type Placement } from "@/lib/collage";
import { angleBetween, between, fromAxisAngle, multiply, normalizeQuat, rotate, slerp, type Quat } from "@/lib/quaternion";
import { createSceneState, type SceneState } from "./scene";

gsap.registerPlugin(Observer);

/**
 * The collage as a live 3D sphere, driven by the wheel, trackpad and drag
 * (the reference's home page doesn't scroll: its wheel turns the sphere).
 *
 * - Input (GSAP Observer): wheel / trackpad turns the sphere, vertical about
 *   X and horizontal about Y. Wheel input adds to a pending spin that eases
 *   out each frame, so the motion stays in step with the input yet never
 *   jumps. Dragging (mouse or touch) turns the sphere directly under the
 *   pointer (its front follows 1:1), and a flick carries on with momentum.
 * - While turning freely, the artwork nearest the front becomes the current
 *   one live (title, play target), as on the reference.
 * - When input settles, the nearest artwork glides to the exact centre. This
 *   differs from the reference on purpose: our hero is built around one
 *   centred, dominant artwork.
 * - Prev / Next / keys / clicks rotate the sphere along the shortest arc
 *   (slerp, 1.1–2.0s by angle, power3.out): the chosen artwork comes forward
 *   and grows with depth while the others swing around the sphere.
 *
 * Every frame the sphere moves, each tile gets its projected transform and
 * z-index (the same projection the server render uses, so the first frame
 * matches it exactly). The transform keeps the --ir / --is hooks the entrance
 * animation uses. Nothing is written while the sphere is still.
 *
 * Reduced motion: each wheel gesture or swipe steps one artwork, and the
 * sphere jumps to it without animating. Switching it on mid-motion stops the
 * sphere at once and places the nearest artwork.
 *
 * Conflicts: input always wins over a programmed travel (wheel or drag kills
 * the slerp, also when Prev / Next is pressed in the middle of a drag), and a
 * travel always clears any pending spin. Unchanged transforms and z-indexes
 * are never rewritten.
 */

/** Wheel: radians per pixel of wheel delta. */
const WHEEL_SPEED = 0.0032;
/** Largest pending spin (radians): fast flicks can't send the sphere whirling. */
const MAX_SPIN = 2.4;
/** Spin easing time constants (s): ~0.05/frame on desktop, ~0.12/frame on touch (as the reference). */
const SPIN_EASE = 0.32;
const SPIN_EASE_TOUCH = 0.13;
/** Quiet time after the last input before the nearest artwork is centred (ms). */
const SETTLE_DELAY = 160;
/** Drag release: seconds of momentum carried from the flick velocity, and its cap (radians). */
const FLICK = 0.22;
const MAX_FLICK = 1.2;
/** Reduced motion: wheel delta / swipe distance that counts as one step, and the lock between steps. */
const STEP_WHEEL = 50;
const STEP_SWIPE = 40;
const STEP_LOCK = 450;

const X_AXIS = { x: 1, y: 0, z: 0 };
const Y_AXIS = { x: 0, y: 1, z: 0 };

const transformOf = (p: Placement) =>
  `translate(calc(-50% + var(--Lx) * ${p.x} * var(--ir, 1)), calc(-50% + var(--Ly) * ${p.y} * var(--ir, 1))) scale(calc(${p.scale} * var(--is, 1)))`;

type Options = {
  heroRef: RefObject<HTMLElement | null>;
  count: number;
  /** Selection the server rendered at the front. */
  initial: number;
  selected: number;
  /** The nearest artwork changed during free rotation. */
  onNearest: (index: number) => void;
  /** Reduced motion: step the selection by ±1. */
  onStep: (delta: number) => void;
  /** Any wheel / drag input (e.g. to finish the entrance animation). */
  onInteract: () => void;
};

type Engine = {
  goTo: (index: number) => void;
  /** Last selection the engine reported or was sent to. */
  reported: number;
};

/** Returns the live scene state (depths, current artwork) for the other motion hooks. */
export function useCollageSphere({ heroRef, count, initial, selected, onNearest, onStep, onInteract }: Options) {
  const scene = useRef<SceneState>(createSceneState(count, initial));
  const engine = useRef<Engine | null>(null);
  const callbacks = useRef({ onNearest, onStep, onInteract });
  // Latest selection, for (re)starting the engine where React state says the sphere is.
  const selectedRef = useRef(selected);
  useEffect(() => {
    callbacks.current = { onNearest, onStep, onInteract };
  }, [onNearest, onStep, onInteract]);

  useEffect(() => {
    const hero = heroRef.current;
    const collage = hero?.querySelector<HTMLElement>(".collage");
    if (!hero || !collage) return;
    const tiles: HTMLElement[] = [];
    collage.querySelectorAll<HTMLElement>(".collage-tile").forEach((t) => (tiles[Number(t.dataset.index)] = t));
    const points = spherePoints(count);
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    const coarse = window.matchMedia("(pointer: coarse)");

    // Effects re-run with state preserved when the route is shown again (Next's cacheComponents keeps
    // visited routes in a hidden <Activity>): start from the current selection, not the first one.
    const start = selectedRef.current;
    scene.current.current = start;
    let q: Quat = between(normalize(points[start] ?? points[0]), FRONT);
    const spin = { x: 0, y: 0 };
    let tween: gsap.core.Tween | null = null;
    let free = false; // turned by input, not yet centred
    let dragging = false;
    let lastInput = 0;
    let dirty = false;
    let nearest = start;
    // Last values written per tile: unchanged ones are skipped, so a tile never gets a no-op style write.
    const written = tiles.map((t) => ({ transform: t?.style.transform ?? "", z: t?.style.zIndex ?? "" }));

    const render = () => {
      let best = -Infinity;
      for (let i = 0; i < tiles.length; i++) {
        const tile = tiles[i];
        const p = rotate(q, points[i]);
        scene.current.depth[i] = depthOf(p);
        if (p.z > best) {
          best = p.z;
          nearest = i;
        }
        if (!tile) continue;
        const pl = project(p, i);
        const transform = transformOf(pl);
        const z = String(pl.z);
        const w = written[i];
        if (transform !== w.transform) tile.style.transform = w.transform = transform;
        if (z !== w.z) tile.style.zIndex = w.z = z;
      }
    };
    render(); // identical to the server render on first load; fills the depths

    const goTo = (index: number) => {
      tween?.kill();
      tween = null;
      spin.x = spin.y = 0;
      free = false;
      self.reported = index;
      scene.current.current = index;
      const from = q;
      const to = normalizeQuat(multiply(between(normalize(rotate(q, points[index])), FRONT), q));
      const angle = angleBetween(from, to);
      if (reduced.matches || angle < 1e-4) {
        q = to;
        dirty = true;
        return;
      }
      const progress = { t: 0 };
      tween = gsap.to(progress, {
        t: 1,
        duration: Math.min(2, 1.1 + (0.9 * angle) / Math.PI),
        ease: "power3.out",
        onUpdate: () => {
          q = slerp(from, to, progress.t);
          dirty = true;
        },
        onComplete: () => {
          tween = null;
        },
      });
    };
    const self: Engine = { goTo, reported: start };
    engine.current = self;

    // Free rotation from input: apply part of the pending spin each frame.
    const tick = (_t: number, deltaMs: number) => {
      const dt = Math.min(deltaMs, 100) / 1000;
      if (Math.abs(spin.x) + Math.abs(spin.y) > 1e-5) {
        const k = 1 - Math.exp(-dt / (coarse.matches ? SPIN_EASE_TOUCH : SPIN_EASE));
        const ax = spin.x * k;
        const ay = spin.y * k;
        spin.x -= ax;
        spin.y -= ay;
        // World axes (applied on the left), so "up" stays up however the sphere is turned.
        q = normalizeQuat(multiply(multiply(fromAxisAngle(Y_AXIS, ay), fromAxisAngle(X_AXIS, ax)), q));
        dirty = true;
      }
      // A settle can be due with nothing else moving (input stopped while the spin had already died out).
      if (free && !dragging && !tween && performance.now() - lastInput > SETTLE_DELAY) dirty = true;
      if (!dirty) return;
      dirty = false;
      render();
      // Live current artwork while turning freely (not during a programmed slerp).
      if (free && !tween && nearest !== self.reported) {
        self.reported = nearest;
        scene.current.current = nearest;
        callbacks.current.onNearest(nearest);
      }
      if (free && !dragging && performance.now() - lastInput > SETTLE_DELAY && Math.abs(spin.x) + Math.abs(spin.y) < 0.004) {
        goTo(nearest);
      }
    };
    gsap.ticker.add(tick);

    // Reduced motion switched on mid-motion: stop at once and place the nearest artwork, without animating.
    const onReducedChange = () => {
      if (!reduced.matches) return;
      dragging = false;
      if (free) goTo(nearest);
      else if (tween) goTo(self.reported);
      spin.x = spin.y = 0;
    };
    reduced.addEventListener("change", onReducedChange);

    const beginInput = () => {
      callbacks.current.onInteract();
      lastInput = performance.now();
      if (tween) {
        tween.kill();
        tween = null;
      }
      free = true;
    };
    // Turn the sphere now about the world axes (drag follows the pointer without easing).
    const turn = (ax: number, ay: number) => {
      q = normalizeQuat(multiply(multiply(fromAxisAngle(Y_AXIS, ay), fromAxisAngle(X_AXIS, ax)), q));
      dirty = true;
    };
    const addSpin = (ax: number, ay: number) => {
      spin.x = Math.max(-MAX_SPIN, Math.min(MAX_SPIN, spin.x + ax));
      spin.y = Math.max(-MAX_SPIN, Math.min(MAX_SPIN, spin.y + ay));
    };
    /** Pixels the front of the sphere moves per radian: drag follows the pointer 1:1. */
    const pxPerRadian = () => {
      const h = tiles[0]?.offsetHeight ?? window.innerHeight * TILE_BASE;
      const L = h / TILE_BASE;
      return L * 0.8;
    };

    // Reduced motion: discrete steps.
    let stepAcc = 0;
    let stepLock = 0;
    const stepFrom = (delta: number, threshold: number) => {
      const now = performance.now();
      stepAcc += delta;
      if (now < stepLock || Math.abs(stepAcc) < threshold) return;
      callbacks.current.onStep(Math.sign(stepAcc));
      stepAcc = 0;
      stepLock = now + STEP_LOCK;
    };

    const wheel = Observer.create({
      target: window,
      type: "wheel",
      onChange: (o) => {
        const e = o.event as WheelEvent;
        if (e.ctrlKey) return; // trackpad pinch / browser zoom
        const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? window.innerHeight : 1;
        const dx = e.deltaX * unit;
        const dy = e.deltaY * unit;
        callbacks.current.onInteract();
        if (reduced.matches) return stepFrom(Math.abs(dy) >= Math.abs(dx) ? dy : dx, STEP_WHEEL);
        beginInput();
        // Scrolling down lifts the sphere's front upward; scrolling right moves it left.
        addSpin(-dy * WHEEL_SPEED, -dx * WHEEL_SPEED);
      },
    });

    let moved = 0;
    let swipe = 0;
    // Pointer position at the last drag update: deltas are computed here, so none are lost between callbacks.
    const last = { x: 0, y: 0 };
    const drag = Observer.create({
      target: collage,
      type: "touch,pointer",
      dragMinimum: 4,
      onPress: (o) => {
        moved = 0;
        swipe = 0;
        last.x = o.x ?? 0;
        last.y = o.y ?? 0;
      },
      onDragStart: () => {
        dragging = true;
        if (!reduced.matches) beginInput();
      },
      onDrag: (o) => {
        const dx = (o.x ?? last.x) - last.x;
        const dy = (o.y ?? last.y) - last.y;
        last.x += dx;
        last.y += dy;
        moved += Math.hypot(dx, dy);
        if (reduced.matches) {
          swipe += Math.abs(dx) >= Math.abs(dy) ? -dx : -dy;
          return;
        }
        // Prev / Next / a key pressed mid-drag started a travel: the hand on the sphere wins.
        if (!free) beginInput();
        lastInput = performance.now();
        const k = pxPerRadian();
        turn(dy / k, dx / k);
      },
      onDragEnd: (o) => {
        dragging = false;
        lastInput = performance.now();
        if (reduced.matches) return stepFrom(swipe, STEP_SWIPE);
        // Momentum: carry the release velocity (px/s) on as an easing spin.
        const k = pxPerRadian();
        const cap = (v: number) => Math.max(-MAX_FLICK, Math.min(MAX_FLICK, v));
        addSpin(cap((o.velocityY / k) * FLICK), cap((o.velocityX / k) * FLICK));
      },
    });
    // A drag must not also click the artwork it ended on.
    const swallowClick = (e: MouseEvent) => {
      if (moved > 6) {
        e.stopPropagation();
        e.preventDefault();
        moved = 0;
      }
    };
    collage.addEventListener("click", swallowClick, true);

    return () => {
      gsap.ticker.remove(tick);
      reduced.removeEventListener("change", onReducedChange);
      tween?.kill();
      wheel.kill();
      drag.kill();
      collage.removeEventListener("click", swallowClick, true);
      engine.current = null;
    };
  }, [heroRef, count, initial]);

  // Selections from Prev / Next / keys / clicks rotate the sphere; live updates from turning don't.
  useEffect(() => {
    selectedRef.current = selected;
    const e = engine.current;
    if (e && selected !== e.reported) e.goTo(selected);
  }, [selected]);

  return scene;
}
