// Phase 3.1 verification: database connectivity, storage configuration, metadata operations
// and access rules, against a real Supabase project (hosted or local).
//
//   node scripts/verify-supabase.mjs            reads .env.local (see .env.example)
//
// Everything it creates is prefixed "verify-" and deleted at the end, even on failure.
// Exit code 0 only if every check passes.
import { createClient } from "@supabase/supabase-js";
import { existsSync } from "node:fs";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");
const env = (...names) => names.map((n) => process.env[n]?.trim()).find(Boolean);
const URL_ = env("SUPABASE_URL");
const PUBLIC_KEY = env("SUPABASE_PUBLISHABLE_KEY", "SUPABASE_ANON_KEY");
const SECRET_KEY = env("SUPABASE_SECRET_KEY", "SUPABASE_SERVICE_ROLE_KEY");
const missing = [!URL_ && "SUPABASE_URL", !PUBLIC_KEY && "SUPABASE_PUBLISHABLE_KEY", !SECRET_KEY && "SUPABASE_SECRET_KEY"].filter(Boolean);
if (missing.length) {
  console.error(`Missing ${missing.join(", ")}. Copy .env.example to .env.local and fill it in.`);
  process.exit(2);
}

const opts = { auth: { persistSession: false, autoRefreshToken: false } };
const visitor = createClient(URL_, PUBLIC_KEY, opts); // RLS applies: anonymous visitor
const admin = createClient(URL_, SECRET_KEY, opts); // bypasses RLS: server-side catalogue management

let failures = 0;
const check = (name, ok, detail = "") => {
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
};
const run = Date.now().toString(36);
const created = { songs: [], albums: [], artists: [], files: { audio: [], artwork: [] } };

// A valid 0.1 s silent WAV and a 1×1 PNG: tiny real media files.
function wav() {
  const samples = 4410, buf = Buffer.alloc(44 + samples * 2);
  buf.write("RIFF", 0); buf.writeUInt32LE(36 + samples * 2, 4); buf.write("WAVE", 8); buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22); buf.writeUInt32LE(44100, 24);
  buf.writeUInt32LE(88200, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write("data", 36); buf.writeUInt32LE(samples * 2, 40);
  return buf;
}
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+P+/HgAFhAJ/wlseKgAAAABJRU5ErkJggg==", "base64");

