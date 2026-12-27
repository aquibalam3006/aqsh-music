// Phase 3.3: upload a real song through the admin UI and verify file, metadata, artwork,
// playback URLs, failure handling, orphan prevention and storage permissions.
//
//   node docs/screens/phase-3.3/upload-test.mjs [baseUrl]     (default http://localhost:3123)
//
// Needs: the app running (`next start -p 3123`), ffmpeg on PATH (makes the real MP3, WAV and
// JPEG used here), and SUPABASE_URL / SUPABASE_PUBLISHABLE_KEY / SUPABASE_SECRET_KEY in .env.local.
// The browser acts only as a temporary admin; the secret key is used to create/delete that user
// and to read back what was stored. The test song is deleted at the end (through the UI): it
// is a test record, not part of the real library.
import { createClient } from "@supabase/supabase-js";
import { execFileSync, spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");
const BASE = (process.argv[2] ?? "http://localhost:3123").replace(/\/$/, "");
const SB_URL = process.env.SUPABASE_URL;
const PUB = process.env.SUPABASE_PUBLISHABLE_KEY ?? process.env.SUPABASE_ANON_KEY;
const SECRET = process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY;
const out = resolve("docs/screens/phase-3.3");
mkdirSync(out, { recursive: true });
const run = Date.now().toString(36);
const opts = { auth: { persistSession: false, autoRefreshToken: false } };
const service = createClient(SB_URL, SECRET, opts);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha = (buf) => createHash("sha256").update(buf).digest("hex");

let failures = 0;
const results = [];
const check = (name, ok, detail = "") => {
  if (!ok) failures++;
  results.push({ name, ok, detail: typeof detail === "string" ? detail : JSON.stringify(detail) });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail !== "" ? `  (${String(typeof detail === "string" ? detail : JSON.stringify(detail)).slice(0, 170)})` : ""}`);
};

// ---- real media made with ffmpeg ---------------------------------------------------------
const tmp = mkdtempSync(join(tmpdir(), "aqsh-upload-"));
const ff = (...a) => execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...a]);
const media = {
  mp3: join(tmp, "aqsh-test-tone.mp3"),
  wav: join(tmp, "aqsh-test-tone.wav"),
  jpg: join(tmp, "aqsh-test-cover.jpg"),
  fakeMp3: join(tmp, "not-really.mp3"), // text with an .mp3 name: the browser calls it audio/mpeg
  pngAsJpg: join(tmp, "png-named.jpg"), // a real PNG with a .jpg name: declared image/jpeg
};
// 6 s: A minor triad, fading out, 44.1 kHz stereo, 192 kbps, with ID3 tags.
ff("-f", "lavfi", "-i", "sine=frequency=220:duration=6", "-f", "lavfi", "-i", "sine=frequency=261.63:duration=6", "-f", "lavfi", "-i", "sine=frequency=329.63:duration=6",
  "-filter_complex", "amix=inputs=3,volume=0.6,afade=t=out:st=4:d=2", "-ar", "44100", "-ac", "2", "-b:a", "192k",
  "-metadata", "title=AQSH upload test", "-metadata", "artist=AQSH", media.mp3);
ff("-f", "lavfi", "-i", "sine=frequency=330:duration=3", "-ar", "44100", "-ac", "1", media.wav);
ff("-f", "lavfi", "-i", "gradients=s=1200x1200:c0=0xc99aa0:c1=0x19191c:x0=0:y0=0:x1=1200:y1=1200", "-frames:v", "1", "-q:v", "3", media.jpg);
writeFileSync(media.fakeMp3, "This is a text file pretending to be an MP3.\n".repeat(20));
ff("-f", "lavfi", "-i", "color=c=0xc99aa0:s=64x64", "-frames:v", "1", "-f", "image2", "-c:v", "png", media.pngAsJpg);
const mp3Bytes = readFileSync(media.mp3);
const jpgBytes = readFileSync(media.jpg);
const mp3Duration = Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", media.mp3]).toString().trim()) * 1000;

// ---- temporary admin ----------------------------------------------------------------------
const admin = { email: `upload-test-${run}@example.com`, password: randomBytes(18).toString("base64url") };
let adminId = null;

// ---- browser (CDP) ------------------------------------------------------------------------
const port = 9353;
const edge = spawn("C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", ["--headless=new", `--remote-debugging-port=${port}`,
  `--user-data-dir=${mkdtempSync(join(tmpdir(), "upload-edge-"))}`, "--no-first-run", "--hide-scrollbars", "--force-color-profile=srgb", "--autoplay-policy=no-user-gesture-required", "about:blank"]);
let target;
for (let i = 0; i < 50 && !target; i++) { await sleep(200); try { target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === "page"); } catch {} }
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r));
let mid = 0; const pending = new Map(); const pageErrors = [];
ws.addEventListener("message", (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); if (m.error) rej(new Error(JSON.stringify(m.error))); else res(m.result); return; }
  if (m.method === "Runtime.exceptionThrown") pageErrors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
});
const send = (method, params = {}) => new Promise((res, rej) => { const i = ++mid; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
const evaluate = async (fn, ...args) => {
  const r = await send("Runtime.evaluate", { expression: `(${fn})(...${JSON.stringify(args)})`, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 500));
  return r.result.value;
};
await send("Page.enable"); await send("Runtime.enable"); await send("DOM.enable");
await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
await send("Page.addScriptToEvaluateOnNewDocument", { source: `
window.__t = {
  panel(h) { return [...document.querySelectorAll(".admin-panel, dialog[open]")].find((p) => (p.querySelector("h2")?.textContent ?? "").trim().startsWith(h)) ?? null; },
  fill(sel, value, root) {
    const el = (root ?? document).querySelector(sel);
    if (!el) throw new Error("no field " + sel);
    const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value").set.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  },
  button(text, root) { return [...(root ?? document).querySelectorAll("button, a.admin-btn")].find((b) => b.textContent.trim() === text) ?? null; },
  msg(root) { const m = (root ?? document).querySelector(".admin-msg.ok, .admin-msg.error"); return m ? (m.classList.contains("error") ? "error: " : "ok: ") + m.textContent.trim() : ""; },
};` });
async function waitFor(fn, arg, timeout = 20000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    try { const v = await evaluate(fn, ...(arg === undefined ? [] : Array.isArray(arg) ? arg : [arg])); if (v) return v; } catch {}
    await sleep(120);
  }
  return null;
}
async function go(path) {
  await send("Page.navigate", { url: BASE + path });
  await waitFor(() => document.readyState === "complete" && !!window.__t);
  await waitFor(() => { return [...document.querySelectorAll("form, button, input, select, textarea")].every((el) => Object.keys(el).some((k) => k.startsWith("__reactFiber"))); }, undefined, 6000); // wait for hydration
  await sleep(200);
}
async function setFile(selector, file) {
  for (let attempt = 1; ; attempt++) {
    try {
      const { root } = await send("DOM.getDocument", { depth: 1 });
      const { nodeId } = await send("DOM.querySelector", { nodeId: root.nodeId, selector });
      if (!nodeId) throw new Error("no file input " + selector);
      await send("DOM.setFileInputFiles", { nodeId, files: [file] });
      return;
    } catch (e) { if (attempt >= 5) throw e; await sleep(300); }
  }
}
async function act(heading, button) {
  const before = await evaluate((h) => window.__t.msg(h ? window.__t.panel(h) : document), heading);
  for (let i = 0; i < 25; i++) {
    const r = await evaluate((h, b) => { const el = window.__t.button(b, (h ? window.__t.panel(h) : document) ?? undefined); if (!el || el.disabled) return false; el.click(); return true; }, heading, button);
    if (r) break;
    await sleep(200);
  }
  return (await waitFor((h, prev) => { const m = window.__t.msg(h ? window.__t.panel(h) : document); return m && m !== prev ? m : null; }, [heading, before])) ?? "(no message)";
}
const shot = async (name) => writeFileSync(join(out, `${name}.png`), Buffer.from((await send("Page.captureScreenshot", { format: "png" })).data, "base64"));
const audioPanelMessage = (prev) => waitFor((p) => { const m = window.__t.panel("Audio")?.querySelector(".admin-msg.ok, .admin-msg.error")?.textContent; return m && m !== p ? m : null; }, prev ?? "", 60000);
const folder = async (bucket, f) => ((await service.storage.from(bucket).list(f, { limit: 100 })).data ?? []).filter((o) => o.id !== null).map((o) => `${f}/${o.name}`);
const songRow = async (id) => (await service.from("songs").select("*").eq("id", id).maybeSingle()).data;
const sweep = (...a) => execFileSync("node", ["scripts/storage-sweep.mjs", ...a]).toString();

let artistId = null, songId = null;
try {
  const { data: u, error: ue } = await service.auth.admin.createUser({ email: admin.email, password: admin.password, email_confirm: true, app_metadata: { role: "admin" } });
  if (ue) throw ue;
  adminId = u.user.id;
  check("test media created with ffmpeg", mp3Bytes.length > 100000 && jpgBytes.length > 5000, `mp3 ${mp3Bytes.length} B, ${Math.round(mp3Duration)} ms; jpg ${jpgBytes.length} B`);

  // Sign in
  await go("/admin/login");
  await waitFor(() => !!document.querySelector("input[name=email]"));
  await evaluate((e, p) => { window.__t.fill("input[name=email]", e); window.__t.fill("input[name=password]", p); window.__t.button("Sign in").click(); }, admin.email, admin.password);
  check("admin signs in", !!(await waitFor(() => location.pathname === "/admin")));

  // Artist + song (metadata saved in the database)
  await go("/admin/artists");
  await waitFor(() => !!window.__t.panel("Add artist"));
  await evaluate((n) => { const p = window.__t.panel("Add artist"); window.__t.fill("input[name=name]", n, p); window.__t.button("Add artist", p).click(); }, `Upload Test Artist ${run}`);
  artistId = (await waitFor(() => (/^\/admin\/artists\/[0-9a-f-]{36}/.test(location.pathname) ? location.pathname : null)))?.split("/").pop() ?? null;
  await go("/admin/songs/new");
  await waitFor(() => !!document.querySelector("input[name=title]"));
  const title = `Upload Test ${run}`;
  await evaluate((t, a) => {
    window.__t.fill("input[name=title]", t);
    window.__t.fill("select[name=artistId]", a);
    window.__t.fill("input[name=releaseDate]", "2026-12-20");
    window.__t.fill("input[name=bpm]", "72");
    window.__t.fill("input[name=musicalKey]", "A minor");
    window.__t.fill("textarea[name=description]", "A six-second A minor chord used to test uploads.");
    document.querySelector("input[name=genres][value=ambient]")?.click();
    document.querySelector("input[name=moods]")?.click();
  }, title, artistId);
  await evaluate(() => window.__t.button("Create draft").click());
  songId = (await waitFor(() => (/^\/admin\/songs\/[0-9a-f-]{36}/.test(location.pathname) ? location.pathname : null)))?.split("/").pop() ?? null;
  check("song created (draft)", !!songId && (await songRow(songId))?.status === "draft");
  await waitFor(() => !!window.__t.panel("Audio"));

  // ===== Upload failures ===================================================================
  await setFile('input[type=file][accept="audio/*"]', media.fakeMp3);
  let m = await audioPanelMessage();
  check("fake MP3 (text with .mp3 name) is refused by the server's content check", /contents aren.t a recognised audio format/i.test(m ?? ""), m);
  check("…its uploaded bytes were removed from storage", (await folder("audio", `songs/${songId}`)).length === 0, await folder("audio", `songs/${songId}`));
  check("…and nothing was attached to the song", (await songRow(songId))?.audio_path === null);

  // ===== Real MP3 upload ===================================================================
  await setFile('input[type=file][accept="audio/*"]', media.mp3);
  m = await audioPanelMessage(m);
  check("MP3 upload succeeds", /Uploaded "aqsh-test-tone\.mp3"/.test(m ?? ""), m);
  await waitFor(() => !!document.querySelector(".admin audio"));
  let row = await songRow(songId);
  check("metadata: audio path in the song's folder", /^songs\/[0-9a-f-]{36}\/audio-[0-9a-z]+\.mp3$/.test(row?.audio_path ?? "") && row.audio_path.startsWith(`songs/${songId}/`), row?.audio_path);
  check("metadata: MIME type and exact byte size", row?.audio_mime_type === "audio/mpeg" && row.audio_size_bytes === mp3Bytes.length, `${row?.audio_mime_type} ${row?.audio_size_bytes} vs ${mp3Bytes.length}`);
  check("metadata: duration read from the file (±150 ms of ffprobe)", Math.abs((row?.duration_ms ?? 0) - mp3Duration) <= 150, `${row?.duration_ms} vs ${Math.round(mp3Duration)}`);
  check("metadata: form fields saved (date, BPM, key, description)", row?.release_date === "2026-12-20" && Number(row.bpm) === 72 && row.musical_key === "A minor" && /six-second/.test(row.description ?? ""));
  const info = await service.storage.from("audio").info(row.audio_path);
  check("file: stored in the private audio bucket with the right type and size", info.data?.contentType === "audio/mpeg" && info.data?.size === mp3Bytes.length, info.error?.message ?? `${info.data?.contentType} ${info.data?.size}`);
  const dl = await service.storage.from("audio").download(row.audio_path);
  check("file: stored bytes are identical to the uploaded MP3 (sha256)", !!dl.data && sha(Buffer.from(await dl.data.arrayBuffer())) === sha(mp3Bytes));
  check("only one audio object in the song's folder", (await folder("audio", `songs/${songId}`)).length === 1);
  const mp3Path = row.audio_path;

  // ===== Artwork ===========================================================================
  await setFile("input[name=artwork]", media.pngAsJpg);
  await waitFor(() => window.__t.button("Upload", window.__t.panel("Song artwork")) && !window.__t.button("Upload", window.__t.panel("Song artwork")).disabled);
  m = await act("Song artwork", "Upload");
  check("PNG renamed to .jpg is refused by the server's content check", /says it is image\/jpeg but its contents are image\/png/.test(m), m);
  check("…and nothing was stored", (await folder("artwork", `songs/${songId}`)).length === 0);
  await setFile("input[name=artwork]", media.jpg);
  await waitFor(() => /1200 × 1200/.test(window.__t.panel("Song artwork")?.innerText ?? ""));
  m = await act("Song artwork", "Upload");
  check("JPEG artwork upload succeeds", m.startsWith("ok"), m);
  row = await songRow(songId);
  check("artwork metadata: path and 1200×1200 dimensions", /^songs\/[0-9a-f-]{36}\/cover-[0-9a-z]+\.jpg$/.test(row?.artwork_path ?? "") && row.artwork_width === 1200 && row.artwork_height === 1200, `${row?.artwork_path} ${row?.artwork_width}×${row?.artwork_height}`);
  const artUrl = service.storage.from("artwork").getPublicUrl(row.artwork_path).data.publicUrl;
  const art = await fetch(artUrl);
  const artBytes = Buffer.from(await art.arrayBuffer());
  check("artwork file: public URL serves identical bytes as image/jpeg", art.ok && art.headers.get("content-type") === "image/jpeg" && sha(artBytes) === sha(jpgBytes), `${art.status} ${art.headers.get("content-type")}`);
  await shot("01-song-with-audio-and-artwork");

  // ===== Playback URLs =====================================================================
  const pb = (id, q = "") => fetch(`${BASE}/api/songs/${id}/playback${q}`, { redirect: "manual" });
  let r = await pb(songId);
  check("playback: draft song → 404 (no URL for unpublished audio)", r.status === 404 && r.headers.get("cache-control")?.includes("no-store"), `${r.status}`);
  r = await pb("not-a-uuid");
  check("playback: invalid id → 404", r.status === 404);
  const direct = await fetch(`${SB_URL}/storage/v1/object/public/audio/${mp3Path}`);
  check("audio has no public URL (private bucket)", direct.status >= 400, `HTTP ${direct.status}`);
  const anon = createClient(SB_URL, PUB, opts);
  const anonSign = await anon.storage.from("audio").createSignedUrl(mp3Path, 60);
  check("a visitor can't sign a draft song's audio directly", !!anonSign.error, anonSign.error?.message);

  m = await act("Publishing", "Publish now");
  check("publish song", m.startsWith("ok"), m);
  r = await pb(songId);
  const body = r.ok ? await r.json() : {};
  const ttl = (Date.parse(body.expiresAt) - Date.now()) / 1000;
  check("playback: published → signed URL, audio/mpeg, expires in ~1 h", r.status === 200 && body.mimeType === "audio/mpeg" && /\/object\/sign\/audio\//.test(body.url ?? "") && ttl > 3300 && ttl <= 3600, { status: r.status, ttl: Math.round(ttl) });
  check("playback response is never cached", r.headers.get("cache-control") === "private, no-store", r.headers.get("cache-control"));
  const stream = await fetch(body.url);
  check("signed URL streams identical MP3 bytes", stream.ok && sha(Buffer.from(await stream.arrayBuffer())) === sha(mp3Bytes), `${stream.status} ${stream.headers.get("content-type")}`);
  const ranged = await fetch(body.url, { headers: { Range: "bytes=1000-1999" } });
  check("signed URL supports range requests (seeking)", ranged.status === 206 && (await ranged.arrayBuffer()).byteLength === 1000, `${ranged.status}`);
  r = await pb(songId, "?redirect");
  check("playback ?redirect → 302 to the signed audio URL", r.status === 302 && /\/object\/sign\/audio\//.test(r.headers.get("location") ?? ""), `${r.status}`);
  const played = await evaluate(async (src) => {
    const a = new Audio(src);
    a.muted = true;
    try { await a.play(); } catch (e) { return "play failed: " + e.message; }
    await new Promise((res) => setTimeout(res, 800));
    const t = a.currentTime; a.pause();
    return { t, duration: a.duration };
  }, `${BASE}/api/songs/${songId}/playback?redirect`);
  check("browser plays the song from the playback URL", typeof played === "object" && played.t > 0.3 && Math.abs(played.duration * 1000 - mp3Duration) < 150, played);

  // ===== Library display ===================================================================
  await go(`/admin?q=${run}`);
  await waitFor(() => !!document.querySelector(".admin-table"));
  const libRow = await evaluate(() => document.querySelector(".admin-table tbody tr")?.innerText.replace(/\s+/g, " "));
  check("library lists the song with format, length, size and status", /Upload Test/.test(libRow ?? "") && /MP3 · 0:06/.test(libRow) && /MB/.test(libRow) && /Published/.test(libRow), libRow);
  await shot("02-library");

  // ===== Edit ==============================================================================
  await go(`/admin/songs/${songId}`);
  await waitFor(() => !!window.__t.panel("Details"));
  await evaluate((t) => window.__t.fill("input[name=title]", t), `${title} (edited)`);
  m = await act("Details", "Save details");
  check("edit metadata", m.startsWith("ok") && (await songRow(songId))?.title === `${title} (edited)`, m);

  // ===== Orphan prevention =================================================================
  // An upload abandoned after the file reached storage (tab closed before the confirm step).
  const orphan = `songs/${songId}/audio-${run}zz.wav`;
  await service.storage.from("audio").upload(orphan, readFileSync(media.wav), { contentType: "audio/wav" });
  const report = sweep("--min-age=0");
  check("sweep script reports the abandoned upload (dry run, nothing deleted)", report.includes(orphan) && (await folder("audio", `songs/${songId}`)).includes(orphan), report.split("\n")[0]);
  // Replacing the audio removes the replaced file and the leftover.
  await waitFor(() => !!window.__t.panel("Audio"));
  await setFile('input[type=file][accept="audio/*"]', media.wav);
  m = await audioPanelMessage();
  row = await songRow(songId);
  const left = await folder("audio", `songs/${songId}`);
  check("WAV replaces the MP3", /Uploaded "aqsh-test-tone\.wav"/.test(m ?? "") && row?.audio_mime_type === "audio/wav" && Math.abs(row.duration_ms - 3000) < 100, m);
  check("replaced MP3 and abandoned leftover are both gone; only the new WAV remains", left.length === 1 && left[0] === row.audio_path && !left.includes(mp3Path) && !left.includes(orphan), left);

  // ===== Storage permissions ===============================================================
  const adminSession = createClient(SB_URL, PUB, opts);
  await adminSession.auth.signInWithPassword(admin);
  const offPath = await adminSession.storage.from("audio").upload(`elsewhere/${run}.mp3`, mp3Bytes, { contentType: "audio/mpeg" });
  check("even an admin session can't upload outside the media layout", !!offPath.error, offPath.error?.message);
  const wrongBucketType = await adminSession.storage.from("audio").upload(`songs/${songId}/audio-${run}x.mp3`, readFileSync(media.jpg), { contentType: "image/jpeg" });
  check("audio bucket refuses an image content type", !!wrongBucketType.error, wrongBucketType.error?.message);
  const visitorUp = await anon.storage.from("audio").upload(`songs/${songId}/audio-${run}v.mp3`, mp3Bytes, { contentType: "audio/mpeg" });
  check("visitors can't upload", !!visitorUp.error, visitorUp.error?.message);
  await adminSession.auth.signOut({ scope: "local" }); // default is global: it would also end the browser's admin session

  // ===== Delete ============================================================================
  await go(`/admin/songs/${songId}`);
  for (let i = 0; i < 25 && !(await evaluate(() => { window.__t.button("Delete song…")?.click(); return !!document.querySelector("dialog[open]"); })); i++) await sleep(200);
  const slug = (await songRow(songId)).slug;
  await evaluate((s) => window.__t.fill("dialog[open] input[name=confirm]", s), slug);
  await evaluate(() => window.__t.button("Delete permanently", document.querySelector("dialog[open]")).click());
  check("delete song through the UI", !!(await waitFor(() => location.search.includes("deleted"))) && !(await songRow(songId)));
  check("song's audio and artwork folders are empty after delete", (await folder("audio", `songs/${songId}`)).length === 0 && (await folder("artwork", `songs/${songId}`)).length === 0);
  r = await pb(songId);
  check("playback for the deleted song → 404", r.status === 404);
  songId = null;
  check("no page errors", pageErrors.length === 0, pageErrors.join(" | "));
} catch (e) {
  check("test run completed without crashing", false, e.stack ?? e.message);
} finally {
  if (songId) {
    const s = await songRow(songId);
    await service.from("songs").delete().eq("id", songId);
    for (const b of ["audio", "artwork"]) { const f = await folder(b, `songs/${songId}`); if (f.length) await service.storage.from(b).remove(f); }
    void s;
  }
  if (artistId) {
    const a = (await service.from("artists").select("image_path").eq("id", artistId).maybeSingle()).data;
    await service.from("artists").delete().eq("id", artistId);
    if (a?.image_path) await service.storage.from("artwork").remove([a.image_path]);
  }
  if (adminId) await service.auth.admin.deleteUser(adminId);
  const finalSweep = sweep("--min-age=0");
  check("cleanup: no orphaned media anywhere", finalSweep.includes("No orphaned media"), finalSweep.trim().split("\n").join(" / "));
  ws.close();
  edge.kill();
  writeFileSync(join(out, "upload-results.json"), JSON.stringify({ run, base: BASE, failures, results }, null, 2));
  console.log(failures ? `\n${failures} check(s) failed.` : "\nAll checks passed.");
  process.exit(failures ? 1 : 0);
}
