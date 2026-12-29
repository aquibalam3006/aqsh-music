"use client";

import gsap from "gsap";
import { useCallback, useLayoutEffect, useRef, type RefObject } from "react";

/**
 * Cinematic entrance for the hero: one GSAP timeline, played once per page load.
 *
 * Choreography (seconds):
 *   0.00  fog haze swells in and settles (opacity, scale 1.15 → 1)
 *   0.15  the name behind the artworks fades in and settles (opacity, scale 1.12 → 1)
 *   0.20  dominant artwork: an aperture opens (clip-path), the frame grows
 *         0.88 → 1 and the image inside settles from a 1.22 push-in
 *   0.35  brand types in letter by letter
 *   0.60  secondary artworks bloom outward from the centre, nearest first:
 *         each starts drawn in toward the middle and smaller, then expands
 *         into its final place; far tiles fade more slowly
 *   0.95  nav items drift in from the left, the active dot pops in after
 *   1.00  profile icon draws its outline
 *   1.25  current title fades in letter by letter, warming from the accent
 *   1.55  Prev / Next drift in from the right edge; kind · year follow the title
 *
 * Only opacity, transforms, clip-path and colour animate, so nothing moves in
 * layout. Tile motion goes through CSS variables (--is scale, --ir radial
 * spread) that the tile's own transform already reads, so the positions
 * computed for the collage are never overwritten.
 *
 * Before hydration the page is held hidden by CSS (`data-intro="pending"`,
 * see globals.css), so the final frame never flashes. If scripts fail, a
 * CSS fail-safe reveals everything after a few seconds.
 */

/** Set once the intro has started in this page load; returning to Home doesn't replay it. */
let played = false;

const TILE_PROPS = ["opacity", "clip-path", "--is", "--ir"] as const;

