# Phase 2.3: mouse parallax and artwork hover (behaviour report)

Date: 2026-12-15. Measured in headless Edge at 1440×900 with a real mouse driven over the DevTools protocol. Touch was tested at 390×844. Evidence: `docs/screens/phase-2.3/` (screenshots and `mouse-report.json`). Re-run with `node docs/screens/phase-2.3/mouse-test.mjs <outDir>` while the dev server is on :3000.

## What happens

| You do | The hero does |
|---|---|
| Move the mouse | The scene turns gently toward it: each tile shifts against the pointer by its depth. The scene follows a smoothed copy of the pointer (time constant 0.45s), never the raw mouse. |
| Hover an artwork | The frame lifts by 4% in place (1.5% for the dominant). A hairline dusty-pink rim and a low pink glow appear, and the art brightens a touch. A soft pink light inside the frame follows the mouse. |
| (while hovering) | A two-line label trails the mouse: **title**, then *artist* and a verb (▶ Play on the dominant, View on the others). It's text only, with no box or card, and it flips to stay on screen. |
| Click the dominant | Play/Pause. While "playing", the light pulses slowly, the label shows equaliser bars and "Pause", and the same bars appear before the title in the bottom bar. |
| Click another artwork | It is brought to the front, as before. Anything playing stops. |
| Leave an artwork | The lift, rim, light and label fade out (0.2–0.6s). The light keeps its layer until its fade ends. |
| Mouse leaves the window | The scene drifts back to centre. |

There is no audio yet. Play is the visual state a later player will connect to.

## Measurements

| Requirement | Result |
|---|---|
| Different depths move differently | Parallax amplitude follows depth with a rank correlation of **0.997**. Back tiles move 0.8–1.5px and front tiles 5.2–5.7px. The dominant moves 2.5px, enough to belong to the scene while staying readable. |
| Smooth interpolation, no sudden movement | A jump of the mouse from the centre to a corner moves tiles at most **1.3px per frame**. The front tile reaches 90% of its travel in about 0.53s. When the mouse leaves the window, tiles move at most 0.3px per frame. |
| Hover prominence | Scale settles at **1.040** (dominant 1.015), changing ≤0.0015 per frame. The tile grows about its own centre: measured drift **0px**. Without the compensation it would have slid 18.3px. |
| Title and artist | "Night Bus Hymns · AQSH · View" and "Afterhours, Bombay · AQSH · Play". The label stays fully inside the viewport at the right edge. |
| Minimal play | Play → hero, tile, caption and bottom bar marked. Pause clears them. A new selection stops play. |
| Dusty-pink lighting | Rim `rgba(217,169,189,.3)`, a glow, and a mouse-following `screen` light (opacity 1 on hover; pulses 0.35–0.85 while playing). |
| Restores smoothly | Scale is back to 1.0001 after 1.3s, ≤0.0013 per frame. The label fades out, and the light layer is released after the fade. |
| No unnecessary React renders | **0 React commits** during 3s of mouse movement over tiles, and 0 for play plus pause. Only a selection change renders. |
| Transform-based | Motion uses CSS `translate` / `scale` on each tile's own layer, and the light moves by `transform`. Nothing changes layout. |

## Other environments

- **Reduced motion:** the label, rim, glow and light still work. The lift and parallax are off (0 tiles carry translate or scale). The equaliser bars and the playing pulse are static.
- **Touch (390×844):** no hover, no label (`display: none`), no parallax. Tapping the dominant plays it, and the bottom-bar bars show it.

## How it's built

- `useArtworkHover` handles pointer events, hit-testing, the label, the light position and the play state, all through refs and DOM attributes. Hit-testing uses `elementFromPoint` on mouse move (one per frame) and every 250ms, because tiles float and travel under a resting mouse.
- `useFloatingArtwork` holds the single per-frame writer. It adds parallax and lift to the float, and reads every tile's transform before writing any styles, so there's no forced style flush in the loop.
- `pointer.ts` holds the shared mutable pointer state.

## Known limits

- Play is mouse or touch only. The collage tiles are hidden from assistive technology, and keyboard users browse with Prev / Next. A keyboard play control should come with the real player.
- The production build could not be re-run: a Windows file lock on `.next/server/app/favicon.ico` (OneDrive or the running dev server) blocks the build's clean-up step. Type-check and lint pass, and all behaviour was tested on the dev server.
