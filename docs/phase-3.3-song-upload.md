# Phase 3.3: Song upload & music library

**Status:** done and verified against the real Supabase project on 2026-12-19.

| Test | Result |
|---|---|
| Upload test (`docs/screens/phase-3.3/upload-test.mjs`) | 43/43 |
| Phase 3.2 admin test, re-run | 67/67 |
| Database verification (`npm run verify:supabase`) | 32/32 |

`tsc`, `eslint` and `next build` are clean, and the server log was empty during the runs.

Phase 3.2 already had uploads, metadata, library, edit and delete. This phase adds what was missing for *real* uploads: checking file contents, playback URLs, failure handling and orphan prevention, plus a stricter storage layout.

## Requirements

| # | Requirement | How |
|---|---|---|
| 1 | MP3, WAV and other formats | MP3, WAV, M4A, AAC, OGG, WebM, FLAC. |
| 2 | Validate type and size | Three layers. (a) The browser checks the declared type and the 100 MB limit before uploading. (b) The `audio` bucket enforces its own MIME list and 100 MB. (c) **New:** after the upload, the server reads the file's first 64 bytes (a ranged request) and checks its signature (ID3/MPEG frame, RIFF-WAVE, fLaC, OggS, EBML, ftyp, ADTS). A mismatch is refused and the file is deleted. Artwork gets the same signature check (JPEG/PNG/WebP/AVIF) before it is stored. |
| 3 | Audio to storage | The browser uploads straight to the private `audio` bucket through a one-time signed URL, with a progress bar. The file never passes through the app server or the database. |
| 4 | Album artwork | Song/album/artist artwork goes to the public `artwork` bucket, with a preview and dimensions. |
| 5 | Metadata in the database | `songs` stores the path, MIME type, exact byte size (read back from storage, not trusted from the browser) and duration (read from the file), plus all form fields. |
| 6 | Playback URLs | **New:** `GET /api/songs/<id>/playback` returns `{ url, mimeType, expiresAt }`, a signed URL valid for 1 hour. `?redirect` returns a 302 to the audio, usable directly as `<audio src>`. URLs are signed with the *public* key, so the database decides: drafts, scheduled, archived, missing and deleted songs all return 404. Responses are `private, no-store`. Range requests (seeking) work. Admins get a 10-minute preview URL in the editor. |
| 7 | Library display | The library table now shows **format · length · size** for each song (e.g. `MP3 · 0:06 · 0.1 MB`), along with artwork, status, tags and featured. |
| 8 | Edit and delete | From Phase 3.2. Delete now also clears the song's whole storage folders. |
| 9 | Upload failures | Clear messages for wrong type, wrong contents, too large, storage refusal, network failure and failed save. The content read has a 10 s timeout, so a stalled storage call can't hang the upload. |
| 10 | Orphaned files | See below. |
| 11 | Storage permissions | Audio is private (no public URL). Visitors can only sign audio of released songs. Only admins can upload or delete. **New:** uploads must match the app's path layout (migration `20261220000100_media_paths.sql`), so even an admin session can't put files elsewhere. |

## Orphan prevention

Every file lives in its record's own folder, e.g. `songs/<song id>/audio-<stamp>.mp3`. That makes cleanup reliable:

- **Failed check:** a file that fails the content or type check is deleted immediately.
- **Failed save:** if storing the reference fails, the uploaded file is deleted. If the browser's confirm step fails after the file reached storage, the browser asks the server to discard it (`discardAudioUpload`).
- **Replace:** a new audio or artwork upload removes the replaced file *and* any other leftovers in that record's folder (e.g. from an abandoned upload).
- **Delete:** deleting a song, album or artist empties its folders in both buckets.
- **Sweep script** for what's left, e.g. a tab closed mid-upload on a song that never gets another upload:
  ```
  npm run storage:sweep                 # report only
  npm run storage:sweep -- --delete     # remove orphans older than 24 h
  npm run storage:sweep -- --min-age=6  # change the age limit (hours)
  ```
  The age limit leaves uploads that are still in progress alone.

## The test upload

The test used real files made with ffmpeg: a 6-second, 192 kbps stereo MP3 (an A minor chord with ID3 tags), a 3-second WAV, and a 1200×1200 JPEG cover. A temporary admin did everything through the admin UI in headless Edge:

1. **Rejected uploads first.** A text file named `.mp3` was refused by the content check and its bytes were removed from storage. A PNG named `.jpg` was refused too.
2. **The real MP3 was uploaded.** Verified:
   - path `songs/<id>/audio-<stamp>.mp3`
   - `audio/mpeg`, 145,537 bytes (exact)
   - 6000 ms, matching ffprobe
   - stored bytes identical to the original (SHA-256)
   - only one object in the folder
3. **The JPEG cover was uploaded.** Verified: path, 1200×1200 stored, and the public URL serves identical bytes as `image/jpeg`.
4. **Playback** (see the sketch after this list):
   - 404 while the song was a draft.
   - The audio has no public URL, and a visitor can't sign it.
   - After publishing: a 1-hour signed URL that streams identical bytes, supports range requests (206) and the `?redirect` form.
   - The browser actually played it (current time advanced; duration 6 s).
5. **The library** showed `Published · MP3 · 0:06 · 0.1 MB · Ambient, Calm`.
6. **Editing** the title saved.
7. **Orphans:**
   - A simulated abandoned upload was reported by the sweep script.
   - Replacing the audio with the WAV removed both the old MP3 and the leftover, leaving only the WAV.
8. **Permissions:**
   - An admin session couldn't upload outside the layout.
   - The audio bucket refused an image type.
   - Visitors couldn't upload.
9. **Delete** through the UI: the row was gone, both folders were empty and playback returned 404.

The test song was then deleted: it was a test record, not part of the real library. The final sweep found no orphaned media and the test admin account was removed. Screenshots and the results file are in `docs/screens/phase-3.3/`.

A sketch of how the future public player can use the endpoint:

```html
<audio controls src="/api/songs/<song id>/playback?redirect"></audio>
```

## Bugs found and fixed

1. **Reading the file's first bytes hung inside Next.** Stopping a streamed response early never returned under Next's wrapped `fetch`, so the upload stuck on "Saving…". The check now reads the small ranged (206) response in full, refuses anything that isn't ranged (so a server ignoring Range can never make it download 100 MB), and times out after 10 s.
2. **Prerender warnings on admin pages.** The Supabase auth client reads the clock, which Next 16 forbids while prerendering a shell or runtime prefetch. This logged `Date.now()` and "fetch rejects after prerender" errors. `getViewer()` now calls `await connection()` first, so auth runs only for real requests. The log is clean now.

## Files

- New: `src/server/music/media-check.ts`, `src/app/api/songs/[id]/playback/route.ts`, `scripts/storage-sweep.mjs` (`npm run storage:sweep`), `supabase/migrations/20261220000100_media_paths.sql` (applied), `docs/screens/phase-3.3/upload-test.mjs`
- Changed:
  - `src/server/music/admin.ts`: content checks, folder sweeps, discard, library audio fields
  - `src/app/admin/actions.ts`: `discardAudioUpload`
  - `src/app/admin/_components/AudioUploader.tsx`: discards on a failed confirm
  - `src/app/admin/(cms)/page.tsx`: Audio column
  - `src/server/auth.ts`: `connection()`
