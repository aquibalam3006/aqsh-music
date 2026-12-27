# Phase 5.2 — Music Taste-Based Hero Personalization

Status: **done**. Real-database test `docs/screens/phase-5.2/hero-test.mjs`: **35/35**. It starts its own server on :3125, creates real artists, songs (audio plus cover art, tagged with the real genres and moods) and listeners, and deletes all of them afterwards. The guest landing page is still **pixel-identical** to the screenshots from before Phase 4.1 (`landing-after52`).

## How the hero is personalized

The listener must be eligible first (Phase 5.1: 20 or more playlist songs). The rules live in [src/lib/taste.ts](../src/lib/taste.ts); they are pure and deterministic.

1. **Primary preferences.** Artists, genres and moods are scored from the listener's own data:

   | Signal | Artist | Each genre / mood |
   |---|---|---|
   | Favourite (Preferences page) | 5 | 5 |
   | Saved song | 3 | 2 |
   | Playlist upload | 2 | 1 |
   | Spotify/YouTube playlist song whose artist is also in the catalogue | 1 | – |

   The top 3 of each are kept. Ties go by name, so the order never changes between visits.
2. **Featured songs.** Published catalogue songs with audio are scored against the whole taste (artist + genres + moods); the top 12 are kept. A song that matches nothing is never picked. Explicit songs are left out when the listener has turned them off.
3. **Artwork.** The featured songs' real cover art goes into the collage's **square** slots, in order, because covers are square. The collage keeps its composition: the same 28 tiles, ratios and order, and each tile keeps its id. After the entrance, the best-matching song comes forward, the same way pressing Next would. It doesn't if the visitor has already started browsing.
4. **Atmosphere.** The strongest mood sets the hero fog's colours and the palettes of the generated tiles that remain. There is one muted preset for each of the 10 moods. A listener with genres but no moods gets a mood that suits their top genre (for example jazz → nocturnal).
5. **Explainable.** Every featured song has a reason, for example "Ambient (a favourite, 1 saved song, 1 playlist song)". There is also a one-line summary, which screen readers announce.
6. **Fallbacks.**

   | Visitor | Hero |
   |---|---|
   | Guest, under the threshold, forged cookie, or any error | Default |
   | Eligible, but nothing in their taste is in the catalogue | Default |
   | Taste known, but no matching songs with artwork | Default artworks in their mood atmosphere |
   | Taste and matching songs | Personal hero |

## How it reaches the page

- The landing page stays static and the same for everyone. Once the library says the listener is eligible, `Hero` asks `GET /api/me/hero` (never cached) and swaps the tile content and atmosphere in place. Guests never send this request.
- New files: `src/lib/taste.ts`, `src/server/hero.ts`, `src/app/api/me/hero/route.ts` and `src/components/hero/usePersonalHero.ts`.
- Changed files:
  - `Hero.tsx`: the swap and the bring-forward.
  - `globals.css`: an extra fog rule that applies only with `[data-atmosphere]`; the default rule is untouched.
  - `ArtworkImage.tsx`: catalogue artwork is served `unoptimized`, with no config change.
- No migration and no new package.

## Verified with real data

The listener "faye" has 20 playlist songs, a favourite genre (ambient), a favourite mood (dreamy), 2 saved songs, 2 Spotify songs by a catalogue artist, and 16 Spotify songs by unknown artists.

| What | Result |
|---|---|
| Moods | dreamy 8 > nocturnal 3 > calm 2 |
| Genres | ambient 8 > electronic 3 |
| Artists | Mirelle 7 > Halden 5 |
| Featured songs | a1 23, a2 21, b2 18, n1 15, b1 13 |
| Never picked | the unrelated song and the draft |
| Covers | in slots 1, 2, 4 and 6; the song without artwork gets no tile |
| Atmosphere | dreamy |
| Asked twice | an identical answer |
| Explicit songs turned off | the explicit song leaves the hero |
| Favourite mood changed to nocturnal | nocturnal atmosphere; the nocturnal song moves to first place |
| 19 songs | default hero |
| Eligible, no known taste | default hero |
| Favourite mood with no matches | hopeful atmosphere, default artworks |

In the browser, the guest gets the default hero and never asks for the hero. Faye gets her covers, the dreamy fog and 28 tiles, and her top song comes forward. Screenshots: `docs/screens/phase-5.2/`.

## Not in this phase

- Clicking a hero tile is still the visual-only play state from Phase 2.3. Playing the featured songs from the hero is a later step.
- The catalogue is empty today (0 published songs). Until songs with cover art are uploaded, eligible listeners see the default artworks in their mood atmosphere, or the default hero if nothing in their taste is in the catalogue.
