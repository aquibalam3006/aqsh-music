# Phase 3.5: Playback integration and testing report

**Status:** done on 2026-12-23. All tests ran against the real Supabase project with real uploaded audio, on the production build (`next build` + `next start`).

| Suite | Result |
|---|---|
| Phase 3.5 playback test (`docs/screens/phase-3.5/playback-test.mjs`) | **58/58** |
| Phase 3.4 player test, re-run (`docs/screens/phase-3.4/player-test.mjs`): every control at 1440, 1024 and 390 px | **71/71** |
| `tsc`, `eslint`, `next build` | clean |
| Page errors, unexpected console errors, server log | none |
| Leftover test records / orphaned files (`npm run storage:sweep`) | none |

## Test setup

The test builds a small real library, plays it through the public site, then deletes it:

| Song | Audio (real MP3, ffmpeg) | Artwork | Purpose |
|---|---|---|---|
| D | 14 s | own cover | newest, first in the queue |
| C | 10 s | none | placeholder art; deleted mid-test |
| B | 8 s | own cover | featured artist credit |
| A | 12 s | album cover only | artwork fallback; unpublished mid-test |
| E | 6 s | none | **draft** with audio: must never appear |

The browser is headless Edge, driven with real mouse, touch and keyboard input. It runs with `--autoplay-policy=no-user-gesture-required`, which means the browser itself would allow autoplay. So "never plays by itself" tests the player's own rule, not the browser's.

## Results by requirement

### 1. Songs load from the database ✅
- The queue matches the database exactly: published songs with audio, newest first.
- The draft song E is not listed. Its audio also can't be fetched: the playback route returns 404.
- After songs are deleted or unpublished, a reload rebuilds the queue from the database without them.

### 2. Actual uploaded audio plays ✅
- Play streams the MP3 through `/api/songs/<id>/playback?redirect`, which redirects to a signed Storage URL.
- The decoded duration matches the file (14.0 s).
- Time advances, and pause and resume hold their position.

### 3. Artwork and metadata update when songs change ✅
- **D:** its own cover, title, artist and duration (0:14).
- **C:** no artwork, so the placeholder shows.
- **B:** its own cover, and the credit reads "Artist feat. Guest".
- **A:** falls back to its album's cover.
- The system media controls (lock screen, media keys) update with every change: title, artist and artwork.

### 4. Playback state is kept ✅
- **Across navigation:** the same audio element keeps playing with no restart, no page reload and no new audio request (details under 11).
- **Paused stays paused** across navigation.
- **Across reloads and later visits:** the player restores the last song, its position and the shuffle/repeat modes, **paused**. In the test the song was left at 4.48 s; after the reload the bar showed B at 0:04, and Play resumed at 4.50 s. Nothing was fetched before Play.
- Volume and mute are remembered too (Phase 3.4).

### 5. Previous and next ✅
- Next went D → C → B → A, and Previous went A → B.
- Previous restarts the current song once it has played more than 3 s.
- Both skip songs that are no longer available (B → D going back, D → B going forward).

### 6. Queue ✅
- The queue opens and lists songs in play order.
- Clicking a song plays it.
- Any song except the one playing can be removed (3.4 suite).
- A song that is no longer available stays in place, struck through and marked "Unavailable", and can't be clicked.

### 7. Shuffle and repeat ✅
- **Shuffle:** keeps the current song and reorders the rest. Turning it off restores the original order. It also works from the mobile panel while on another page.
- **Repeat:** cycles off → all → one. "One" loops the song. "All" wraps around and skips unavailable songs (B → D with A and C missing).
- **End of the queue with repeat off:** the player returns to the first available song, paused.

### 8. Audio loading errors ✅
When audio fails, the player asks the playback route what happened and acts on the answer:

