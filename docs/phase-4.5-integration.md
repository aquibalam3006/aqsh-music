# Phase 4.5 — Profile, Search & Playlist Integration

Status: **done. Phase 4 is complete.**

## Results

| Check | Result |
|---|---|
| Full user workflow (`docs/screens/phase-4.5/integration-test.mjs`) | **46/46** |
| 4.4 playlists | 81/81 (run before the last small `LibraryProvider` change; the re-run was stopped partway, and the 4.5 workflow covers the same playlist paths on the final build) |
| 4.3 discover | 59/59 (2 skipped: they need the real Spotify/YouTube keys) |
| 4.2 profile & preferences | 97/97 |
| 4.1 accounts | 85/85 |
| 3.5 playback | 58/58 |
| 3.4 player | 71/71 |
| Landing page vs. the screenshots from before Phase 4.1 | **pixel-identical** at 1440×900 and 390×844; same structure; no cookies (`landing-after45`) |
| TypeScript / ESLint (src) | clean |
| Test records left in the database | 0 |

## Requirements

| # | Requirement | How |
|---|---|---|
| 1 | Profile links to the right account | The header icon opens the signed-in listener's own profile. Switching accounts in the same browser shows the new account, with no data from the previous one. |
| 2 | Search results can be saved to playlists | Every Discover result (AQSH, Spotify, YouTube) has "Add to playlist", including a **New playlist…** choice that creates the playlist and adds the song in one step. If adding the song fails, the new playlist is removed. |
| 3 | Uploads play in the custom player | Uploads play in the site's own audio player, from the AQSH stream. |
| 4 | External songs use their official players | Spotify songs play in Spotify's Embed and YouTube songs in YouTube's IFrame player, one embed at a time across the whole page. Starting one pauses the site player. |
| 5 | Playlist changes update the database | Add, remove, reorder (Save order) and rename were each checked in the database. |
| 6 | Preferences remain saved | Preferences survive reloads and signing out and back in. If the first library request is slow or fails, it now retries once, so the player doesn't fall back to the defaults (explicit on, autoplay on). |
| 7 | Player state across navigation | An upload keeps playing through the account pages, Discover, the landing page and a 404 page. After a reload the same song is back, paused, and Play resumes from the same position. |
| 8 | Authentication errors | If the session ends (for example, signed out everywhere from another device), actions such as Save order and Remove show "Your session has ended" with **Sign in again**, and nothing changes. Sign in again returns to the same page, and the failed change can then be saved. Visitors without a session are sent to sign in and then back. |
| 9 | Loading and empty states | The tests cover empty playlists, a library with nothing saved, searches with no results and slow searches (which show a loading state). |
| 10 | Complete workflow tested | All of the above runs end to end against the real Supabase project in `integration-test.mjs`. |

## Changes in this phase

- **Sessions that ended:** `src/proxy.ts` no longer redirects Server Action requests to sign-in. `getAccount` checks whether the session is still active *before* `getUser()`. Together these stop Next.js from reloading the page into `/login` in the middle of an action, so the action can return a "signed-out" message instead.
- **Sign in again:** a `SignInAgain` link on form messages, playlist row notes and the order bar. It goes to `/login?next=<this page>`.
- **New playlist from search:** a new `addToNewPlaylist` action, plus a "New playlist…" option in `AddToPlaylist`.
- **One embed at a time on Discover:** a page-wide `aqsh:embed-opened` event. The 4.3 test now expects this behaviour.
- **Library first load:** retries once after a timeout or error (`LibraryProvider.tsx`).
- No database migrations, no new packages, and no changes to the landing page.

## Still pending (not part of Phase 4)

- Spotify and YouTube API keys in `.env.local`, for the real-API part of the 4.3 test.
- SMTP, the redirect allow-list and `SITE_URL`, before going live.
