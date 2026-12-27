# Phase 1.5: responsive hero and visual QA

Date: 2026-12-15. Captured with headless Edge driven over the DevTools protocol, which gives exact viewports. The 390px capture in Phase 1.2 was clipped because headless Edge has a minimum window width of about 500px. Touch emulation is on for the tablet and mobile sizes. The Next.js dev badge was removed before each capture.

Re-run with the dev server on :3000: `node docs/screens/phase-1.5/qa-capture.mjs <outDir>`. The script saves one PNG per viewport and a `report.json` of the checks.

## Results (after fixes)

| Viewport | H-overflow | Tiles visible | Dominant (w×h, % of width) | Dominant is largest | Profile target | Console errors |
|---|---|---|---|---|---|---|
| Desktop 1920×1080 | none | 28/28 | 612×345, 32% | yes | 50×45, in view | 0 |
| Desktop 1440×900 | none | 28/28 | 459×258, 32% | yes | 47×44 | 0 |
| Laptop 1280×720 | none | 28/28 | 408×230, 32% | yes | 47×44 | 0 |
| Laptop 1024×768 | none | 28/28 | 358×201, 35% | yes | 47×44 | 0 |
| Tablet 1180×820 (landscape) | none | 28/28 | 382×215, 32% | yes | 47×44 | 0 |
| Tablet 834×1194 | none | 22/28 | 612×344, 73% | yes | 47×44 | 0 |
| Tablet 768×1024 | none | 23/28 | 525×295, 68% | yes | 45×44 | 0 |
| Mobile 430×932 | none | 18/28 | 395×222, 92% | yes | 45×44 | 0 |
| Mobile 390×844 | none | 18/28 | 358×201, 92% | yes | 45×44 | 0 |
| Mobile 360×640 | none | 19/28 | 328×184, 91% | yes | 45×44 | 0 |
| Mobile 320×568 | none | 19/28 | 291×164, 91% | yes | 45×44 | 0 |
| Mobile 844×390 (landscape) | none | 23/28 | 269×151, 32% | yes | 47×44 | 0 |

- At every size the second-largest tile is 0.74× the dominant tile's area, so the hierarchy holds.
- Artwork: all 28 pieces render their generated art; none came out empty. No real image files exist yet (`src` is unset on every artwork), so the `next/image` path has not been exercised.
- Every header and bar control can be hit at its centre: no artwork tile intercepts clicks.

## Issues found and fixed

| # | Issue (before) | Fix |
|---|---|---|
| 1 | Phones were sized by height only. The dominant piece was 101% wide at 390px but 83% at 360px and 320px. | Portrait screens size the tiles from the width, `--L: min(197vw, 110dvh)`, so the dominant 16:9 piece is about 92% wide on every phone and 68–73% on upright tablets. The vertical spread `--Ly` always fills the screen height. Tile positions now use separate `--Lx` / `--Ly` units. |
| 2 | Large tiles sat behind the title, Prev/Next and the nav at ≤768px. The fades were linear and only about 75–80% opaque where the text sits. | The fades are near-solid (≥90%) for the depth of the header text and of the bar, then ease out. The top band is deeper on touch screens, where the nav rows are taller. |
| 3 | On the 844×390 landscape phone, the fixed 240px top fade covered about 60% of the screen. | The eased part of each fade is capped by viewport height (`min(170px, 18dvh)` / `min(110px, 14dvh)`). |
| 4 | The profile button's hit area poked 1px past the right edge at ≤768px. It was also centred in a 71px-tall cell, so the icon sat below the first line of text. | The target is ≥44×44 and ends exactly at the viewport edge, and the icon is top-aligned with the brand and nav. |
| 5 | Nav links were about 21px tall on touch screens, and their hit boxes overlapped. | On `pointer: coarse`, the links are 24px targets with no overlap (WCAG 2.5.8). |

Remaining notes, not defects:
- On desktop, the nav links' hover boxes still overlap by about 4px, because the hover box has 3px padding. That is invisible, and harmless with a mouse.
- A 2.39:1 scope frame selected on a phone spans 114% of the width (`mobile-390x844-scope-selected.png`). It still reads as the dominant image, and the full-bleed crop is cinematic.
- The checker's "title × Prev" overlap on phones is a false positive. It comes from the visually hidden (`sr-only`) kind/year span.
- The Next.js dev badge (bottom left) overlaps the title in development only. It is not in production builds.

## Comparison with the reference

Reference captures: `docs/reference/ref-1440x900.png` and `ref-390x844.png`. Ours: `docs/screens/phase-1.5/`.

| Aspect | Reference | AQSH hero | Match |
|---|---|---|---|
| Composition | Full-screen collage from a sphere projection, with the UI pinned to the corners | Same geometry (Fibonacci sphere, FOV 55°, camera z = 11) | ✓ |
| Dominant size at 1440×900 | Front frames about 25–32% of viewport height | 258px = 29% | ✓ |
| Secondary images | A few medium frames around the front, many small ones further out | Same depth-scaled spread; second-largest is 0.74× the dominant | ✓ |
| Edge fades | White, 240px top / 150px bottom, linear | Charcoal, eased, near-solid behind the text and capped by height | Adapted (legibility on a dark ground) |
| Mobile | Same sphere with no zoom: the dominant spills off the edges, and images run under the nav | The dominant is width-led (92%), spilling only for scope frames; the screen fills vertically and the nav sits on a near-solid band | Adapted (more consistent across phone sizes) |
| Header grid | 8 columns (4 on ≤768px), 13px / 11px inset | Same | ✓ |
| Top-right | Filter column (All / Commercial / …) | Profile icon (per the Phase 1 brief) | Intentional difference |
| Palette | White ground, pale pink accent | Charcoal / fog, dusty pink accent | Intentional (Phase 1 theme) |

## Phase 1 status

Phase 1 (the hero) is complete:
- The hero is responsive and was checked at 12 viewports.
- There is no horizontal overflow at any size.
- The nav and bar text sit on near-solid bands above the artwork.
- The profile icon is accessible at every size.
- All artwork renders, and there are no console errors.
- `tsc` and `eslint` pass.
- No new landing sections were added.
