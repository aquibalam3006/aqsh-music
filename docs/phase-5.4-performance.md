# Phase 5.4: Responsive design and performance

The design is unchanged. The landing page is still pixel-identical to the Phase 4.1 captures: 0 differing bytes on desktop and mobile (capture label `after54`).

Audit script: `docs/screens/phase-5.4/audit.mjs <label> [pages|special|all]`. It drives headless Edge over CDP on port 3126.
Raw results: `audit-before.json`, `audit-after.json`, `audit-after-special.json`.

## Viewports tested

| Name | Size | Input |
|---|---|---|
| Desktop | 1920×1080 | mouse |
| Laptop | 1366×768 | mouse |
| Tablet, landscape | 1024×768 | touch |
| Tablet, portrait | 768×1024 | touch |
| Mobile | 390×844 | touch |
| Small mobile | 320×640 | touch |

Pages checked:
- **Guest:** `/`, `/login`, `/signup`, `/work`.
- **Signed-in listener:** `/` plus 7 account pages (profile, preferences, library, playlists, discover, settings, playlist detail).

## Results

| Measure | Before | After |
|---|---|---|
| Horizontal overflow | 0 (all pages and viewports) | 0 |
| CLS, worst page | 0.027 (edge fade moved when the player arrived) | 0.001 |
| Image bytes, worst page | 684 KB (listener `/`); player thumbnail was a 389 KB, 2000 px cover | 9 KB; most pages ~1 KB |
| Worst image oversize ratio | 66.7× | 1.6× (4.7× on the personal hero) |
| Desktop listener `/` LCP | 5560 ms | 3736 ms (tablet and mobile ~350–400 ms) |
| `/api/me/library` median | 1331 ms | ~620 ms |
| `/api/me/hero` median | 1661 ms | ~810–1030 ms |
| Audio start, direct click (`canplay`) | 4728 ms | 2087 ms |
| Audio start, hover then click | – | `canplay` 2363 ms |
| Frame rate (idle / during Next) | ~143 / ~137 fps | ~144 / ~142 fps |
| Frames over 50 ms | 0 | 0 |
| Long tasks / page errors | none | none |

**Note on audio timings:** headless Edge spends about 2.7 s starting its muted audio device. Real browsers start sooner.

## Changes

1. **Images**
   - New `Thumb` component.
   - Supabase Storage images now go through next/image at their real display size; `remotePatterns` covers the storage host.
   - `ArtworkImage` is no longer `unoptimized`.
   - External art (Spotify and YouTube) stays a plain `<img>` with `referrerPolicy`.
2. **Layout shift**
   - The bottom edge fade and the hero bar are now lifted with `transform` instead of `bottom`, so the player's arrival no longer causes a layout shift.
3. **Audio**
   - The page connects to the storage origin early, using `preconnect`.
   - The Play button prepares the current track on hover, focus or touch (`prime()`), without playing it.
   - The server reuses signed playback URLs for 10 minutes.
4. **Fewer database requests**
   - The proxy checks the session and the signed-in user at the same time, and skips the session check for visitors without an auth cookie.
   - The library and hero APIs share one cached listener lookup and run their queries in parallel.
   - The hero no longer reads preferences twice.
5. **Accessibility of controls**
   - The player sliders now have a 24 px hit area without changing how they look.
   - The mobile queue panel's Close button now has a 24 px hit area.
6. **Errors**
   - New `(site)/error.tsx` boundary: "Something went wrong", with Try again and Back to home buttons, styled like the 404 page. The player stays mounted.
7. **Touch**
   - Tapping a tile selects it.
   - There is no sticky hover state.
   - The cursor caption is hidden on touch devices.
8. **Reduced motion**
   - The intro is skipped.
   - Tiles stay still and no animations run.

## Known limitation

The header links (Home, Work, About) are 20–23 px tall on desktop and laptop. They sit in a stacked list with a 16 px line rhythm, and making them 24 px would change the design. They meet the size target on touch viewports.

## Regressions

- Phase 5.3 transition test: 45/45.
- Landing page: pixel-identical.
- tsc and eslint: clean.
- `next build`: OK.
- Records left over in the database: 0.
