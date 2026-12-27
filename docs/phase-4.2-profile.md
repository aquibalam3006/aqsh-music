# Phase 4.2: User profile and music preferences

**Status:** done on 2026-12-24. Tested against the real Supabase project on the production build.

| Check | Result |
|---|---|
| Profile test (`docs/screens/phase-4.2/profile-test.mjs`) | **97/97** (run twice) |
| Phase 4.1 account test, re-run | 85/85 (updated: email, sign-out and password links moved to Settings) |
| Phase 3.4 player test, re-run | 71/71 |
| Phase 3.5 playback test, re-run | 58/58 |
| Landing page, compared with the screenshots from before Phase 4.1 | mobile **pixel-identical**. Desktop: no pixel differs by more than 1/255, which is rendering noise. Same text, layout and headers. Still sets no cookies. |
| `tsc`, `eslint`, `next build` | clean; `/` is still partially prerendered |
| Page errors, console errors | none |
| Leftover test users, songs, library rows or picture files | none |

## What was built

Everything is reached from the **profile icon in the top-right corner**. It opens `/account`, where a row of text links (Profile · Preferences · Library · Settings) leads to the rest. The links use the site's own style: muted text, and the current page marked with the dusty-pink dot from the main navigation. Navigating there is client-side, so **music keeps playing**.

| Page | What it holds |
|---|---|
| `/account` (Profile) | Profile picture (add, change, remove), username, display name, and a summary: saved songs, playlists, favourites and playback settings, each linking to its page. |
| `/account/preferences` | Favourite artists, genres and moods (tick the ones you like), and two playback preferences. |
| `/account/library` | Saved songs (play, unsave, add to a playlist) and playlists (list, create). |
| `/account/playlists/<id>` | One playlist: play all, play from a song, move songs up and down, remove songs, rename, delete. |
| `/account/settings` | Account details (email, username, member since, last sign-in), change password, sign out, sign out on all devices, delete account. |

**In the player:** signed-in listeners get a small heart after the song title to save the song that's playing. Signed-out visitors see the bar exactly as before.

The landing page is unchanged: still the single cinematic hero, with no profile content added.

## Requirements

