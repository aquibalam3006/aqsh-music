# Phase 3.1: music database and storage

Date: 2026-12-18.

**Status:** schema, storage rules and data-access code are written. The SQL is validated in an in-memory Postgres (31/31 checks). It has **not** been run against a real Supabase project yet. The project chose "files only" for this phase, so connectivity is verified the first time `npm run verify:supabase` runs against real keys (see [Connecting a project](#connecting-a-project)).

## Starting point

There was no backend: no database, no Supabase, no environment file. The hero still reads its placeholder items from `src/data/artworks.ts`, and this phase doesn't change that or the landing page.

## What was added

| Path | Purpose |
|---|---|
| `supabase/migrations/20261218000100_music_catalogue.sql` | Tables, constraints, triggers, Row Level Security |
| `supabase/migrations/20261218000200_media_storage.sql` | `artwork` and `audio` buckets, storage policies |
| `supabase/seed.sql` | Starter genres (12) and moods (10); safe to re-run |
| `supabase/config.jsonc`, `supabase/README.md` | Supabase CLI config (project id `aqsh`, 100 MiB upload limit) |
| `src/server/env.ts` | The only code that reads Supabase settings |
| `src/server/supabase.ts` | Two server-side clients: visitor (publishable key) and admin (secret key) |
| `src/server/music/catalogue.ts` | Public reads: songs, filters, playback URLs, genres, moods |
| `src/server/music/admin.ts` | Catalogue management: create, update, tag, publish, upload, delete |
| `src/server/music/types.ts`, `storage-paths.ts` | Row types, DTOs, storage layout |
| `scripts/verify-supabase.mjs` (`npm run verify:supabase`) | End-to-end check against a real project |
| `.env.example` | The three settings to fill in |

New packages: `@supabase/supabase-js` 2.120.1 and `server-only` 0.0.1 (pinned, like the others).

## Data model

```
artists 1─┬─* albums 1───* songs *───* genres   (song_genres)
          │                    │ *───* moods    (song_moods)
          └────────────────────┤ *───* artists  (song_artists: featured / remixer / producer / composer)
                               └ artist_id (primary artist)
```

**Songs** store:
- **Identity:** slug, title, primary artist, optional album
- **Track facts:** track and disc number, duration (ms), release date, ISRC, explicit flag, BPM, key, description, lyrics
- **Artwork reference:** path, width, height (falls back to the album's artwork)
- **Audio reference:** path, MIME type, size, bitrate
- **Publishing:** status and `published_at`

**Albums** cover albums, EPs, singles, compilations and live records, with their own artwork and publishing state. **Artists** have a slug, name, bio and photo.

**Publishing:** `status` is `draft` (default), `published` or `archived`.
- A song is public only when it is `published` and its `published_at` has passed. A future date schedules the release.
- Publishing stamps `published_at` automatically if none was given.
- The database refuses to publish a song without audio.

**Large files never enter rows** (requirement 9). Rows hold only object paths inside Storage. A path must be relative (no `..`, no leading slash, no URL), and the database enforces this.

**Integrity:**
- Slugs must be lowercase and hyphenated.
- Audio MIME types come from a fixed list.
- A track number is unique within an album and disc.
- Deleting a song removes its genre, mood and credit rows.
- An artist can't be deleted while songs or albums still reference it.

## Storage

| Bucket | Access | Limits | Path layout |
|---|---|---|---|
| `artwork` | **public** (CDN URL) | 10 MB; JPEG, PNG, WebP, AVIF | `songs/<id>/cover-<stamp>.<ext>`, `albums/<id>/…`, `artists/<id>/photo-…` |
| `audio` | **private** | 100 MB; MP3, M4A/MP4, AAC, OGG, WebM, FLAC, WAV | `songs/<id>/audio-<stamp>.<ext>` |

- **Audio** is never public. The app streams it through a **signed URL valid for 1 hour**, created server-side. The storage policy only lets a visitor's key sign a file referenced by a currently visible song. Drafts, scheduled or unpublished songs can't be signed, even when the path is known.
- **Artwork** is public so the landing page can use it directly. Every path starts with the owner's UUID, so an unpublished cover can't be found by guessing. Each upload gets a new timestamped name, so caches never serve a stale image.
- **Large uploads:** `createSongAudioUploadUrl` gives a one-time signed upload URL, so a future admin form uploads straight to Storage, never through the app server. `attachSongAudio` then records it, reading the real size and type from Storage.

## Security

| Who | Catalogue | Media |
|---|---|---|
| Visitor (publishable key, no sign-in) | reads published, released songs and their albums, credits, genres and moods; all artists and vocabularies | artwork by public URL; audio only by signed URL, for published songs |
| Signed-in user, not admin | same as visitor | same as visitor |
| Admin (`app_metadata.role = "admin"`) | everything, including drafts; full write | upload, replace, delete, list |
| Server with the secret key | everything (bypasses RLS) | everything |

- **Row Level Security is on for every table.** Grants also limit visitors to `SELECT`, so writes fail even before RLS.
- **Who counts as an admin:** the admin check reads `app_metadata`, which only the secret key can set. A user can't make themselves admin by editing their own `user_metadata` (tested).
- **No key reaches the browser:** none of the settings use `NEXT_PUBLIC_`. All code is under `src/server/` and imports `server-only`, so the build fails if a client component imports it. Only `src/server/env.ts` reads `process.env`, as the Next.js Data Access Layer guidance recommends.
- **Admin functions have no route or Server Action yet,** and nothing calls them. When the admin UI arrives (with accounts), each entry point must check for an admin session before calling `src/server/music/admin.ts`.

## Verification

### Done: SQL in an in-memory Postgres (PGlite)

Both migrations and the seed applied cleanly in a throwaway PGlite instance, with stand-ins for what Supabase provides: the `anon` / `authenticated` roles, `auth.jwt()`, and the storage tables. **31 of 31 checks passed:**

- **Setup:** migrations and seed apply; the seed is idempotent; `artwork` is public and `audio` private, with their limits.
- **Publishing:** new songs are drafts; publishing without audio is refused; publishing stamps `published_at`; a future `published_at` hides the song; unpublishing hides it again, including its audio.
- **Metadata:** a full read returns artist, album, genres, moods and featured artist. Songs without an album don't clash on track number; a duplicate track on one album is refused.
- **Validation:** paths with `..`, a leading `/` or a URL are refused, as are bad slugs and non-audio MIME types.
- **Visitor:** sees only the published song, and only its genre rows; can sign only that song's audio; can't list artwork; can't insert rows or upload.
- **Signed-in non-admin:** same as a visitor, even with `user_metadata.role = "admin"`; updates change 0 rows; can't upload.
- **Admin:** sees drafts and scheduled songs; can insert, update, upload and delete.
- **Deletion:** deleting a song cascades to its genre, mood and credit rows.

This shows the SQL is valid and the rules behave as intended. It does **not** prove anything about a real Supabase project: its API, storage service, CDN or key setup.

### Done: app code

`tsc` and `eslint` pass, and `next build` succeeds with the landing page unchanged. Without settings, `npm run verify:supabase` stops with a clear message (exit code 2).

### Pending: against a real project

`npm run verify:supabase` checks:
- **Connectivity:** the database answers the publishable key; the seed is present; all six tables exist.
- **Storage:** bucket visibility, size and type limits; non-audio uploads to `audio` are refused.
- **Metadata:** a full create → tag → upload → reference → read cycle.
- **Access while the song is a draft:**
  - a visitor can't see it, sign its audio, write rows or upload files
  - audio has no public URL
- **After publishing:**
  - the visitor sees the song
  - the signed URL streams the exact file
  - artwork loads from its public URL
- **Scheduling and unpublishing** hide the song again.

It deletes everything it created, even when a check fails.

## Connecting a project

1. **Create a project:**
   - **Hosted:** create one at supabase.com.
   - **Local:** start Docker Desktop, then run `npx supabase start`.
2. **Apply the schema:**
   - **Hosted:** run `npx supabase link --project-ref <ref>`, then `npx supabase db push`. Then run `supabase/seed.sql` once in the SQL editor.
   - **Local:** `npx supabase db reset` applies the migrations and the seed.
3. **Hosted only:** Storage's global upload limit (Dashboard → Storage → Settings) must be at least the audio bucket's 100 MB. The Free plan allows 50 MB at most: lower the bucket limit or upgrade.
4. **Fill in the settings:** copy `.env.example` to `.env.local` and fill in the three values. Use `npx supabase status` for a local stack.
5. **Verify:** run `npm run verify:supabase`. Every line should read PASS.
6. **Optional:** to replace the hand-written row types, run `npx supabase gen types typescript --linked > src/server/db.types.ts`.

## Not in this phase

- The landing page and hero still use placeholder data; mapping songs onto them is a later phase.
- No player, accounts or admin UI.
- Playlists and likes need accounts, so they come later too.
