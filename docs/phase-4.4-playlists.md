# Phase 4.4: Personal playlist management

Listeners can create, rename and delete playlists, and fill them with songs uploaded to AQSH and with Spotify and YouTube songs. In a playlist they can remove and reorder songs (with the arrows or by dragging, kept once they press **Save order**), play any song, play the whole playlist in order, or shuffle it. Playlists are stored in the database, and only their owner can see or change them.

Phase 4.2 had built simple playlists of uploads only. This phase extends them.

## Results

| Check | Result |
|---|---|
| Phase 4.4 test (`docs/screens/phase-4.4/playlist-test.mjs`): create, persist, edit, play, shuffle, ownership | **81/81** |
| Earlier tests, re-run | **not finished**: stopped at your request. The Phase 4.2 test had passed 35 of its checks with no failures when it was stopped; 4.1, 4.3, 3.4 and 3.5 haven't been re-run yet |
| Landing page compared with the earlier screenshots | captured (`landing-after44`), **not compared yet** |
| `tsc`, `eslint`, `next build` | clean |
| Test data left behind | none |

## Where it is

Open the profile icon (top right), then **Playlists**. That item is new in the account menu, between Library and Discover. The profile page's playlist count also links there.

- **`/account/playlists`**: your playlists with their song counts, and a "New playlist" form.
- **`/account/playlists/<id>`**: one playlist. Play, Shuffle, the songs, and "Edit playlist" (rename, delete).
- **Adding songs:**
  - every result in **Discover** (uploads, Spotify and YouTube) has an "Add to…" menu;
  - every song in **Library → Saved songs** has the same menu.
- **Library** now holds only your saved songs, with a link to Playlists.

## Requirements

1. **Create playlist:** on the Playlists page. The name is tidied (extra spaces removed) and limited to 1–80 characters.
2. **Rename playlist:** under "Edit playlist".
3. **Delete playlist:** under "Edit playlist", with a confirm step. Its songs go with it.
4. **Add uploaded songs:** from Discover or from Saved songs. A song can be in a playlist only once ("Already in …").
5. **Add supported external music references:** Spotify tracks and YouTube videos found in Discover. What's stored is described below.
6. **Remove songs:** the Remove button on each row. It takes effect at once.
7. **Reorder songs:** ↑/↓ on each row, or drag a row by its handle with a mouse (on touch screens the arrows reorder).
8. **Save playlist:** additions, removals, renames and deletions are saved as you make them. A new order is shown straight away with "The new order isn't saved yet" and saved with **Save order** in one step, or put back with **Undo changes**. If the playlist changed somewhere else in the meantime (for example in another tab), saving is refused with a message, so nothing is lost or duplicated.
9. **Play individual songs:** press any row. The playlist then carries on from that song.
10. **Play playlist in sequence:** **Play** starts from the first song. A panel shows "Playing 3 of 5" with Previous, Next and Stop.
11. **Shuffle playlist:** **Shuffle** plays every song once in a random order. The saved order isn't changed.
12. **Access playlists from profile:** profile icon → Playlists, or the playlist count on the profile page.

## How a mixed playlist plays

Uploads and Spotify/YouTube songs can't play in the same place. Uploads play in the site's own player (the bar at the bottom), at full length. Spotify and YouTube songs play only in their official players, shown on the playlist page. The site never extracts, downloads or re-streams their audio.

The playlist walks through its songs in order:
- A run of uploads goes to the site player as one queue.
- At a Spotify or YouTube song, the site player stops and that service's own player appears in the panel above the songs.
- When the official player reports that the song has ended, the playlist moves on.
- Only one thing plays at a time: pressing play in the site player closes the external player.

### Service rules

