# Phase 4.3: External music search (Spotify, YouTube)

**Status:** built and tested with stand-in Spotify and YouTube servers. **Not yet tested against the real Spotify and YouTube APIs:** `.env.local` has no Spotify or YouTube credentials yet (see "To finish").

| Check | Result |
|---|---|
| Discover test (`docs/screens/phase-4.3/discover-test.mjs`), part A (stand-in sources) | **59/59** |
| Part B (real APIs) | **skipped: no keys.** It confirmed that, without keys, the page says "isn't set up on this site yet" and nothing breaks. |
| Phase 4.2 profile test, re-run | 97/97 (updated: the account navigation has a fifth link; one wait made sturdier) |
| Phase 4.1 accounts / 3.4 player / 3.5 playback, re-run | 85/85 · 71/71 · 58/58 |
| Landing page vs. the screenshots from before Phase 4.1 | **pixel-identical** at 1440×900 and 390×844; same structure; no cookies |
| `tsc`, `eslint`, `next build` | clean |
| Leftover test users, songs or files | none |

## What was built

**Discover** (`/account/discover`) is reached from the profile icon, then the account navigation (Profile · Preferences · Library · **Discover** · Settings).

It searches by song or artist, in one of four places: **Everywhere**, **AQSH uploads**, **Spotify** or **YouTube**. The search is kept in the URL, so results can be reloaded or shared. Results appear in three separate, labelled sections, and each one appears as soon as its source answers.

