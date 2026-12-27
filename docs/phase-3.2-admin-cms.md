# Phase 3.2: Admin music management (CMS)

**Status:** built and tested against the real Supabase project. The end-to-end run passed 67/67 checks on 2026-12-19. Database verification passed 32/32.

The admin is at **`/admin`**. It is a separate part of the site with its own layout and theme (charcoal, soft black, dusty pink). The public landing page is unchanged and still fully static.

## 1. Getting in

1. Create your admin account (asks for a password, 12+ characters, without showing it):
   ```
   npm run admin:create -- you@example.com
   ```
   Running it again for an existing account makes that account an admin. Add `--revoke` to remove admin rights.
2. Start the site (`npm run dev`, or `npm run build && npm start`) and open `/admin`.

Admin rights are stored in the account's `app_metadata.role = "admin"`. Only the secret key can set this, so users can't give it to themselves.

## 2. What each requirement maps to

| # | Requirement | Where |
|---|---|---|
| 1 | Admin authentication & authorization | `/admin/login`. The proxy (`src/proxy.ts`) sends signed-out visitors to the login page. Every page calls `requireAdmin()` and every Server Action calls `assertAdmin()`. Writes go through the admin's own session, so database RLS checks the role a second time. Admin pages are `noindex` and `no-store`. |
| 2 | Library overview | `/admin`: counts (total, published, scheduled, drafts, featured, without audio) and a table with artwork, status, tags and last update. |
| 3 | Add song | `/admin/songs/new`. New songs start as drafts. |
| 4 | Edit metadata | `/admin/songs/[id]`: title, slug, artist, album, track/disc, duration, release date, ISRC, BPM, key, explicit, description, lyrics, credits. |
| 5 | Album artwork | Artwork panels on songs, albums and artists. The browser checks type, size and preview first, then the server and the bucket check again. JPEG/PNG/WebP/AVIF, up to 10 MB. |
| 6 | Artists & albums | `/admin/artists`, `/admin/albums` and their detail pages: create, edit, photo/cover, publish/unpublish an album, delete. |
| 7 | Genres & moods | Chips in the song form (12 genres, 10 moods from the seed). |
| 8 | Featured songs | Featured panel with an optional order on each song. Star toggle in the library table. |
| 9 | Publish / unpublish | Publishing panel: publish now, schedule, cancel the schedule, unpublish, archive. Publishing is refused until audio exists. |
| 10 | Delete with confirmation | A dialog explains what will be removed and only enables the button once the slug is typed exactly. The server checks the slug again. The song's audio and artwork are removed from storage too. |
| 11 | Search & filter | Library: search by title/slug, filter by status, artist, genre, mood and featured, three sort orders. Filters are in the URL, so they can be bookmarked. |
| 12 | Upload & operation errors | Field errors next to each input. Panel messages for saves. Database errors (duplicate slug, missing audio, artist still in use…) are translated into plain messages. Upload errors (wrong type, too large, storage refused, network) are shown. Pages that fail to load show a message instead of crashing. |

## 3. How uploads work

- **Audio** goes straight from the browser to the private `audio` bucket through a one-time signed upload URL, with a progress bar. It never passes through the app server or the database. Afterwards the song records only the file's path, type, size and duration, which the browser reads from the file.
- **Artwork** is sent through a Server Action (limit raised to 11 MB in `next.config.ts`) into the public `artwork` bucket. Replacing artwork deletes the old file.

## 4. Tests

### Database (`npm run verify:supabase`): 32/32 pass
Tables, seed data, bucket rules, RLS for visitors, publishing rules, signed audio URLs, cleanup.

### End-to-end admin test (`docs/screens/phase-3.2/admin-e2e.mjs`): 67/67 pass
Headless Edge drives the real UI against the real project. It uses a temporary admin and a temporary non-admin account, and both are deleted afterwards along with every record and file the test created. Results are in `docs/screens/phase-3.2/e2e-results.json`.

- **Auth:** redirects when signed out; wrong password; a non-admin is refused and signed out; a non-admin session can't write to tables or storage (RLS); sign-out locks the admin again.
- **Artists:** validation error, create, duplicate-slug message, edit, photo upload, delete refused while songs exist, delete.
- **Albums:** create, non-image upload rejected, artwork upload (path and dimensions stored), publish, delete.
- **Songs:** invalid field error that keeps the typed values, create with album/genres/mood/credit, edit, artwork, non-audio rejected, audio upload (type, size and 2.000 s duration stored and shown in the form), publish (a visitor sees it), featured with order and its validation, unpublish (hidden again), schedule (hidden until the date), cancel schedule, publish again.
- **Library:** search, status, genre, artist and combined filters, star toggle, search text with special characters.
- **Delete:** button stays disabled until the slug matches; song row, audio and artwork removed.
- **Public site:** `/` renders without any admin UI; no uncaught page errors.

Screenshots: `docs/screens/phase-3.2/01…06-*.png`.

### Static checks
`tsc --noEmit`, `eslint .` and `next build` are clean. In the build output `/` stays static (○) and the admin routes are partially prerendered (◐).

## 5. Bugs found and fixed during testing

1. **"Publish now" used the app server's clock.** This PC's clock is about 3 s ahead of Supabase, so a song that had just been published stayed hidden for those seconds. Publishing now leaves the timestamp to the database (`now()` via the existing trigger). The same fix applies to albums.
2. **Edit forms remounted after every save,** so the "Saved" message vanished immediately. The song form now remounts only when an audio upload changes the duration (so a later save can't write the old duration back). The artist and album forms no longer remount.

## 6. Files

- Routes: `src/app/admin/layout.tsx`, `login/`, `(cms)/layout.tsx`, `(cms)/page.tsx` (library), `(cms)/songs/new`, `(cms)/songs/[id]`, `(cms)/artists`, `(cms)/artists/[id]`, `(cms)/albums`, `(cms)/albums/[id]`
- Actions: `src/app/admin/actions.ts`. Components: `src/app/admin/_components/`. Theme: `src/app/admin/admin.css`
- Server: `src/server/auth.ts`, `src/server/music/admin.ts` (data access), `src/server/music/forms.ts` (validation), `src/proxy.ts`
- Database: `supabase/migrations/20261219000100_featured_songs.sql` (featured flag and order)
- Scripts: `scripts/create-admin.mjs` (`npm run admin:create`)
- The public site moved into the route group `src/app/(site)/` (files moved only, no changes) so the admin doesn't get the site header.

## 7. Notes for the owner

- **Rotate the secret key** (it appeared in a chat earlier): Supabase → Project Settings → API keys. Then update `SUPABASE_SECRET_KEY` in `.env.local`.
- **Turn off public sign-ups** (Authentication → Sign In / Providers). A sign-up can't become an admin, but the site doesn't need them.
- `SUPABASE_DB_URL` in `.env.local` is the direct connection. Its password has characters (`/ % &`) that must be URL-encoded. The tooling encodes it when running migrations, but other tools may need it encoded in the file.
- Not in this phase: the public music player and listing featured songs on the landing page.