| # | Requirement | How it was verified |
|---|---|---|
| 1 | Username | It is optional, 3–30 characters (letters, numbers, underscores) and stored in lowercase, so it is **unique regardless of letter case**. A leading "@" is ignored. Site words such as "admin" are reserved. Each rule was refused **on the server** with nothing saved. A valid username was saved, loaded back and shown as @name. A second listener couldn't take it, even typed in capitals. |
| 2 | Profile picture | The browser crops the picture to a centred square and re-encodes it at 512 px, which also removes camera metadata such as location. The server checks the file's real bytes again. The picture is stored in the listener's own folder; replacing it deletes the old file, and removing it deletes the file. Tests: a real 1200×800 PNG came out 512×512 and was loaded back; a portrait JPEG replaced it, leaving one file; a text file was refused. |
| 3 | Account details | Settings shows email, username, member since and last sign-in, with change password and both sign-out options. |
| 4–6 | Favourite artists, genres, moods | The artists offered are those on published songs, plus every genre and mood. Saved, loaded back ticked, then changed (unticked ones removed, new ones added), with each step checked in the database. |
| 7 | Music preferences | **Play the next song automatically** (off: the player stops after each song). **Include explicit songs** (off: explicit songs are left out of the queue, and in the library they are marked and can't be played). Both are saved, loaded back, and **acted on by the player straight away**. The test checked that turning explicit off removes the explicit song from the live queue without a reload, that it stays out on a new page load, and that with autoplay off a finished song selects the next one without starting it. |
| 8 | Saved songs | The player's heart saves and unsaves; the state survives a reload. The library lists saved songs, newest first. Pressing one plays it in the site player with the saved songs as the queue. Unsaving there removes it, and saving from the player while viewing the library updates the list. Only published songs can be saved. A saved song that is later unpublished shows as "No longer available" without revealing its title. |
| 9 | Profile settings | Settings page as above. **Delete account** asks for the password and a tick. A wrong password or no tick is refused. On success the account, profile, picture, favourites, saved songs and playlists are all removed (checked in the database and in Storage), the browser is signed out, and the sign-in page says so. Admin accounts can't be deleted here. |
| 10 | Saved playlist access | Create (with names validated), add from saved songs (no duplicates), reorder, play all (queue in playlist order), remove a song, rename and delete, each checked in the database. Playlists are listed in the library and counted on the profile. |
| — | Saved and loaded correctly **for each user** | Everything was loaded again after **closing and reopening the browser**. A second listener (bob), in his own browser and through the database API, saw only his own data. He couldn't read alice's favourites, saved songs, playlists or profile. He couldn't write to her rows, upload into her picture folder or point his profile at her picture. Opening her playlist's URL showed "not found". |

## How the data is protected

- **Row Level Security** limits every new table to its owner. Grants restrict which columns can be written: a listener can't set someone else's `user_id`, and can't change timestamps or ids.
- Songs can only be saved or added to a playlist **while they're published**. The songs table's own policy is checked inside the insert rule.
- A profile picture's path must be inside the owner's folder, which the database enforces. The `avatars` bucket accepts only JPEG, PNG or WebP up to 1 MB, and its storage policies let each account write only to its own folder. Pictures are public by URL, but the file names are random and can't be listed.
- Size limits are enforced in the database, because the tables can be reached directly with the public key: 200 playlists per account, 1,000 songs per playlist and 5,000 saved songs.
- Deleting an account removes everything through foreign keys. The picture files are removed first.

## Database changes (applied with your approval)

`20261224000200_profile_library.sql`:
- **`profiles`:** new columns `username` (unique), `avatar_path`, `pref_explicit` and `pref_autoplay`.
- **New tables:** `favourite_artists`, `favourite_genres`, `favourite_moods`, `saved_songs`, `playlists` and `playlist_songs`, with RLS, grants, indexes and size-limit triggers.
- **Storage:** the `avatars` bucket and its policies.

Existing data was not changed.

## Changes to earlier work

- **Account page:** `/account` is now the Profile page. Email, sign-in dates, "Change password" and the sign-out buttons moved to `/account/settings`. The 4.1 test was updated to look for them there.
- **Player:** songs can carry an `explicit` flag, and there are two new queue operations (*drop songs*; *advance without starting*). The library's play buttons count as the listener's go-ahead to start audio, so the "no autoplay" rule from 3.5 still holds.
- **Player bar:** the now-playing button sits in a wrapper so the heart can follow it. For signed-out visitors it looks the same as before.
- **New endpoint:** `GET /api/me/library` (signed-in state, saved song ids, preferences) feeds the player. It is never cached. Signed-out visitors get an answer without any call to Supabase.

## Files

- `supabase/migrations/20261224000200_profile_library.sql`
- **Server**
  - `src/server/library.ts`: favourites, saved songs, playlists and counts
  - `src/server/accounts.ts`: profile fields and preferences
  - `src/server/music/catalogue.ts`: `getPublishedSongsByIds`
  - `src/server/music/player-tracks.ts`
- **Actions**
  - `src/app/(site)/_account/library-actions.ts`: picture, favourites, preferences, save, playlists, delete account
  - `src/app/(site)/_account/actions.ts`: profile now includes the username
- **Pages**
  - `src/app/(site)/account/page.tsx`
  - `src/app/(site)/account/preferences/page.tsx`
  - `src/app/(site)/account/library/page.tsx`
  - `src/app/(site)/account/playlists/[id]/page.tsx`
  - `src/app/(site)/account/settings/page.tsx`
- **Endpoint:** `src/app/api/me/library/route.ts`; `src/proxy.ts` now also covers `/api/me`
- **Components**
  - `src/components/account/ProfileForms.tsx`
  - `src/components/account/LibraryLists.tsx`
  - `src/components/account/AccountNav.tsx`
  - `src/components/account/AccountNavList.tsx`
  - `src/components/account/account.css`
- **Player**
  - `src/components/player/LibraryProvider.tsx`
  - `src/components/player/queue.ts`
  - `src/components/player/PlayerProvider.tsx`
  - `src/components/player/MusicPlayer.tsx`
  - `src/components/player/player.css`
  - `src/components/player/icons.tsx`
- **Validation:** `src/lib/profile-validation.ts`
- **Tests:** `docs/screens/phase-4.2/profile-test.mjs` and screenshots `01`–`11` in `docs/screens/phase-4.2/`

## Not in this phase

- **Favourites aren't used for recommendations yet.** They are stored and editable, ready for a later phase.
- **No public profiles.** Usernames and pictures are shown only to their owner, and playlists are private.
- **Turning "Include explicit songs" back on doesn't re-add songs to the current queue.** They return on the next page load. Turning it off takes effect at once.
- **Adding to a playlist from the player itself isn't supported.** Songs are added from the library's saved songs.
- The email settings listed in the Phase 4.1 report (SMTP, redirect allow-list, `SITE_URL`) are still needed before going live.