| Situation (simulated) | Result |
|---|---|
| Storage unreachable, song still published | Fetched a fresh URL once (an expired 1-hour URL heals this way), then showed "This song couldn't be loaded. Press play to try again." and paused. The song was **not** marked unavailable. Once Storage was back, Play worked. |
| Browser offline | "Couldn't reach the music server. Check your connection, then press play." Back online, Play worked. |
| Load hangs | After 20 s: "This song is taking too long to load. Press play to try again." |

### 9. Unavailable or deleted songs ✅

| Situation | Result |
|---|---|
| C deleted in the CMS while queued, then reached with Next | "This song is no longer available.", marked in the queue, and after 1.6 s the player moved on to B by itself. |
| A unpublished while queued, then reached by auto-advance at the end of B | Same message. A was the last song (repeat off), so the player returned to D, paused. |

### 10. No automatic playback without interaction ✅
- No sound on load, after a reload, or on mobile, even though the browser permitted autoplay.
- **Zero** audio requests before the first Play: no signed URLs are created for visitors who never press play.
- A paused player stays paused when navigating.
- A restored session comes back paused.
- In code, audio can only start after a control has been used (`interacted` in `PlayerProvider`). A future page calling `playQueue()` on load therefore can't start sound either.

### 11. Navigation ✅
**Fixed in this phase.** "Work" and "About" have no pages yet, so following them fell back to Next's root 404 page. That page bypasses the site layout, which unmounted the player and stopped the music. They now hit a catch-all route inside the site layout and show a small in-style "Nothing here yet" page with the header and player intact. The HTTP status is still 404.

Tested sequence:
- Home → Work → About → "Back to home" → browser back twice → Home.
- Playback continued throughout on the same `<audio>` element (marked and checked), with time increasing.
- 0 document loads and 0 extra audio requests.

### 12. Responsive controls ✅
- **Mobile (390×844, touch):** loads paused, tap to play, and keeps playing through navigation. The 404 page sits clear of the player with no sideways scroll. Shuffle works from the panel, and Next and Pause work.
- **The Phase 3.4 suite, re-run in full,** covers every control at 1440, 1024 and 390 px: layout, 44 px touch targets, the mobile panel and alignment to the grid.

## Changes in this phase

- `src/components/player/PlayerProvider.tsx`: the autoplay guard, error triage (404 → unavailable and skip; 200 → one fresh URL; otherwise a load error), the 20 s load watchdog, saving and restoring the session (`localStorage` key `aqsh-player-session`), and retry on Play after an error.
- `src/components/player/queue.ts`: next and previous skip unavailable songs, including the repeat-all wrap and the end of the queue; `load` can restore modes; `canGoPrev`.
- `src/components/player/MusicPlayer.tsx` and `player.css`: the player fills from the saved session; the progress bar shows the restored position before loading; unavailable rows in the queue.
- New `src/app/(site)/[...missing]/page.tsx` and `src/app/(site)/not-found.tsx`: the 404 inside the site layout (requirement 11).
- Tests: the new `docs/screens/phase-3.5/playback-test.mjs`. The 3.4 test was updated for the new "no longer available" wording, and both tests now use a random debugging port.

Screenshots in `docs/screens/phase-3.5/`:
- `01-loaded-paused`
- `02-playing-featured`
- `03-playing-on-404`
- `04-recovered`
- `05-deleted-song`
- `06-mobile-404-playing`

Results are in `playback-results.json`.

## Run the tests again

```
npx next build && npx next start -p 3123
node docs/screens/phase-3.5/playback-test.mjs
node docs/screens/phase-3.4/player-test.mjs
```

## Known limits (not in scope)

- **The hero collage still shows placeholder artworks.** Its visual-only "play" state (Phase 2.3) is not linked to the real player. Linking them belongs with replacing the placeholders with real releases.
- **No user playlists or personalization,** as instructed. The queue is the library, newest first.
- **Admin pages use a separate layout,** so going to /admin stops playback. That is expected.
- **The queue is loaded once per page load.** A song published while someone is browsing appears after their next reload.