export function useHeroIntro(heroRef: RefObject<HTMLElement | null>) {
  const timeline = useRef<gsap.core.Timeline | null>(null);

  useLayoutEffect(() => {
    const hero = heroRef.current;
    if (!hero) return;
    if (played || hero.dataset.intro !== "pending") {
      delete hero.dataset.intro;
      return;
    }
    played = true;

    const header = document.querySelector<HTMLElement>("[data-site-header]");
    const all = (root: ParentNode | null | undefined, selector: string) =>
      root ? Array.from(root.querySelectorAll<HTMLElement>(selector)) : [];

    const fog = hero.querySelector<HTMLElement>(".hero-fog");
    const word = all(hero, ".hero-word");
    const tiles = all(hero, ".collage-tile");
    const main = hero.querySelector<HTMLElement>(".collage-tile[data-current]");
    const mainArt = main?.firstElementChild as HTMLElement | null | undefined;
    // Nearest (highest z) first, so the bloom spreads from the front cluster outward.
    const depthOf = (t: HTMLElement) => Number(t.style.zIndex) || 0;
    const rest = tiles.filter((t) => t !== main).sort((a, b) => depthOf(b) - depthOf(a));
    const brandChars = all(header, "[data-brand] [data-char]");
    const navItems = all(header, "nav li");
    const activeDot = header?.querySelector<HTMLElement>("nav .is-active");
    const strokes = all(header, "[data-profile] svg > *");
    const titleChars = all(hero, "[data-title] [data-char]");
    const meta = all(hero, "[data-meta]");
    const controls = all(hero, "[data-control]");
    // Elements with no React-set inline style: safe to clear completely afterwards.
    const plain = [fog, ...word, ...brandChars, ...navItems, activeDot, ...strokes, ...titleChars, ...meta, ...controls]
      .filter((el): el is HTMLElement => Boolean(el));

    const root = getComputedStyle(document.documentElement);
    const accent = root.getPropertyValue("--accent").trim() || "#c8f73c";
    const foreground = root.getPropertyValue("--foreground").trim() || "#f5edf4";
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    // Hand everything back to the stylesheet. Tiles keep their React-set
    // transform, z-index and ratio; only what the intro added is removed.
    const release = () => {
      for (const t of tiles) for (const p of TILE_PROPS) t.style.removeProperty(p);
      gsap.set(plain, { clearProps: "all" });
      // next/image sets its own inline styles on <img>: remove only the transform.
      if (mainArt) gsap.set(mainArt, { clearProps: "transform" });
      // GSAP also stamps transform-origin on SVG children it touches; clearProps leaves it.
      for (const s of strokes) s.removeAttribute("style");
      delete hero.dataset.intro;
    };

    const ctx = gsap.context(() => {
      const tl = gsap.timeline({ defaults: { ease: "power3.out" }, onComplete: release });
      timeline.current = tl;

      if (reduced) {
        // One short, still cross-fade: no scale, drift or drawing.
        tl.fromTo([fog, ...word, ...tiles, ...brandChars, ...navItems, ...titleChars, ...meta, ...controls].filter(Boolean),
          { opacity: 0 }, { opacity: 1, duration: 0.3, ease: "none" });
        return;
      }

      // Background: the haze swells in and settles.
      if (fog) tl.fromTo(fog, { opacity: 0, scale: 1.15 }, { opacity: 1, scale: 1, duration: 2.6, ease: "power2.out" }, 0);

      // The name inside the sphere.
      tl.fromTo(word, { opacity: 0, scale: 1.12 }, { opacity: 1, scale: 1, duration: 2.4, ease: "expo.out" }, 0.15);

      // Dominant artwork: aperture opens while the frame grows and the image settles.
      if (main) {
        tl.fromTo(main, { opacity: 0 }, { opacity: 1, duration: 1.1, ease: "power1.out" }, 0.2)
          .fromTo(main, { clipPath: "inset(18% 22% 18% 22%)" }, { clipPath: "inset(0% 0% 0% 0%)", duration: 1.9, ease: "expo.out" }, 0.2)
          .fromTo(main, { "--is": 0.88 }, { "--is": 1, duration: 2.4, ease: "expo.out" }, 0.2);
        if (mainArt) tl.fromTo(mainArt, { scale: 1.22 }, { scale: 1, duration: 2.8, ease: "expo.out" }, 0.2);
      }

      // Secondary artworks bloom outward, nearest first; far ones linger in the haze longer.
      rest.forEach((tile, i) => {
        const depth = Math.min(1, depthOf(tile) / 100); // 0 = back of the sphere, 1 = front
        const at = 0.6 + i * 0.045;
        tl.fromTo(tile, { opacity: 0 }, { opacity: 1, duration: 0.8 + (1 - depth) * 0.9, ease: "power1.out" }, at)
          .fromTo(tile, { "--ir": 0.7 + depth * 0.15, "--is": 0.55 }, { "--ir": 1, "--is": 1, duration: 2.3, ease: "expo.out" }, at);
      });

      // Brand types itself in.
      tl.fromTo(brandChars, { opacity: 0 }, { opacity: 1, duration: 0.35, ease: "none", stagger: 0.035 }, 0.35);

      // Navigation drifts in from the left; the active dot pops once it lands.
      tl.fromTo(navItems, { opacity: 0, x: -10 }, { opacity: 1, x: 0, duration: 1.1, stagger: 0.08 }, 0.95);
      if (activeDot) tl.fromTo(activeDot, { "--dot": 0 }, { "--dot": 1, duration: 0.7, ease: "back.out(3)" }, 1.4);

      // Profile icon draws its outline (each shape has pathLength = 1).
      tl.fromTo(strokes, { strokeDasharray: 1, strokeDashoffset: 1 }, { strokeDashoffset: 0, duration: 1.4, ease: "power2.inOut", stagger: 0.14 }, 1.0);

      // Current title: letters fade in, warming from the accent to the text colour.
      tl.fromTo(titleChars, { opacity: 0, color: accent }, { opacity: 1, color: foreground, duration: 0.7, ease: "power1.out", stagger: 0.025 }, 1.25);
      tl.fromTo(meta, { opacity: 0 }, { opacity: 1, duration: 0.9, ease: "power1.out" }, 1.25 + titleChars.length * 0.025);

      // Prev / Next drift in from the right edge.
      tl.fromTo(controls, { opacity: 0, x: 10 }, { opacity: 1, x: 0, duration: 1.1, stagger: 0.1 }, 1.55);
    }, hero);

    // From-states are applied; the CSS hold can lift (still before first paint),
    // and "playing" keeps tile transitions off so they don't fight the tweens.
    hero.dataset.intro = "playing";

    return () => {
      const finished = timeline.current?.progress() === 1;
      timeline.current = null;
      ctx.revert();
      for (const t of tiles) for (const p of TILE_PROPS) t.style.removeProperty(p);
      if (finished) {
        delete hero.dataset.intro;
      } else {
        // Interrupted (Strict Mode re-run, or the page hidden mid-intro): allow it to start over.
        played = false;
        hero.dataset.intro = "pending";
      }
    };
  }, [heroRef]);

  /** Jump the intro to its end, e.g. when the visitor starts browsing before it finishes. */
  return useCallback(() => {
    const tl = timeline.current;
    if (tl && tl.progress() < 1) tl.progress(1);
  }, []);
}
