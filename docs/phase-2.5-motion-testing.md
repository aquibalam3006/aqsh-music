# Phase 2.5: motion integration and performance testing

Date: 2026-12-18. Measured in headless Edge over the DevTools protocol, with real mouse, touch and keyboard input, at 1440×900 (mouse), 768×1024 (touch) and 390×844 (touch, CPU slowed 4× to stand in for a mid-range phone). Every scenario ran on the dev server (React Strict Mode, so every effect mounts twice) before and after the fixes, then on the production build.

Evidence: `docs/screens/phase-2.5/` holds `dev-before/`, `dev-after/` and `prod/` (`motion-report.json` each). To re-run, start the server, create any page at `src/app/motion-unmount-test/page.tsx` (the site has no second page yet), then run `node docs/screens/phase-2.5/motion-test.mjs <outDir>`, and delete the page afterwards.

The hero was not redesigned. No timing, easing, amplitude or look changed.

## The motion system

| Layer | Owner | Writes |
|---|---|---|
| Entrance | `useHeroIntro` | GSAP timeline, once per page load: opacity, clip-path, `--is` / `--ir`, colour |
| Sphere (wheel / drag / Prev / Next / keys) | `useCollageSphere` | tile `transform` and `z-index` |
| Floating, parallax, hover lift | `useFloatingArtwork` | tile `translate` and `scale`, artwork `scale` |
| Hover, caption, light, play state | `useArtworkHover` | attributes, `--lx` / `--ly`, caption `transform` |
| Title reveal | `HeroBar` | title letters' opacity |

Each layer writes its own CSS properties, so none overwrites another's. All per-frame work runs in GSAP's single ticker (one `requestAnimationFrame`), in a fixed order: hover reads first (prioritized), then the sphere, then the float. Only transform-type properties and opacity move every frame.

## What was wrong, and what changed

| # | Problem found | Fix |
|---|---|---|
| 1 | **Conflict:** pressing an arrow key or Prev / Next during a drag started a travel that fought the drag. On touch the drag stopped responding. With a mouse the sphere could end **16–35 px off-centre** and stay there. | A drag that finds a travel running takes over: the travel is killed and the sphere is back under the hand (`useCollageSphere`). |
| 2 | **Reduced motion switched on mid-spin** didn't stop the spin. The sphere could stop up to **330 px off-centre**. | A live listener stops all motion at once and places the nearest artwork without animating. |
| 3 | **Returning to Home** after another page: Next's `cacheComponents` keeps visited pages in a hidden `<Activity>` (state kept, effects re-run). The sphere restarted at the *first* artwork and swung **266–366 px** across to the kept selection. | The engine starts from the current selection. |
| 4 | **Layout thrashing:** hover hit-testing (`elementFromPoint`, `getBoundingClientRect`) ran in its own rAF *after* the float had written styles. The float also read the hovered tile's computed transform every frame. Result: **5.4 style recalcs per frame** while the mouse moved. | Hover reads moved into a prioritized ticker callback, first in each frame while layout is clean. The float reads the computed transform only when the sphere has changed that tile. |
| 5 | **Wasted writes:** the sphere rewrote unchanged transforms and z-indexes. The float wrote every tile every frame, including 0.01 px moves on far tiles and constant `scale: 1` on non-breathing art. | Unchanged values are skipped. Float writes below 0.05 px (or a 0.0002 scale step, ~0.06 px) are skipped, which is invisible. Writes per element per frame fell from 0.47 to 0.10 at idle. |
| 6 | Two background timers (100 ms settle check, 250 ms hover poll) ran for as long as the page was open. | Both moved into the ticker, so they stop with it when the tab is hidden. |

Changed files: `src/components/hero/useCollageSphere.ts`, `useArtworkHover.ts`, `useFloatingArtwork.ts`.

## Results: correctness

All checks passed at all three sizes after the fixes, on both the dev server and the production build. There were no console errors.

| Check | Before | After (dev and prod) |
|---|---|---|
| Key pressed mid-drag: sphere settles centred | fail at all three sizes (2–35 px off) | pass (≤0.3 px) |
| Reduced motion on mid-spin: motion stops within 300 ms | fail at all three sizes | pass, centred ≤0.3 px |
| Back to Home: centred on the first visible frame | fail (266–366 px off) | pass (≤0.3 px); selection kept |
| Wheel during a Prev / Next travel | pass | pass |
| 8 arrow keys in 0.4 s: lands on +8, centred, title fully shown | pass | pass |
| Next pressed during a free spin | pass | pass |
| Wheel during the entrance: intro completes at once, no leftover styles | pass | pass |
| Duplicate instances: one write per element per frame at most, listener sets identical after remount | pass | pass |
| Cleanup on leaving Home: 0 tiles still animated, 0 ms script over 2 s, no extra listeners vs a page without the hero | pass | pass |
| CLS after entrance | 0 | 0 |