- **YouTube**
  - The player is shown at 16:9, at least 200×200, with nothing drawn over it.
  - It starts by itself only once more than half of it is on screen (YouTube's rule for scripted playback). If needed, the page scrolls it into view first.
  - It pauses when the tab is hidden.
  - It is removed when you leave the page, even though Next keeps recently visited pages alive in the background. Coming back never starts it by itself.
- **Spotify**
  - The cover art, title and artist are shown, with "Played by Spotify" and an "Open in Spotify" link.
  - Listeners signed in to Spotify in that browser hear the full song. Everyone else hears Spotify's preview: 16.7 seconds for the test track. When the preview ends, the playlist moves on.
- **When the browser blocks the automatic start:** the panel says "Press play in the Spotify (or YouTube) player to continue". Safari does this, and the test saw it from Edge as well on some runs. The listener presses play in the embed and the playlist carries on.
- **Leaving the page:** external songs only play while the playlist page is open. Uploads keep playing anywhere on the site.

### What is stored for a Spotify or YouTube song

- The service's id for the song.
- A small snapshot to show it: title, artist (for YouTube, the channel), album, artwork, duration and explicit flag, plus when the snapshot was taken.
- Never audio or video.
- The "Open in Spotify/YouTube" link is always built from the id.
- Artwork is accepted only from the services' own image servers.

**YouTube's 30-day rule:** stored YouTube details must be refreshed or deleted within 30 days.
- When a playlist is opened, YouTube details older than 25 days are refreshed in one request (one quota unit for up to 50 videos).
- If YouTube can't be reached and the details are over 30 days old, the page shows only "YouTube video" (still playable).
- A video YouTube no longer has, or that may no longer be embedded, is marked "No longer available on YouTube", can't be played, and is skipped when the playlist plays.

## Ownership

Playlists and their songs are protected in the database itself (Row Level Security), not just by the page. Another listener's playlist reads as "doesn't exist".

The test checked as a second listener, both through the database API directly and through the site's own forms with tampered values. He couldn't:
- read, add to, edit, reorder, rename or delete someone else's playlist;
- pull someone else's songs into his own playlist with the "save order" function;
- store a malformed Spotify/YouTube id, artwork from another server, an entry that is both an upload and an external song, or a backdated snapshot time.

## Database changes (applied with your consent)

- **`20261224000300_playlist_items.sql`**
  - Playlist entries get their own id, and can be an upload or a Spotify/YouTube reference with its snapshot.
  - Uniqueness per playlist and check constraints.
  - The snapshot time is set by the server.
  - `reorder_playlist()` saves a whole new order in one statement, running as the listener.
  - Existing playlists were kept as they were.
- **`20261224000400_playlist_artwork_check.sql`**
  - A fix found by the test: the artwork rule used a repetition count above Postgres's limit, so entries with artwork failed. Same rule, rewritten.

## Files

- **New**
  - `src/components/account/PlaylistEditor.tsx`
  - `src/components/player/ExternalPlayer.tsx` (Spotify iFrame API and YouTube IFrame Player API)
  - `src/lib/external-ref.ts`
  - `src/app/(site)/account/playlists/page.tsx`
  - `docs/screens/phase-4.4/playlist-test.mjs`
  - `docs/screens/phase-4.4/cleanup.mjs`
- **Changed**
  - `library-actions.ts`: add external entries, remove by entry, save order. The old one-step move action was replaced.
  - `server/library.ts`: playlist entries, and the YouTube refresh.
  - `server/external/youtube.ts`: the `videos.list` lookup.
  - `LibraryLists.tsx`: "Add to…" works for any song.
  - Discover page and results.
  - Account menu, Library page, playlist page, `account.css`.
  - `PlayerProvider.tsx`: the queue can be given its own shuffle/repeat modes.
- **Discover fix:** an open embed is now closed when you leave the page. Before, it could keep playing out of sight.
- **Phase 4.2 test:** updated for the new Playlists page, "Play" (was "Play all") and "Save order".

## Notes

- **Test setup:** the test runs its own server on port 3124. Search is answered by stand-in servers, because the Spotify and YouTube API keys still aren't in `.env.local`. The stand-ins return real ids ("Cut To The Feeling" on Spotify, "Me at the zoo" on YouTube), so adding goes through the real Discover page, and playback uses the real official players over the internet. Two settings, `YOUTUBE_SNAPSHOT_REFRESH_SECONDS` and `YOUTUBE_SNAPSHOT_MAX_AGE_SECONDS`, exist only so the test can shorten the 25/30-day ages. Leave them unset.
- **Leftover data:** if a run is interrupted, `node docs/screens/phase-4.4/cleanup.mjs` removes what it left behind.
- **Shuffle and repeat:** while a playlist plays, its order comes from the playlist (in order or shuffled). The player bar's own shuffle and repeat are switched off for that queue.
