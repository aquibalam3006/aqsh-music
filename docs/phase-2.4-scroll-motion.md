# Phase 2.4: scroll-driven cinematic motion

## What the reference actually does

We observed alessandroressia.com live in headless Edge over CDP. The capture script is `screens/phase-2.4/reference-capture.mjs`.

- **The home page never scrolls.** `scrollY` stays 0 and the document height equals the viewport. There is no scroll timeline to attach to.
- **Scroll input rotates a sphere of frames.** The wheel, horizontal wheel and drag all rotate a WebGL sphere of frames. Frames grow as they come to the front and recede as they go round the back.
- **The title follows the frontmost frame.** The bottom-left title updates *while* the sphere turns, with a letter-by-letter reveal.
- **Motion eases out.** It settles about 1 s after the input stops.

So the closest supported behaviour is **input-driven rotation**, not a scrolling page with ScrollTrigger scenes.

## What AQSH does

The artwork now sits on a Fibonacci sphere. `src/lib/collage.ts` is shared with the static layout, so the first paint is identical. Quaternion rotation lives in `src/lib/quaternion.ts` and is driven by `src/components/hero/useCollageSphere.ts`.

| Requirement | Implementation |
|---|---|
| 1. Artwork moves with scroll | The wheel spins the sphere about X and Y. Drag and touch rotate it 1:1, with flick momentum. |
| 2. Smooth image scaling | Each tile's scale comes from its depth on the sphere, so tiles grow smoothly as they approach the front. |
| 3. Controlled composition transitions | On release, the nearest artwork slerps to centre (power3.out, 1.1–2 s). Prev/Next/tap use the same path. |
| 4. Progressive reveal | The title and meta re-reveal letter by letter whenever the front artwork changes (`HeroBar.tsx`). |
| 5. Identity preserved | Same tiles, grain, edge fades, entrance, float, parallax, hover light and caption. The initial composition is unchanged. |
| 6. GSAP | GSAP **Observer** handles wheel, touch and pointer input; the GSAP ticker renders. ScrollTrigger is not used, because the reference home has no scroll position. A ScrollTrigger would have nothing to track, and adding scroll length would mean inventing sections (excluded by requirement 10). |
| 7. Synchronised with input | Rendering is per frame from one quaternion, with no React renders during motion. Live titles track the frontmost tile. |
| 8. No layout jumps | Motion uses transforms only. CLS is 0 at all sizes and the document height equals the viewport. |
| 9. Responsive | The sphere uses the same `--L`/`--Lx`/`--Ly` units, so it scales with viewport and orientation. Touch uses `touch-action: pinch-zoom`, so a page pan never fights the drag. |
| 10. No new sections | None were added. |

Reduced motion: one wheel gesture or swipe steps exactly one artwork, which jumps into place instantly.

## Intentional difference

The reference leaves the sphere wherever it stops. AQSH **snaps the nearest artwork to centre** so the hero always keeps one dominant artwork, which carries the title, play state and caption. This is a deliberate choice, made to keep the Phase 1–2.3 hero identity.

## Test results

Results come from `screens/phase-2.4/scroll-test.mjs`, run against the dev server. The raw data is in `scroll-report.json`.

| | Desktop 1440×900 | Tablet 768×1024 | Mobile 390×844 |
|---|---|---|---|
| CLS | 0 | 0 | 0 |
| Page scroll (scrollY / doc height) | 0 / 900 | 0 / 1024 | 0 / 844 |
| Input → first motion | 38 ms | 42 ms | 50 ms |
| Wheel burst (6×100) live titles | 4 (same count as the reference) | 4 | 4 |
| Settles after input | 1.02 s | 0.86 s | 0.75 s |
| Dominant off-centre after settle | ≤0.5 px | ≤0.4 px | ≤0.2 px |
| Drag: pointer → front tile | −360 → −304 px | −179 → −175 px | −91 → −91 px |
| Prev/Next duration, monotonic growth | 1.34 s, yes | 1.34 s, yes | 1.37 s, yes |
| Tap on a secondary selects it | yes | yes | yes |
| Reduced motion: one gesture | 1 step, instant | 1 step, instant | 1 step, instant |
| fps during spin | 112 | 129 | 130 |

There were no console errors. On desktop, drag follows at about 85 %: the measured tile sits off-centre, where the sphere's curvature foreshortens its travel.

**Visual comparison:** `screens/phase-2.4/reference-vs-aqsh-wheel.png` shows the same wheel gesture on the reference (left) and AQSH (right) at 0.1–2.6 s. Both sites show the same sequence:

1. Frames sweep up.
2. Near frames grow and far frames shrink.
3. The title changes during the motion.
4. The composition settles within about 1 s.

## Known limits

- `next build` still fails with EPERM on `.next/server/app/favicon.ico`. This is a file lock from OneDrive or the running dev server, not a code error. `tsc` and `eslint` pass.
- On a very fast spin the front tile can move about 85–120 px per frame. This is comparable to the reference's fast spin.