The only listener difference after leaving Home is one `scroll` listener on `<html>`. It appears in both versions, so it comes from Next's navigation, not from the hero.

## Results: input

| | Desktop (mouse) | Tablet (touch) | Phone (touch) |
|---|---|---|---|
| Hover: lift 1.040, rim, light, caption on the right tile | ✓ | n/a, no hover state | n/a, no hover state |
| Parallax follows the mouse | ✓ | off (by design) | off (by design) |
| Click / tap the dominant: play, then pause | ✓ | ✓ | ✓ |
| Click / tap a secondary: it travels to the front, centred | ✓ | ✓ | ✓ |
| A drag that ends on the dominant doesn't play it | ✓ | n/a | n/a |
| Swipe turns the sphere and settles centred; page never scrolls | ✓ (drag) | ✓ | ✓ |
| Tab order: Prev, Next, header links; collage tiles not tab stops | ✓ | ✓ | ✓ |
| Focus ring on Next; Enter → next, Space on Prev → previous | ✓ | ✓ | ✓ |
| ← / → browse; Ctrl+→ ignored | ✓ | ✓ | ✓ |
| Reduced motion: no float, one wheel gesture = one instant step | ✓ | ✓ | ✓ |

## Results: performance

Median of 3 runs of 2 s each. Headless Edge renders without a GPU, so absolute numbers are pessimistic and the comparison is what counts. "Recalcs/frame" above 1 means forced style flushes.

**Dev server, before → after**

| Scenario | fps | Recalcs / frame | Style ms / frame |
|---|---|---|---|
| Desktop, idle float | 132 → 144 | 1.02 → 1.02 | 5.0 → 1.9 |
| Desktop, mouse moving over tiles | 85 → 142 | **5.36 → 1.69** | 16.4 → 3.5 |
| Desktop, wheel spin | 64 → 64 | 1.68 → 1.58 | 9.0 → 9.8 |
| Desktop, hovering while spinning | 42 → 40 | 3.08 → 3.14 | 15.6 → 15.6 |
| Tablet, idle float | 141 → 144 | 1.01 → 1.00 | 3.9 → 0.7 |
| Tablet, touch drag | 111 → 141 | 1.01 → 1.08 | 5.5 → 1.7 |
| Phone (4× CPU), idle float | **22 → 92** | 1.20 → 0.98 | 32.0 → 4.6 |
| Phone (4× CPU), touch drag | **21 → 33** | 1.45 → 1.04 | 49.0 → 19.6 |

**Production build, after**

| Scenario | fps | p95 frame | Long frames (>50 ms) |
|---|---|---|---|
| Desktop, idle float | 138 | 7.3 ms | 0 |
| Desktop, mouse moving over tiles | 144 | 7.1 ms | 0 |
| Desktop, wheel spin | 100 | 14.2 ms | 0 |
| Desktop, hovering while spinning | 71 | 21 ms | 0 |
| Tablet, idle float / touch drag | 144 / 143 | 7.1 ms | 0 |
| Phone (4× CPU), idle float | 89 | 20.9 ms | 0 |
| Phone (4× CPU), touch drag | 50 | 41.8 ms | 1 |

Layout ran 0 times per frame in every idle, hover and touch scenario.

## Known limits

- **Hovering a tile while the sphere spins** still costs about 2.5 style recalcs per frame. The lifted tile's transform has to be read after the sphere moves it (one forced recalc), and hover changes refill the caption, which reads its size. This happens only while a mouse rests on a moving tile, and runs at 71 fps in production. Removing it would mean computing the lift pivot from the projection, which isn't worth the complexity yet.
- **Wheel spin on desktop** is the heaviest path: 28 tiles get new `calc()` transforms every frame, plus a React render for each live title change. It runs at 100 fps in production.
- **Play is mouse or touch only**, as in Phase 2.3. A keyboard play control should come with the real player.
- **The production build works.** The EPERM from earlier phases came from the running dev server locking `.next`, not from the code. Stop the dev server before `next build`.

## Phase 2 status

The entrance, floating, mouse parallax, hover, sphere (wheel / drag) and title reveal motion run as one system:

- one ticker, with no layer overwriting another's properties
- input always beats programmed motion
- full cleanup when the hero is hidden or unmounted, and a correct restart when it is shown again
- reduced motion respected live
- verified on mouse, touch and keyboard at desktop, tablet and phone sizes, in dev and production

**Phase 2 is ready for music functionality.** The visual play state, `data-playing` on the hero and tile, is the hook a real audio player can connect to.
