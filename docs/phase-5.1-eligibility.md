# Phase 5.1 — Playlist Threshold & Personalization Eligibility

Status: **done**. Real-database test `docs/screens/phase-5.1/eligibility-test.mjs`: **25/25** (needs `next start -p 3123`; creates and deletes its own listeners, songs and playlists).

## The rule

A listener gets the personalized hero once their playlists hold **20 or more songs**. Everyone else gets the default hero: guests, new listeners, listeners with fewer than 20 songs, and any request where the check fails.

Songs counted:
- distinct songs across **all** of the listener's playlists. A playlist can't hold the same song twice (the Phase 4.4 rule), and the same song in two playlists counts once;
- uploads count only while published (a song the admin withdraws stops counting);
- Spotify and YouTube songs count unless the service reported them unavailable.

## How it's enforced

- **Derived, never stored.** The server counts the rows in `playlist_songs` on every request, as the listener, so Row Level Security limits it to their own playlists. No migration, no stored flag, and nothing the browser can set. Adding or removing a song changes the answer on the next request.
- `src/lib/personalization.ts`: the threshold and the counting rules (pure code).
- `src/server/library.ts` → `getPersonalization(db, userId)`: the database query.
- `src/server/personalization.ts` → `getHeroPersonalization()`: for the hero in a later phase. It falls back to the default hero on any failure.
- `GET /api/me/library` now also returns `personalization: { songs, threshold, eligible }`, never cached. The player's `LibraryProvider` exposes it, and it asks again after every navigation.
- The hero design and the landing page are unchanged.

## Verified with real data

| Step | Songs | Hero |
|---|---|---|
| Guest; forged session cookie | – | default |
| New listener | 0 | default |
| 17 Spotify + 2 uploads | **19** | default |
| Same 2 songs added to a second playlist | 19 | default |
| + 1 upload | **20** | personalized |
| + 1 YouTube | **21** | personalized |
| Remove YouTube, then the upload | 20 → 19 | personalized → default |
| + Spotify, + Spotify | 20 → 21 | personalized |
| Admin withdraws an upload; a Spotify song becomes unavailable | 20 → 19 | default |
| Upload published again; second playlist deleted | 20 → 19 | default |
| Another listener at the same time | 0 | default |

Each count was checked twice: in the site's answer, and in an independent count from the tables. The test also checks that a listener can't read or add to someone else's playlist, and that the answer is not cached.
