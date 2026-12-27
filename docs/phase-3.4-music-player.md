# Phase 3.4: Custom music player

**Status:** done on 2026-12-23. Verified with real audio uploaded to the Supabase project.

| Check | Result |
|---|---|
| Player test (`docs/screens/phase-3.4/player-test.mjs`) | 71/71 |
| `tsc`, `eslint`, `next build` | clean (`/` is still partially prerendered) |
| Server log during the run | empty |
| Page errors / console errors | none |

## What it looks like

The player is one slim line on the bottom edge. It sits on the same 8-column edge grid as the header and the hero bar. It is not a large player: there is no full-screen view or big artwork.

```
desktop  [art · title / artist ][ 0:42 ───●──── 3:15 ][ vol ──● ][ ◂ ▶ ▸ ][ ⤨ ⟲ ≡ ]
          cols 1–3                cols 4–5              col 6      col 7     col 8
mobile   [art · title / artist ][ ◂ ▶ ▸ ]   + a hairline of progress along the top edge
```

- **Colours.** A charcoal ground (94%, blurred) with a hairline top border. Text is soft white at the site's one size and weight, and the artist is muted. Dusty pink marks state only: progress, the volume level, shuffle and repeat when on (with a small dot, like the active nav item), and the equaliser mark while playing.
- **Alignment.** The transport glyphs start exactly at the text edge of "Prev" and the nav column (1093 px at 1440 wide, checked to the pixel). The mode glyphs line up with "Next".
- **Queue.** The queue is a small panel above the bar at the right edge. Open it with the queue icon or by clicking the song. On mobile the panel spans the full width and also holds the controls the bar has no room for: seek with times, volume and mute, shuffle and repeat.
- **Hero.** The hero bar and the bottom fade now sit above the player (`--player-h`), so nothing overlaps.

Screenshots: `docs/screens/phase-3.4/01…06-*.png` (desktop paused and playing, queue, 1024 laptop, mobile bar, mobile panel).

## Requirements

| # | Requirement | How |
|---|---|---|
| 1 | Play / pause | Toggles the one `<audio>` element. Nothing is fetched until the first play (`preload="none"`). |
| 2 | Previous / next | Previous restarts the song if it has played for more than 3 s, otherwise goes back one. Next is disabled on the last song unless repeat is set to all. |
| 3 | Title and artist | Shown in the bar. Featured artists are credited as "Artist feat. X". |
| 4 | Album artwork | The song's own cover, else its album's. Songs with neither get a quiet generated placeholder. |
| 5 | Playback progress | A seek bar: click or drag (seeks on release), arrows ±5 s, Home/End. Mobile also shows a hairline along the bar's top edge. |
| 6 | Time and duration | Elapsed / total. The total comes from the database before the audio loads, then from the file. |
| 7 | Volume | A slider (step 5%). It is remembered across visits (`localStorage`). On iOS, where pages can't set volume, only mute is shown. |
| 8 | Mute / unmute | Unmuting restores the previous volume. Dragging the slider also unmutes. |
| 9 | Repeat | Off → all → one. "One" uses the element's own loop, so the song restarts without a gap. When the queue ends with repeat off, the player returns to the first song, paused. |
| 10 | Shuffle | The playing song stays where it is and the rest of the queue is reshuffled. Turning shuffle off restores the original order. With repeat all, each new round gets a fresh shuffle that never starts with the song that just ended. |
| 11 | Queue | Starts with every published song that has audio, newest first. Click a song to play it, or remove any song except the one playing. |
| 12 | Responsive | Desktop and laptop use the full line. At ≤768 px only prev/play/next stay in the bar, with 44 px touch targets, and the rest moves into the panel. Escape or a press outside closes the panel. |

Also included:

- **System media controls.** The Media Session API supplies the title, artist and artwork, and handles play, pause, previous, next and seek from the keyboard media keys, the lock screen and headphones.
- **Errors.** If a signed URL expires (they last 1 h), the player fetches a fresh one once and resumes at the same position. A song that is no longer playable (for example, unpublished while queued) shows "This song can't be played right now." instead of failing silently.

## How it is built

- `src/components/player/queue.ts`: queue state and a pure reducer (shuffle uses a seeded random function, so the reducer stays pure).
- `src/components/player/PlayerProvider.tsx`: the single `<audio>` element, `usePlayer()`, volume persistence, retry, and the Media Session.
- `src/components/player/MusicPlayer.tsx` and `player.css`, `icons.tsx`: the UI. The playhead is painted straight to the DOM each frame, so React doesn't re-render 60 times a second.
- `src/components/player/SitePlayer.tsx`: a server component that loads the published songs. It runs per request inside `<Suspense>`, and if the catalogue fails it renders nothing, so the site never breaks because of it.
- Changed:
  - `src/app/(site)/layout.tsx`: the provider and player live here, so playback continues across pages.
  - `HeroBar.tsx` and `globals.css`: one value each, to sit above the player.

Audio comes from `GET /api/songs/<id>/playback?redirect` (Phase 3.3), which redirects to a short-lived signed URL. Range requests, and therefore seeking, work.

Other components can drive the player, for example a future song page:

```tsx
const { playQueue, enqueue } = usePlayer();
playQueue(tracks, index);  // replace the queue and play
enqueue(track);            // add to the end
```

## The test

The test creates a temporary artist and three songs in the real project, all with real audio files:

- 9 s, 7 s and 11 s MP3s made with ffmpeg, uploaded to the private `audio` bucket.
- One song also has a 800×800 JPEG cover in `artwork`.
- All three are published with the database's own clock.

It then uses the public site in headless Edge with real mouse, touch and keyboard input, at 1440×900, 1024×768 and 390×844 (touch).

What it verifies:

- The streamed audio plays, pauses and resumes.
- The request goes through the playback route to a signed Storage URL.
- The time text and progress follow the audio.
- Every control works, including the repeat-one loop, automatic advance, the end of the queue, and queue jump and remove.
- Volume is restored on reload.
- The layout holds on desktop, laptop and mobile.
- The unplayable-song message appears.

Afterwards the songs, their files and the artist are deleted. The final check confirms 0 rows and 0 files, and `npm run storage:sweep` reports no orphaned media.

Run it again with:

```
npx next build && npx next start -p 3123
node docs/screens/phase-3.4/player-test.mjs
```

## Not in this phase

- **The hero collage still uses placeholder artworks.** Clicking its dominant artwork still toggles the visual-only "playing" state from Phase 2.3, which is separate from the real player. Linking the collage to real songs belongs with replacing the placeholders.
- **The library is empty**, so the player doesn't appear on the live site until a song with audio is published. With no playable songs it renders nothing, by design.
- **Scrolling pages.** Future pages that scroll will need `padding-bottom: var(--player-h)` so their last line isn't hidden under the bar. The home page doesn't scroll.