The page is for signed-in listeners only. Every search spends Spotify and YouTube allowances that this site holds (YouTube's is only 100 searches a day), so I kept it out of the public header. That also leaves the landing page exactly as it was. To make it public later, add it to `site.nav` and to the page's sign-in check.

| Section | Shows | Plays |
|---|---|---|
| **On AQSH**: songs uploaded here, tagged "AQSH upload" (pink outline) | title, artist, artwork, duration, explicit mark | **Play**: the full song in the site's own player, as before |
| **Spotify**, tagged "Spotify · external" | title, artists (each a link to Spotify), album · year, album artwork, duration, explicit mark; "Not available here" when Spotify says the track can't be played in the configured country | **Play** opens **Spotify's official Embed player** for that track. **Open in Spotify** opens it in Spotify. |
| **YouTube**, tagged "YouTube · external" | video title, channel (linked), year published, thumbnail | **Watch** opens **YouTube's official embedded player**, visible on the page. **Open on YouTube** opens it there. |

## Playback: what each source actually allows

- **AQSH uploads:** full songs in the site's player. These are the site's own files.
- **Spotify:** the site doesn't play Spotify audio itself. It shows Spotify's Embed, unmodified. Spotify decides what plays: **the full song if the visitor is signed in to Spotify in that browser, otherwise a preview of up to 30 seconds**, and the page says so. Full playback inside a custom player would need Spotify's Web Playback SDK, a Premium listener and a Spotify sign-in, so it isn't offered.
- **YouTube:** the video plays in YouTube's own player. The player is visible, at least 200×200 px and 16:9, and starts only when the listener presses YouTube's play button. YouTube's policies forbid playing audio without the video or in the background, so the site does neither. Some videos can only be watched on YouTube, which the player itself explains.
- **Nothing is downloaded, re-streamed or extracted.** No DRM is touched. The embeds load only when the listener asks, so a results page sends nothing to Spotify or YouTube beyond loading artwork.
- **One thing plays at a time:** opening an embed pauses the site player, and pressing play in the site player closes the open embeds.

## Keeping credentials secure

- Searches run **on the server only**: `src/server/external/spotify.ts` and `youtube.ts`, both `server-only`. The keys are plain server variables, never `NEXT_PUBLIC_`.
- Spotify uses the Client Credentials flow: the server exchanges the client secret for an app token and keeps the token in memory.
- The browser gets only titles, names, artwork URLs and official links.
- **Checked by the test:**
  - no key, secret or token appears in the page or any script it loads;
  - no credential names appear in the built browser bundles;
  - the browser never contacts Spotify's or Google's APIs;
  - the server log contains neither key (the YouTube key is part of its request URL, so URLs are never logged).

## Errors and rate limits

| Situation | What the listener sees | Behind the scenes |
|---|---|---|
| Spotify 429 | "Spotify is busy. Try again in N seconds." | Honours `Retry-After`; Spotify isn't asked again until then |
| Spotify `QUOTA_EXCEEDED` / YouTube `quotaExceeded` | "…reached its limit for now" / "…daily limit. It resets in about N hours." | Stops asking until the reset: midnight Pacific Time for YouTube |
| YouTube `rateLimitExceeded` | "YouTube is busy. Try again in N seconds." | Same cool-down |
| Expired Spotify token (401) | nothing: the search works | A new token is fetched once and the search retried |
| Bad credentials, Spotify 403 (for example, the app owner's Premium lapsed), YouTube `keyInvalid` | "…isn't set up correctly" / "Spotify refused the search…" | Logged on the server (without the key) |
| 5xx, network failure, over 8 s | "…isn't available right now" / "Couldn't reach…" | Never cached. The other sections still show. |
| Keys not set | "Spotify/YouTube search isn't set up on this site yet." | — |
| One listener searching a lot | "You've searched a lot just now. Try again in N minutes." | 20 new searches per source per listener per 10 minutes. Cached searches don't count. |

**Caching:** the same search, ignoring letter case and spacing, is answered from memory: Spotify for 1 hour, YouTube for 6 hours (within YouTube's 30-day limit for stored data). Identical searches made at the same moment share one request. The cache lives in the server's memory, so it resets on deploy and isn't shared between servers.

## How it was tested

Real rate limits and quota errors can't be triggered on demand. So the test runs its own stand-in Spotify and YouTube servers and a second copy of the site pointed at them through `SPOTIFY_ACCOUNTS_URL`, `SPOTIFY_API_URL` and `YOUTUBE_API_URL`. Those variables are server-only and default to the real addresses.

Headless Edge then searched as a signed-in listener and checked:
- each section's content and labels;
- the exact requests sent to Spotify (10 tracks, the configured market) and YouTube (embeddable music videos);
- the embed URLs, sizes and that they don't autoplay;
- that the site player pauses and the embeds close;
- every row of the error table;
- the caching and the per-listener limit;
- the credential checks;
- the mobile layout (44 px controls; the YouTube player stays at least 200×200 on a phone).

The test also searched the site's own songs. That found and fixed a bug: a multi-word search such as "harbour lumen" only matched exact phrases. Now every word must appear somewhere in the title or the artist name.

Part B is written and waiting for the keys. It runs a real search on both services, checks the real titles, artists and artwork, then opens each official player and presses its own play button. Inside the player it checks that the audio or video is actually playing, and it logs the Spotify duration, where about 30 s means a preview.

## To finish: add the keys, then run part B

1. **Spotify:**
   - create an app at <https://developer.spotify.com/dashboard> (Web API);
   - since February 2026, a Development Mode app works only while its **owner has Spotify Premium**;
   - copy the Client ID and Client Secret.
2. **YouTube:**
   - in Google Cloud, create a project and enable **YouTube Data API v3**;
   - create an API key and restrict it to that API;
   - a new project gets **100 searches a day**.
3. Add them to `.env.local` (never `NEXT_PUBLIC_`; see `.env.example`):
   ```
   SPOTIFY_CLIENT_ID=…
   SPOTIFY_CLIENT_SECRET=…
   YOUTUBE_API_KEY=…
   # optional: SPOTIFY_MARKET=IN   YOUTUBE_REGION=IN
   ```
4. Restart the server (`npx next start -p 3123`), then run `node docs/screens/phase-4.3/discover-test.mjs`. It uses about 2 YouTube searches.

## Files

- **Server**
  - `src/server/external/types.ts`
  - `src/server/external/guard.ts`: cache, cool-downs, per-listener limit
  - `src/server/external/spotify.ts`
  - `src/server/external/youtube.ts`
  - `src/server/music/catalogue.ts`: `searchPublishedSongs`
- **Page:** `src/app/(site)/account/discover/page.tsx`
- **Components**
  - `src/components/discover/DiscoverForm.tsx`
  - `src/components/discover/DiscoverResults.tsx`
  - `src/components/discover/discover.css`
- **Account navigation:** `src/components/account/AccountNavList.tsx`, `AccountNav.tsx` (Discover link)
- **`.env.example`:** the new variables, documented
- **Tests:** `docs/screens/phase-4.3/discover-test.mjs`; screenshots `01-results`, `02-errors`, `03-mobile`

## Not in this phase

- Saving Spotify or YouTube songs to the library or to playlists (those hold AQSH songs only).
- Full Spotify playback in the site's own player, which needs the Web Playback SDK, Spotify sign-in and Premium listeners.
- Spotify's logo in the results. The source is named in text; Spotify's design guidelines prefer their logo next to their content, which can be added with their official asset.
- A shared cache or limiter across several servers (for example, Redis). The current one lives in each server's memory.