try {
  // 1. Connectivity
  {
    const t0 = Date.now();
    const { data, error } = await visitor.from("genres").select("slug").limit(50);
    check("database reachable with the publishable key", !error, error?.message ?? `${Date.now() - t0} ms`);
    check("seed vocabularies present (genres)", (data?.length ?? 0) > 0, `${data?.length ?? 0} genres`);
    const moods = await visitor.from("moods").select("slug");
    check("seed vocabularies present (moods)", (moods.data?.length ?? 0) > 0, `${moods.data?.length ?? 0} moods`);
    // A full (non-HEAD) request: HEAD responses carry no error body, so a missing table could look fine.
    const names = ["artists", "albums", "songs", "song_artists", "song_genres", "song_moods"];
    const tables = await Promise.all(names.map((t) => admin.from(t).select("*").limit(1)));
    const missingTables = names.filter((_, i) => tables[i].error);
    check("all catalogue tables exist", missingTables.length === 0, missingTables.length ? `missing or unreadable: ${missingTables.join(", ")}` : "");
  }

  // 2. Storage configuration
  {
    const art = await admin.storage.getBucket("artwork");
    const aud = await admin.storage.getBucket("audio");
    check("artwork bucket exists and is public", !art.error && art.data?.public === true, art.error?.message);
    check("audio bucket exists and is private", !aud.error && aud.data?.public === false, aud.error?.message);
    check("audio bucket limits types and size", (aud.data?.allowed_mime_types ?? []).includes("audio/mpeg") && Number(aud.data?.file_size_limit) > 0,
      `${aud.data?.allowed_mime_types?.length ?? 0} types, ${aud.data?.file_size_limit} bytes`);
    check("artwork bucket limits types and size", (art.data?.allowed_mime_types ?? []).includes("image/jpeg") && Number(art.data?.file_size_limit) > 0);
    const wrongType = await admin.storage.from("audio").upload(`verify-${run}/not-audio.png`, png, { contentType: "image/png" });
    // Only meaningful when the bucket exists: "Bucket not found" is not a type rejection.
    check("audio bucket rejects non-audio files", !aud.error && Boolean(wrongType.error) && !/not found/i.test(wrongType.error.message), wrongType.error?.message ?? "upload was accepted");
    if (!wrongType.error) created.files.audio.push(`verify-${run}/not-audio.png`);
  }

  // 3. Metadata operations (server path, secret key)
  const { data: artist, error: aErr } = await admin.from("artists").insert({ slug: `verify-${run}-artist`, name: "Verify Artist" }).select().single();
  check("create artist", !aErr, aErr?.message);
  if (aErr) throw new Error("cannot continue without an artist");
  created.artists.push(artist.id);
  const { data: album, error: alErr } = await admin.from("albums").insert({ slug: `verify-${run}-album`, title: "Verify Album", artist_id: artist.id, kind: "ep", status: "published" }).select().single();
  check("create published album (published_at stamped)", !alErr && album?.published_at, alErr?.message);
  if (album) created.albums.push(album.id);
  const { data: song, error: sErr } = await admin.from("songs")
    .insert({ slug: `verify-${run}-song`, title: "Verify Song", artist_id: artist.id, album_id: album?.id, track_number: 1, duration_ms: 100, explicit: false })
    .select().single();
  check("create song: defaults to draft", !sErr && song?.status === "draft" && song?.published_at === null, sErr?.message);
  if (sErr) throw new Error("cannot continue without a song");
  created.songs.push(song.id);
  const noAudio = await admin.from("songs").update({ status: "published" }).eq("id", song.id);
  check("publishing without audio is refused", Boolean(noAudio.error), noAudio.error?.message ?? "was accepted");

  const { data: genres } = await admin.from("genres").select("id").limit(2);
  const { data: moods } = await admin.from("moods").select("id").limit(1);
  const tagErr = (await admin.from("song_genres").insert(genres.map((g) => ({ song_id: song.id, genre_id: g.id })))).error
    ?? (await admin.from("song_moods").insert(moods.map((m) => ({ song_id: song.id, mood_id: m.id })))).error;
  check("tag song with genres and moods", !tagErr, tagErr?.message);

  // Media: files to Storage, references to the row.
  const audioPath = `songs/${song.id}/audio-${run}.wav`;
  const coverPath = `songs/${song.id}/cover-${run}.png`;
  const up1 = await admin.storage.from("audio").upload(audioPath, wav(), { contentType: "audio/wav" });
  const up2 = await admin.storage.from("artwork").upload(coverPath, png, { contentType: "image/png" });
  if (!up1.error) created.files.audio.push(audioPath);
  if (!up2.error) created.files.artwork.push(coverPath);
  check("upload audio to private bucket", !up1.error, up1.error?.message);
  check("upload artwork to public bucket", !up2.error, up2.error?.message);
  const info = await admin.storage.from("audio").info(audioPath);
  const upd = await admin.from("songs").update({
    audio_path: audioPath, audio_mime_type: "audio/wav", audio_size_bytes: info.data?.size ?? wav().length,
    artwork_path: coverPath, artwork_width: 1, artwork_height: 1,
  }).eq("id", song.id).select("audio_path, artwork_path, audio_size_bytes").single();
  check("store media references (paths only) on the song", !upd.error && upd.data?.audio_path === audioPath, upd.error?.message ?? `${upd.data?.audio_size_bytes} bytes referenced`);

  const read = await admin.from("songs")
    .select("title, artist:artists!songs_artist_id_fkey(name), album:albums(title), genres:song_genres(genre:genres(name)), moods:song_moods(mood:moods(name))")
    .eq("id", song.id).single();
  check("read song with artist, album, genres, moods", !read.error && read.data.artist?.name === "Verify Artist" && read.data.album?.title === "Verify Album" && read.data.genres.length === 2 && read.data.moods.length === 1, read.error?.message);

  // 4. Access rules while the song is a draft
  {
    const v = await visitor.from("songs").select("id").eq("id", song.id);
    check("visitor cannot see a draft song", !v.error && v.data.length === 0, v.error?.message);
    const s = await visitor.storage.from("audio").createSignedUrl(audioPath, 60);
    check("visitor cannot sign a draft song's audio", Boolean(s.error), s.error?.message ?? "signed!");
    const ins = await visitor.from("songs").insert({ slug: `verify-${run}-hack`, title: "x", artist_id: artist.id });
    check("visitor cannot write to the catalogue", Boolean(ins.error), ins.error?.message ?? "insert accepted");
    if (!ins.error) created.songs.push((await admin.from("songs").select("id").eq("slug", `verify-${run}-hack`).single()).data?.id);
    const vup = await visitor.storage.from("artwork").upload(`songs/${song.id}/hack.png`, png, { contentType: "image/png" });
    check("visitor cannot upload media", Boolean(vup.error), vup.error?.message ?? "upload accepted");
    if (!vup.error) created.files.artwork.push(`songs/${song.id}/hack.png`);
    const direct = await fetch(`${URL_}/storage/v1/object/public/audio/${audioPath}`);
    check("audio has no public URL", !direct.ok, `HTTP ${direct.status}`);
  }

  // 5. Publish: visible, playable
  {
    const pub = await admin.from("songs").update({ status: "published" }).eq("id", song.id).select("status, published_at").single();
    check("publish song (published_at stamped)", !pub.error && pub.data.published_at, pub.error?.message);
    const v = await visitor.from("songs").select("id, title").eq("id", song.id);
    check("visitor sees the published song", !v.error && v.data.length === 1, v.error?.message);
    const s = await visitor.storage.from("audio").createSignedUrl(audioPath, 60);
    check("visitor can sign the published song's audio", !s.error, s.error?.message);
    if (!s.error) {
      const res = await fetch(s.data.signedUrl);
      const bytes = (await res.arrayBuffer()).byteLength;
      check("signed audio URL streams the file", res.ok && bytes === wav().length, `HTTP ${res.status}, ${bytes} bytes, ${res.headers.get("content-type")}`);
    }
    const coverUrl = visitor.storage.from("artwork").getPublicUrl(coverPath).data.publicUrl;
    const res = await fetch(coverUrl);
    check("artwork is served from its public URL", res.ok, `HTTP ${res.status}`);
    const g = await visitor.from("song_genres").select("song_id").eq("song_id", song.id);
    check("visitor sees the published song's genres", !g.error && g.data.length === 2, g.error?.message);
  }

  // 6. Schedule and unpublish
  {
    const later = new Date(Date.now() + 7 * 864e5).toISOString();
    await admin.from("songs").update({ published_at: later }).eq("id", song.id);
    const v = await visitor.from("songs").select("id").eq("id", song.id);
    check("song scheduled for the future is hidden", !v.error && v.data.length === 0);
    await admin.from("songs").update({ status: "draft", published_at: null }).eq("id", song.id);
    const s = await visitor.storage.from("audio").createSignedUrl(audioPath, 60);
    check("unpublished song's audio can't be signed again", Boolean(s.error));
  }
} catch (e) {
  check("run completed", false, e.message);
} finally {
  // Cleanup: rows first (cascades join rows), then files.
  for (const id of created.songs.filter(Boolean)) await admin.from("songs").delete().eq("id", id);
  for (const id of created.albums) await admin.from("albums").delete().eq("id", id);
  for (const id of created.artists) await admin.from("artists").delete().eq("id", id);
  for (const [bucket, paths] of Object.entries(created.files)) if (paths.length) await admin.storage.from(bucket).remove(paths);
  const left = await admin.from("artists").select("id").like("slug", `verify-${run}%`);
  check("cleanup removed everything the run created", !left.error && left.data.length === 0);
}

console.log(failures ? `\n${failures} check(s) failed.` : "\nAll checks passed.");
process.exit(failures ? 1 : 0);
