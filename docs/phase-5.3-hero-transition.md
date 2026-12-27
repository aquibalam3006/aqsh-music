# Phase 5.3 — Personalized Hero Visual Transition

Status: **done**. Test `docs/screens/phase-5.3/transition-test.mjs`: **45/45** against the real Supabase project; it starts its own server on :3125 and deletes everything it creates.
- Guest landing page: still **pixel-identical** to the screenshots from before Phase 4.1 (`landing-after53`).
- 3.4 player suite: 71/71.

## What happens when the hero becomes personal

The default and personal heroes use the **same** component, collage, sphere, navigation and intro; there is no new template. Only the content and colours change, gradually:

| Part | Transition |
|---|---|
| Tile artwork | The new artwork is laid over the old one and fades in (0.9 s) **only once it has loaded**, so a tile never flashes empty. Tiles start up to 0.55 s apart, like the entrance stagger. Then the old layer is removed. (`TileArt.tsx`) |
| Fog | The mood's fog (same shape as the default) fades in over 1.4 s while the default fog fades out. |
| Colours | Fog colours and the accent are registered CSS properties (`@property`), so they glide from the default values to the mood's over 1.6 s. |
| Accent | A subtle colour per mood replaces the dusty pink for the hover light, tile rim, play marks and cursor caption. The site header and the player keep the site's own colours. |
| Song visuals | The bar shows "title · artist · kind · year" for a listener's song; the default artwork stays "title · kind · year". |
| Bring-forward | The top song comes forward 1.1 s after the entrance (after the crossfade), with the normal sphere motion, unless the visitor is already browsing. |
| Play | Clicking the song in front **plays the real song in the site player**, with the hero's songs as the queue. Clicking again pauses it. The hero's play visuals follow the player. The default artwork keeps its visual-only play state. |
| Layout | Tile sizes, ratios, order, ids and positions don't change; the change is only in content and colour. |
| Player | The transition never touches the player: a song that is already playing keeps playing. |
| Reduced motion | No fades; the change is immediate. |

The default hero's CSS rules are untouched. Every personal style sits in its own rule that applies only with `[data-atmosphere]`, which is why the guest page is byte-for-byte the same.

## Tested: both states and the transition

| Default (guest) | Result |
|---|---|
| No personal layer, no song tiles, dusty-pink accent, 28 tiles | ✓ |
| Next and the arrow keys | ✓ |

**Transition** (a listener starts a song, then returns home; every frame sampled for 14 s):

| Check | Result |
|---|---|
| Tiles part-way faded | seen in 60 frames; the old layers removed at the end |
| Mood fog | fades in from 0 to 1; the default fog goes from 1 to 0 |
| Accent | glides from dusty pink to the dreamy colour (9 distinct colours seen) |
| Tile sizes | one layout across all frames, the same as the default hero |
| Player | kept playing the same song in every frame |

| Personal hero | Result |
|---|---|
| Header navigation and Prev/Next | same as the default |
| Content | 4 covers, dreamy mood and accent |
| Bar | top song in front; names the song and its artist |
| Clicking the front song | plays it in the player and shows the playing state; a second click pauses both |
| Prev / Next | work |
| Reload | the personal hero returns; the player restores the song, paused |

Screenshots are in `docs/screens/phase-5.3/`.

## Files

- **New:** `src/components/hero/TileArt.tsx`
- **Changed:**
  - `Hero.tsx`: real playback, synced play state, mood colours, the fog layer, bring-forward after the crossfade.
  - `FloatingCollage.tsx`: uses `TileArt`; adds `data-song`.
  - `HeroBar.tsx`: artist in the bar for songs.
  - `useArtworkHover.ts`: `setPlaying`.
  - `ArtworkImage.tsx`: `onLoad`.
  - `globals.css`: registered colours, fog layer, accent, crossfade.
  - `taste.ts`: a mood accent and the player track on song tiles.
  - `server/hero.ts`: attaches the player tracks.
- No migration and no new package.
