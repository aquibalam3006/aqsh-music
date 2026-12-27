// Phase 5.1: personalized hero eligibility, checked against the real Supabase project.
//
//   node docs/screens/phase-5.1/eligibility-test.mjs [baseUrl]     (default http://localhost:3123, needs `next start`)
//
// Real listeners and real songs are created, filled into playlists as the listener (Row Level
// Security applies), and the eligibility the site's server works out (GET /api/me/library, signed in
// with a real session cookie) is compared with the expected count at 0, 19, 20 and 21 songs.
// Everything it creates is deleted at the end. Needs ffmpeg (for the uploads' audio).
import { createClient } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { countPlaylistSongs, PERSONAL_HERO_THRESHOLD } from "../../../src/lib/personalization.ts";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");
const BASE = (process.argv[2] ?? "http://localhost:3123").replace(/\/$/, "");
const SB_URL = process.env.SUPABASE_URL;
const PUB = process.env.SUPABASE_PUBLISHABLE_KEY;
const opts = { auth: { persistSession: false, autoRefreshToken: false } };
const service = createClient(SB_URL, process.env.SUPABASE_SECRET_KEY, opts);
const run = Date.now().toString(36);
const tmp = mkdtempSync(join(tmpdir(), "eligibility-"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
const check = (name, ok, detail) => {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail === undefined ? "" : `  (${typeof detail === "string" ? detail : JSON.stringify(detail)})`}`);
};
const heading = (t) => console.log(`\n== ${t}`);

// Random ids in the formats the playlist rules accept.
const ALNUM = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
const rid = (n, chars = ALNUM) => Array.from({ length: n }, () => chars[Math.floor(Math.random() * chars.length)]).join("");
const spotifyId = () => rid(22);
const youtubeId = () => rid(11, ALNUM + "_-");

const made = { users: [], songs: [], artists: [] };
let nextPos = 0;

/** A confirmed listener with a supabase-js client (as them) and a real site session cookie. */
async function listener(name) {
  const email = `eligibility-${name}-${run}@example.com`;
  const password = `Elig-${run}-Pass9`;
  const { data, error } = await service.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  made.users.push(data.user.id);
  const db = createClient(SB_URL, PUB, opts);
  if ((await db.auth.signInWithPassword({ email, password })).error) throw new Error("sign in");
  // The site's own cookie format, written by @supabase/ssr exactly as the sign-in page would.
  const jar = new Map();
  const ssr = createServerClient(SB_URL, PUB, {
    cookies: { getAll: () => [...jar].map(([n, v]) => ({ name: n, value: v })), setAll: (list) => list.forEach(({ name: n, value }) => (value ? jar.set(n, value) : jar.delete(n))) },
  });
  if ((await ssr.auth.signInWithPassword({ email, password })).error) throw new Error("ssr sign in");
  const cookie = [...jar].map(([n, v]) => `${n}=${v}`).join("; ");
  return { id: data.user.id, db, cookie };
}

/** What the site's server says (the player and, later, the hero use this). */
async function siteSays(cookie) {
  const r = await fetch(`${BASE}/api/me/library`, { headers: cookie ? { cookie } : {} });
  const body = await r.json();
  return { status: r.status, signedIn: body.signedIn, ...body.personalization };
}

/** An independent count straight from the tables (service role), applying the rules by hand. */
async function databaseCount(userId) {
  const { data: pls } = await service.from("playlists").select("id").eq("user_id", userId);
  const ids = (pls ?? []).map((p) => p.id);
  if (!ids.length) return 0;
  const { data: rows } = await service.from("playlist_songs").select("song_id, source, external_id, ext_unavailable").in("playlist_id", ids);
  const songIds = [...new Set(rows.filter((r) => r.song_id).map((r) => r.song_id))];
  const { data: songs } = songIds.length ? await service.from("songs").select("id, status, published_at").in("id", songIds) : { data: [] };
  const live = new Set(songs.filter((s) => s.status === "published" && new Date(s.published_at) <= new Date()).map((s) => s.id));
  const keys = new Set();
  for (const r of rows) {
    if (r.song_id) { if (live.has(r.song_id)) keys.add(r.song_id); }
    else if (!r.ext_unavailable) keys.add(`${r.source}:${r.external_id}`);
  }
  return keys.size;
}

async function expectCount(who, n, label) {
  const site = await siteSays(who.cookie);
  const db = await databaseCount(who.id);
  const eligible = n >= PERSONAL_HERO_THRESHOLD;
  check(`${label}: ${n} song${n === 1 ? "" : "s"} → ${eligible ? "personalized hero" : "default hero"}`,
    site.status === 200 && site.signedIn && site.songs === n && db === n && site.eligible === eligible && site.threshold === 20,
    { site: site.songs, database: db, eligible: site.eligible });
}

const addSpotify = (who, playlist, id = spotifyId()) => who.db.from("playlist_songs").insert({ playlist_id: playlist, position: nextPos++, source: "spotify", external_id: id, ext_title: `Track ${id.slice(0, 4)}` }).select("id").single();
const addYouTube = (who, playlist, id = youtubeId()) => who.db.from("playlist_songs").insert({ playlist_id: playlist, position: nextPos++, source: "youtube", external_id: id, ext_title: `Video ${id.slice(0, 4)}` }).select("id").single();
const addUpload = (who, playlist, songId) => who.db.from("playlist_songs").insert({ playlist_id: playlist, position: nextPos++, song_id: songId }).select("id").single();
const newPlaylist = async (who, name) => { const { data, error } = await who.db.from("playlists").insert({ name }).select("id").single(); if (error) throw error; return data.id; };

const tone = (name, freq) => { const f = join(tmp, name); execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", `sine=frequency=${freq}:duration=3`, "-ar", "44100", "-ac", "2", "-b:a", "128k", f]); return f; };

try {
  heading("The counting rules (unit)");
  const S = spotifyId(), Y = youtubeId();
  check("duplicates across playlists count once; hidden uploads and unavailable references don't count",
    countPlaylistSongs([
      { song_id: "a", source: "aqsh", external_id: null, ext_unavailable: false, songs: { id: "a" } },
      { song_id: "a", source: "aqsh", external_id: null, ext_unavailable: false, songs: { id: "a" } },
      { song_id: "b", source: "aqsh", external_id: null, ext_unavailable: false, songs: null },
      { song_id: null, source: "spotify", external_id: S, ext_unavailable: false, songs: null },
      { song_id: null, source: "spotify", external_id: S, ext_unavailable: false, songs: null },
      { song_id: null, source: "youtube", external_id: S.slice(0, 11), ext_unavailable: false, songs: null },
      { song_id: null, source: "youtube", external_id: Y, ext_unavailable: true, songs: null },
    ]) === 3);

  heading("Setup: real uploads");
  const { data: artist, error: aErr } = await service.from("artists").insert({ slug: `eligibility-artist-${run}`, name: `Threshold ${run}` }).select().single();
  if (aErr) throw aErr;
  made.artists.push(artist.id);
  const uploads = [];
  for (const [i, freq] of [[1, 262], [2, 330], [3, 392]]) {
    const { data: song, error } = await service.from("songs").insert({ slug: `eligibility-${i}-${run}`, title: `Threshold ${i} ${run}`, artist_id: artist.id }).select().single();
    if (error) throw error;
    made.songs.push(song.id);
    const bytes = readFileSync(tone(`t${i}.mp3`, freq));
    const path = `songs/${song.id}/audio-${run}.mp3`;
    if ((await service.storage.from("audio").upload(path, bytes, { contentType: "audio/mpeg" })).error) throw new Error("upload");
    const { error: pErr } = await service.from("songs").update({ audio_path: path, audio_mime_type: "audio/mpeg", audio_size_bytes: bytes.length, duration_ms: 3000, status: "published", published_at: null }).eq("id", song.id);
    if (pErr) throw pErr;
    uploads.push(song.id);
    await sleep(1100); // published_at comes from the database clock
  }
  check("3 published uploads with real audio", uploads.length === 3);

  heading("1–2. Guests and new listeners: default hero");
  const guest = await siteSays(null);
  check("a guest gets the default hero", guest.status === 200 && guest.signedIn === false && guest.eligible === false && guest.songs === 0, guest);
  const forged = await siteSays("sb-forged-auth-token=base64-eyJhY2Nlc3NfdG9rZW4iOiJ4In0");
  check("a forged session cookie gets the default hero", forged.status === 200 && forged.eligible === false && forged.songs === 0, forged);
  const dana = await listener("dana");
  const erin = await listener("erin");
  await expectCount(dana, 0, "a newly registered listener");

  heading("3–5. Boundary: 19, 20, 21 songs");
  const A = await newPlaylist(dana, `Threshold A ${run}`);
  const spotifyIds = [];
  for (let i = 0; i < 17; i++) { const id = spotifyId(); spotifyIds.push(id); const { error } = await addSpotify(dana, A, id); if (error) throw error; }
  for (const u of uploads.slice(0, 2)) { const { error } = await addUpload(dana, A, u); if (error) throw error; }
  await expectCount(dana, 19, "17 Spotify songs + 2 uploads");

  heading("6. Duplicates, following the playlist rules");
  const dupSame = await addSpotify(dana, A, spotifyIds[0]);
  check("the same song can't go into the same playlist twice (the playlist rule)", !!dupSame.error && dupSame.error.code === "23505", dupSame.error?.code);
  const dupUpload = await addUpload(dana, A, uploads[0]);
  check("…uploads too", !!dupUpload.error && dupUpload.error.code === "23505", dupUpload.error?.code);
  const B = await newPlaylist(dana, `Threshold B ${run}`);
  if ((await addSpotify(dana, B, spotifyIds[0])).error || (await addUpload(dana, B, uploads[0])).error) throw new Error("add to B");
  await expectCount(dana, 19, "the same 2 songs also in a second playlist: still");

  heading("7. Recalculated when songs are added or removed");
  const third = await addUpload(dana, B, uploads[2]);
  if (third.error) throw third.error;
  await expectCount(dana, 20, "one more song (an upload)");
  const yt = await addYouTube(dana, A);
  if (yt.error) throw yt.error;
  await expectCount(dana, 21, "one more song (YouTube)");
  await dana.db.from("playlist_songs").delete().eq("id", yt.data.id);
  await expectCount(dana, 20, "the YouTube song removed");
  await dana.db.from("playlist_songs").delete().eq("id", third.data.id);
  await expectCount(dana, 19, "the upload removed");
  const back = await addSpotify(dana, B);
  if (back.error) throw back.error;
  await expectCount(dana, 20, "a Spotify song added");
  const extra = await addSpotify(dana, B);
  if (extra.error) throw extra.error;
  await expectCount(dana, 21, "and another");

  heading("Songs that are not playable don't count");
  await service.from("songs").update({ status: "draft" }).eq("id", uploads[1]);
  await expectCount(dana, 20, "an upload withdrawn by the admin");
  await service.from("playlist_songs").update({ ext_unavailable: true }).eq("id", extra.data.id);
  await expectCount(dana, 19, "a Spotify song the service reports unavailable");
  await service.from("songs").update({ status: "published" }).eq("id", uploads[1]);
  await expectCount(dana, 20, "the upload published again");
  const { error: delErr } = await dana.db.from("playlists").delete().eq("id", B);
  if (delErr) throw delErr;
  await expectCount(dana, 19, "the second playlist deleted (its 2 duplicates and 1 Spotify song go, 1 was unavailable)");

  heading("8–9. Derived on the server, from the database");
  await expectCount(erin, 0, "another listener, while dana has songs");
  const peek = await erin.db.from("playlist_songs").select("id").eq("playlist_id", A);
  check("one listener can't read another's playlist songs (Row Level Security)", !peek.error && peek.data.length === 0, peek.data?.length);
  const sneak = await addSpotify(erin, A);
  check("…or add songs to them to change their count", !!sneak.error, sneak.error?.code);
  const noStore = (await fetch(`${BASE}/api/me/library`, { headers: { cookie: dana.cookie } })).headers.get("cache-control");
  check("the answer is never cached (each request is worked out again)", /no-store/.test(noStore ?? ""), noStore);
  const res = await dana.db.from("profiles").select("*").eq("id", dana.id).single();
  check("nothing about eligibility is stored where a listener could edit it (no column on their profile)", !Object.keys(res.data ?? {}).some((k) => /eligib|personal|threshold/i.test(k)), Object.keys(res.data ?? {}));
} catch (e) {
  check("test ran to completion", false, e instanceof Error ? String(e.stack) : JSON.stringify(e));
} finally {
  heading("Cleanup");
  for (const id of made.users) await service.auth.admin.deleteUser(id);
  for (const id of made.songs) {
    await service.from("songs").delete().eq("id", id);
    const { data } = await service.storage.from("audio").list(`songs/${id}`);
    const files = (data ?? []).filter((o) => o.id !== null).map((o) => `songs/${id}/${o.name}`);
    if (files.length) await service.storage.from("audio").remove(files);
  }
  for (const id of made.artists) await service.from("artists").delete().eq("id", id);
  const { data } = await service.auth.admin.listUsers({ perPage: 1000 });
  const left = {
    users: data.users.filter((u) => u.email?.includes(run)).length,
    songs: ((await service.from("songs").select("id").like("slug", `%-${run}`)).data ?? []).length,
    artists: ((await service.from("artists").select("id").like("slug", `%-${run}`)).data ?? []).length,
    playlists: made.users.length ? ((await service.from("playlists").select("id").in("user_id", made.users)).data ?? []).length : 0,
  };
  check("everything the test created is gone", Object.values(left).every((n) => n === 0), left);
  const passed = results.filter((r) => r.ok).length;
  writeFileSync("docs/screens/phase-5.1/eligibility-results.json", JSON.stringify({ run, passed, total: results.length, results }, null, 2));
  console.log(`\n${passed}/${results.length} passed`);
  process.exitCode = passed === results.length ? 0 : 1;
}
