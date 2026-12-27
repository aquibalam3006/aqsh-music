// Phase 3.5: the player against the real music library: loading, real playback, metadata,
// state across navigation and reloads, no autoplay, loading errors, deleted/unpublished songs.
//
//   node docs/screens/phase-3.5/playback-test.mjs [baseUrl]     (default http://localhost:3123)
//
// Needs: the app running (`next start -p 3123`), ffmpeg/ffprobe on PATH, and SUPABASE_URL /
// SUPABASE_SECRET_KEY in .env.local. Creates two artists, an album with a cover, four published
// songs with real MP3s (plus one draft with audio that must stay hidden), drives the public site
// in headless Edge with real input, then deletes every record and file it made.
//
// Edge runs with --autoplay-policy=no-user-gesture-required: the browser would allow autoplay,
// so "never plays by itself" is the player's own rule being tested, not the browser's.
import { createClient } from "@supabase/supabase-js";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");
const BASE = (process.argv[2] ?? "http://localhost:3123").replace(/\/$/, "");
const service = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const out = resolve("docs/screens/phase-3.5");
mkdirSync(out, { recursive: true });
const run = Date.now().toString(36);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let failures = 0;
const results = [];
let section = "";
const check = (name, ok, detail = "") => {
  if (!ok) failures++;
  const d = typeof detail === "string" ? detail : JSON.stringify(detail);
  results.push({ section, name, ok: !!ok, detail: d });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${d ? `  (${d.slice(0, 180)})` : ""}`);
};
const heading = (t) => { section = t; console.log(`\n== ${t}`); };

// ---- real media -------------------------------------------------------------------------------
const tmp = mkdtempSync(join(tmpdir(), "aqsh-playback-"));
const ff = (...a) => execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...a]);
const probe = (f) => Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f]).toString().trim());
// Published oldest → newest, so the player's queue (newest first) is D, C, B, A.
const specs = [
  { key: "A", freq: 196, secs: 12, art: "album" },      // inherits the album's cover
  { key: "B", freq: 247, secs: 8, featuring: true },     // credited with a featured artist, own cover
  { key: "C", freq: 294, secs: 10 },                     // no artwork at all
  { key: "D", freq: 392, secs: 14, art: "own" },         // its own cover
  { key: "E", freq: 523, secs: 6, draft: true },         // has audio but stays a draft: never listed
];
for (const s of specs) {
  s.title = `Playback ${s.key} ${run}`;
  s.file = join(tmp, `tone-${s.key}.mp3`);
  ff("-f", "lavfi", "-i", `sine=frequency=${s.freq}:duration=${s.secs}`, "-ar", "44100", "-ac", "2", "-b:a", "128k", s.file);
  s.duration = probe(s.file);
}
specs.find((s) => s.key === "B").art = "own";
const cover = (name, c0) => { const f = join(tmp, name); ff("-f", "lavfi", "-i", `gradients=s=600x600:c0=${c0}:c1=0x19191c`, "-frames:v", "1", "-q:v", "3", f); return f; };
const covers = { album: cover("album.jpg", "0xb98aa0"), B: cover("b.jpg", "0x8a6274"), D: cover("d.jpg", "0xd9a9bd") };

// ---- browser (CDP) ----------------------------------------------------------------------------
const port = 9400 + Math.floor(Math.random() * 500); // a fresh port: a just-closed Edge can hold the last one briefly
const edge = spawn("C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", ["--headless=new", `--remote-debugging-port=${port}`,
  `--user-data-dir=${mkdtempSync(join(tmpdir(), "playback-edge-"))}`, "--no-first-run", "--hide-scrollbars", "--force-color-profile=srgb",
  "--mute-audio", "--autoplay-policy=no-user-gesture-required", "about:blank"]);
let target;
for (let i = 0; i < 80 && !target; i++) { await sleep(200); try { target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === "page"); } catch {} }
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r));
let mid = 0; const pending = new Map(); const pageErrors = []; const consoleErrors = []; const requests = []; const documents = [];
ws.addEventListener("message", (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); if (m.error) rej(new Error(JSON.stringify(m.error))); else res(m.result); return; }
  if (m.method === "Runtime.exceptionThrown") pageErrors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
  if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") consoleErrors.push(m.params.args.map((a) => a.value ?? a.description).join(" "));
  if (m.method === "Network.requestWillBeSent") {
    requests.push(m.params.request.url);
    if (m.params.type === "Document") documents.push(m.params.request.url);
  }
});
const send = (method, params = {}) => new Promise((res, rej) => { const i = ++mid; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
const evaluate = async (fn, ...args) => {
  const r = await send("Runtime.evaluate", { expression: `(${fn})(...${JSON.stringify(args)})`, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 500));
  return r.result.value;
};
async function waitFor(fn, arg, timeout = 15000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    try { const v = await evaluate(fn, ...(arg === undefined ? [] : Array.isArray(arg) ? arg : [arg])); if (v) return v; } catch {}
    await sleep(100);
  }
  return null;
}
await send("Page.enable"); await send("Runtime.enable"); await send("Network.enable");
const viewport = (width, height, mobile = false) => send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: mobile ? 2 : 1, mobile });
async function go(path) {
  await send("Page.navigate", { url: BASE + path });
  await waitFor(() => document.readyState === "complete");
  await sleep(300);
}
const shot = async (name) => writeFileSync(join(out, `${name}.png`), Buffer.from((await send("Page.captureScreenshot", { format: "png" })).data, "base64"));

const S = () => {
  const a = document.querySelector("audio");
  const p = document.querySelector(".player");
  const vis = (el) => !!el && el.getClientRects().length > 0;
  const btn = (label) => [...document.querySelectorAll(".player .player-icon")].find((b) => vis(b) && (b.getAttribute("aria-label") === label || b.getAttribute("aria-label")?.startsWith(label + ":")));
  const seek = [...document.querySelectorAll(".player-seek")].find(vis);
  const img = p?.querySelector(".player-now .player-art img");
  return {
    exists: !!p, path: location.pathname,
    title: p?.querySelector(".player-title")?.textContent.trim(),
    artist: p?.querySelector(".player-artist")?.textContent.trim(),
    art: img ? (img.src.includes("/_next/image?") ? new URL(img.src).searchParams.get("url") : img.src) : null, artLoaded: img ? img.complete && img.naturalWidth > 0 : null,
    state: p?.dataset.state, paused: a?.paused, time: a?.currentTime ?? 0, src: a?.getAttribute("src") ?? "", probe: a?.__probe ?? null,
    elapsedText: seek?.previousElementSibling?.textContent, durationText: seek?.nextElementSibling?.textContent,
    playLabel: (btn("Play") ?? btn("Pause"))?.getAttribute("aria-label"),
    nextDisabled: btn("Next")?.disabled,
    shuffle: btn("Shuffle")?.getAttribute("aria-pressed"), repeat: btn("Repeat")?.getAttribute("aria-label"),
    queue: [...document.querySelectorAll(".player-queue-item")].map((li) => ({ title: li.querySelector(".player-queue-title")?.textContent, current: li.hasAttribute("aria-current"), gone: li.hasAttribute("data-unavailable"), disabled: li.querySelector(".player-queue-play")?.disabled })),
    error: p?.querySelector(".player-error")?.textContent ?? null,
    media: navigator.mediaSession?.metadata ? { title: navigator.mediaSession.metadata.title, artist: navigator.mediaSession.metadata.artist, art: navigator.mediaSession.metadata.artwork[0]?.src ?? null } : null,
    h1: document.querySelector("main h1")?.textContent ?? null,
  };
};
const state = () => evaluate(S);
async function click(selector, { label, text, at } = {}) {
  const box = await evaluate((sel, lab, txt) => {
    const el = [...document.querySelectorAll(sel)].find((e) => e.getClientRects().length > 0
      && (!lab || e.getAttribute("aria-label") === lab || e.getAttribute("aria-label")?.startsWith(lab + ":"))
      && (!txt || e.textContent.includes(txt)));
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.left, y: r.top, w: r.width, h: r.height };
  }, selector, label ?? null, text ?? null);
  if (!box) throw new Error(`nothing to click: ${selector} ${label ?? text ?? ""}`);
  const x = box.x + (at ?? 0.5) * box.w, y = box.y + box.h / 2;
  for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: type === "mouseMoved" ? 0 : 1 });
  await sleep(150);
}
async function tap(selector, { label, text } = {}) {
  const box = await evaluate((sel, lab, txt) => {
    const el = [...document.querySelectorAll(sel)].find((e) => e.getClientRects().length > 0 && (!lab || e.getAttribute("aria-label") === lab) && (!txt || e.textContent.includes(txt)));
    const r = el?.getBoundingClientRect();
    return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;
  }, selector, label ?? null, text ?? null);
  if (!box) throw new Error(`nothing to tap: ${selector} ${label ?? text ?? ""}`);
  await send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [box] });
  await send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await sleep(250);
}
const playing = (title, timeout = 15000) => waitFor((t) => { const a = document.querySelector("audio"); return !a.paused && a.currentTime > 0.3 && document.querySelector(".player-title")?.textContent.includes(t); }, title, timeout);
const near = (a, b, tol) => Math.abs(a - b) <= tol;
const playbackRequests = () => requests.filter((u) => u.includes("/playback")).length;
const queueTitles = (s) => s.queue.map((q) => q.title);

const made = { artists: [], album: null, songs: [] };
const T = Object.fromEntries(specs.map((s) => [s.key, s]));
try {
  // ===== Library in Supabase =================================================================
  heading("Setup: real library");
  const mkArtist = async (name) => { const { data, error } = await service.from("artists").insert({ slug: `${name.toLowerCase().replace(/\W+/g, "-")}-${run}`, name: `${name} ${run}` }).select().single(); if (error) throw error; made.artists.push(data.id); return data; };
  const artist = await mkArtist("Playback Artist");
  const guest = await mkArtist("Guest Voice");
  const { data: album, error: albErr } = await service.from("albums").insert({ slug: `playback-album-${run}`, title: `Playback Album ${run}`, artist_id: artist.id }).select().single();
  if (albErr) throw albErr;
  made.album = album.id;
  const albumCover = `albums/${album.id}/cover-${run}.jpg`;
  if ((await service.storage.from("artwork").upload(albumCover, readFileSync(covers.album), { contentType: "image/jpeg" })).error) throw new Error("album cover upload");
  await service.from("albums").update({ artwork_path: albumCover, artwork_width: 600, artwork_height: 600, status: "published", published_at: null }).eq("id", album.id);
  T.A.coverUrl = service.storage.from("artwork").getPublicUrl(albumCover).data.publicUrl;

  for (const s of specs) {
    const { data: song, error } = await service.from("songs").insert({ slug: `playback-${s.key.toLowerCase()}-${run}`, title: s.title, artist_id: artist.id, album_id: s.art === "album" ? album.id : null }).select().single();
    if (error) throw error;
    made.songs.push(song.id);
    s.id = song.id;
    const path = `songs/${song.id}/audio-${run}.mp3`;
    const bytes = readFileSync(s.file);
    if ((await service.storage.from("audio").upload(path, bytes, { contentType: "audio/mpeg" })).error) throw new Error("audio upload " + s.key);
    const patch = { audio_path: path, audio_mime_type: "audio/mpeg", audio_size_bytes: bytes.length, duration_ms: Math.round(s.duration * 1000) };
    if (s.art === "own") {
      const cpath = `songs/${song.id}/cover-${run}.jpg`;
      if ((await service.storage.from("artwork").upload(cpath, readFileSync(covers[s.key]), { contentType: "image/jpeg" })).error) throw new Error("cover upload");
      Object.assign(patch, { artwork_path: cpath, artwork_width: 600, artwork_height: 600 });
      s.coverUrl = service.storage.from("artwork").getPublicUrl(cpath).data.publicUrl;
    }
    if ((await service.from("songs").update(patch).eq("id", song.id)).error) throw new Error("patch " + s.key);
    if (s.featuring) await service.from("song_artists").insert({ song_id: song.id, artist_id: guest.id, role: "featured", position: 0 });
    if (!s.draft) {
      if ((await service.from("songs").update({ status: "published", published_at: null }).eq("id", song.id)).error) throw new Error("publish " + s.key);
      await sleep(1100);
    }
  }
  const { A, B, C, D, E } = T;
  T.B.credit = `${artist.name} feat. ${guest.name}`;
  check("library created: 4 published songs with real MP3s, 1 draft with audio, album cover, featured credit", made.songs.length === 5, specs.map((s) => `${s.key} ${s.duration.toFixed(1)}s${s.draft ? " draft" : ""}`).join(", "));
  await sleep(3500); // local clock runs a few seconds ahead of the database

  // ===== 1. Loading from the database + 10. no autoplay ====================================
  heading("Loading from the database; no autoplay");
  await viewport(1440, 900);
  await go("/");
  await waitFor(() => { const b = document.querySelector(".player .player-icon"); return !!b && Object.keys(b).some((k) => k.startsWith("__reactProps")) && document.querySelector(".player").getAnimations().length === 0; }); // hydrated, slide-in done
  await click(".player-icon", { label: "Queue" });
  let s = await state();
  const { data: dbOrder } = await service.from("songs").select("title").eq("status", "published").not("audio_path", "is", null).order("published_at", { ascending: false });
  check("queue = the published songs with audio, newest first, as in the database", queueTitles(s).join("|") === [D, C, B, A].map((x) => x.title).join("|") && dbOrder.map((r) => r.title).join("|") === queueTitles(s).join("|"), queueTitles(s));
  check("the draft song (with audio) is not in the queue", !queueTitles(s).includes(E.title));
  check("a draft's audio can't be fetched through the playback route either", (await fetch(`${BASE}/api/songs/${E.id}/playback`)).status === 404);
  await click(".player-panel .edge-link", { text: "Close" });
  await sleep(4000);
  s = await state();
  check("no autoplay: still paused 4 s after load, though the browser would allow it", s.paused && s.state === "paused" && s.playLabel === "Play");
  check("no autoplay: no audio requested before the visitor presses play", s.src === "" && playbackRequests() === 0, `${playbackRequests()} playback requests`);
  await shot("01-loaded-paused");

  // ===== 2. Real audio + 3. metadata ========================================================
  heading("Real audio; artwork and metadata follow the song");
  check("first song: title, artist, its own cover, duration from the database", s.title === D.title && s.artist === artist.name && s.art === D.coverUrl && s.durationText === "0:14", s);
  await click(".player-icon", { label: "Play" });
  check("Play streams the uploaded MP3", !!(await playing(D.title)));
  check("…through the playback route to a signed Storage URL", requests.some((u) => u.includes(`/storage/v1/object/sign/audio/songs/${D.id}/`)));
  const realDur = await evaluate(() => document.querySelector("audio").duration);
  check("…the decoded duration matches the file", near(realDur, D.duration, 0.1), `${realDur} vs ${D.duration}`);
  await evaluate(() => { document.querySelector("audio").__probe = "same-element"; });

  await click(".player-icon", { label: "Next" });
  check("Next → C plays", !!(await playing(C.title)));
  s = await state();
  check("C: no artwork → placeholder; metadata updated", s.art === null && s.artist === artist.name && s.durationText === "0:10" && s.media?.title === C.title && s.media.art === null, s);
  await click(".player-icon", { label: "Next" });
  check("Next → B plays", !!(await playing(B.title)));
  s = await state();
  await waitFor(() => document.querySelector(".player-now .player-art img")?.complete);
  s = await state();
  check("B: own cover and the featured artist credit", s.art === B.coverUrl && s.artLoaded && s.artist === B.credit, `${s.artist} | ${s.art}`);
  check("B: media session (lock screen / media keys) updated", s.media?.title === B.title && s.media.artist === B.credit && s.media.art === B.coverUrl);
  await click(".player-icon", { label: "Next" });
  check("Next → A plays", !!(await playing(A.title)));
  await waitFor(() => document.querySelector(".player-now .player-art img")?.complete);
  s = await state();
  check("A: no cover of its own → the album's cover", s.art === T.A.coverUrl && s.artLoaded, s.art);
  await click(".player-icon", { label: "Previous" });
  check("Previous → B again", !!(await playing(B.title)));
  await shot("02-playing-featured");

  // ===== 4. + 11. State across navigation ===================================================
  heading("Navigation keeps playback");
  const docsBefore = documents.length;
  const reqBefore = playbackRequests();
  let t0 = (await state()).time;
  await click("nav[aria-label=Main] a", { text: "Work" });
  await waitFor(() => location.pathname === "/work" && document.querySelector("main h1")?.textContent === "The music");
  await sleep(1200);
  s = await state();
  check("client navigation to /work: the page changes", s.path === "/work" && s.h1 === "The music", s.path);
  check("…music keeps playing on the same audio element, without restarting", !s.paused && s.probe === "same-element" && s.title === B.title && s.time > t0, `${t0.toFixed(2)} → ${s.time.toFixed(2)}`);
  check("…no page reload and no new audio request", documents.length === docsBefore && playbackRequests() === reqBefore);
  check("a missing page answers with HTTP 404 status", (await fetch(`${BASE}/nowhere`)).status === 404);
  await shot("03-playing-on-404");
  t0 = s.time;
  await click("nav[aria-label=Main] a", { text: "About" });
  await waitFor(() => location.pathname === "/about");
  await click("main a", { text: "Back to home" });
  await waitFor(() => location.pathname === "/" && !!document.querySelector("[aria-label='Selected work']"));
  await sleep(600);
  s = await state();
  check("About → back to home: still playing, hero rendered", !s.paused && s.probe === "same-element" && s.time > t0 && s.path === "/");
  await evaluate(() => history.back());
  await waitFor(() => location.pathname === "/about");
  await evaluate(() => history.back());
  await waitFor(() => location.pathname === "/work");
  await sleep(500);
  s = await state();
  check("browser back twice (/about, /work): still playing", !s.paused && s.probe === "same-element" && s.path === "/work");
  check("…still no reload during all of it", documents.length === docsBefore, `${documents.length - docsBefore} document loads`);
  await click("nav[aria-label=Main] a", { text: "Home" });
  await waitFor(() => location.pathname === "/");
  // Paused state also survives navigation.
  await click(".player-icon", { label: "Pause" });
  await click("nav[aria-label=Main] a", { text: "Work" });
  await waitFor(() => location.pathname === "/work");
  await sleep(800);
  s = await state();
  check("paused stays paused across navigation (no autoplay on route change)", s.paused && s.playLabel === "Play" && s.title === B.title);
  await click("nav[aria-label=Main] a", { text: "Home" });
  await waitFor(() => location.pathname === "/");

  // Reload: song, position and modes come back, paused.
  heading("Reload restores the session, paused");
  await click(".player-icon", { label: "Play" });
  await playing(B.title);
  await evaluate(() => { document.querySelector("audio").currentTime = 4.2; });
  await sleep(300);
  await click(".player-icon", { label: "Pause" });
  await click(".player-modes .player-icon", { label: "Repeat" }); // → all
  const savedAt = (await state()).time;
  const reqBeforeReload = playbackRequests();
  await go("/");
  await waitFor(() => { const b = document.querySelector(".player .player-icon"); return !!b && Object.keys(b).some((k) => k.startsWith("__reactProps")) && document.querySelector(".player").getAnimations().length === 0; }); // hydrated, slide-in done
  await sleep(2500);
  s = await state();
  check("after reload: same song, shown paused", s.title === B.title && s.paused && s.state === "paused" && s.artist === B.credit, s.title);
  check("…position shown where it was left", s.elapsedText === `0:0${Math.floor(savedAt)}`, `${s.elapsedText} (left at ${savedAt.toFixed(2)})`);
  check("…repeat mode restored", s.repeat === "Repeat: all", s.repeat);
  check("…and still nothing played or fetched by itself", playbackRequests() === reqBeforeReload && s.src === "");
  await click(".player-icon", { label: "Play" });
  await playing(B.title);
  s = await state();
  check("Play resumes from the saved position", s.time >= savedAt - 0.3 && s.time < savedAt + 2, `${s.time.toFixed(2)} vs ${savedAt.toFixed(2)}`);
  await click(".player-modes .player-icon", { label: "Repeat" }); // all → one
  await click(".player-modes .player-icon", { label: "Repeat" }); // one → off

  // ===== 8. Loading errors ==================================================================
  heading("Audio loading errors");
  // Storage unreachable (the signed audio URL fails) while the playback route still answers.
  await send("Network.setBlockedURLs", { urls: ["*storage/v1/object/sign/audio/*"] });
  await click(".player-icon", { label: "Next" }); // → A
  let err = await waitFor(() => document.querySelector(".player-error")?.textContent, undefined, 20000);
  s = await state();
  check("storage blocked: a clear loading message, player paused", /couldn't be loaded/i.test(err ?? "") && s.title === A.title && s.playLabel === "Play" && s.state === "paused", err);
  check("…it retried once with a fresh URL before giving up", requests.filter((u) => u.includes(`/api/songs/${A.id}/playback?redirect`)).length >= 2);
  check("…the song is not marked unavailable (it still exists)", !s.queue.length || !s.queue.find((q) => q.title === A.title)?.gone);
  await send("Network.setBlockedURLs", { urls: [] });
  await click(".player-icon", { label: "Play" });
  check("storage back: Play retries and plays", !!(await playing(A.title)) && !(await state()).error);
  await shot("04-recovered");

  // Fully offline.
  await click(".player-icon", { label: "Pause" });
  await send("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await click(".player-icon", { label: "Previous" }); // > 3 s in? restart; else previous: either way a fresh load is needed
  await click(".player-icon", { label: "Previous" });
  err = await waitFor(() => document.querySelector(".player-error")?.textContent, undefined, 20000);
  check("offline: says the music server can't be reached", /check your connection/i.test(err ?? ""), err);
  await send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await click(".player-icon", { label: "Play" });
  const back = await waitFor(() => { const a = document.querySelector("audio"); return !a.paused && a.currentTime > 0.3 ? document.querySelector(".player-title").textContent : null; });
  check("online again: Play plays", !!back && !(await state()).error, back);
  await click(".player-icon", { label: "Pause" });

  // ===== 9. Deleted and unpublished songs ===================================================
  heading("Deleted and unpublished songs");
  // Start from D (top of the queue), playing.
  await click(".player-icon", { label: "Queue" });
  await click(".player-queue-play", { text: D.title });
  await playing(D.title);
  // C is deleted in the CMS while it waits in the visitor's queue.
  await service.from("songs").delete().eq("id", C.id);
  await service.storage.from("audio").remove([`songs/${C.id}/audio-${run}.mp3`]);
  await click(".player-icon", { label: "Next" }); // → C, which is gone
  err = await waitFor((t) => document.querySelector(".player-title")?.textContent.includes(t) && document.querySelector(".player-error")?.textContent, C.title, 15000);
  s = await state();
  check("deleted song: \"no longer available\" is shown", /no longer available/.test(err ?? ""), err);
  check("…and marked in the queue: struck through, not clickable", !!s.queue.find((q) => q.title === C.title && q.gone && q.disabled));
  await shot("05-deleted-song");
  check("…then the player moves on to the next song by itself", !!(await playing(B.title, 8000)));
  await click(".player-icon", { label: "Previous" });
  check("Previous skips the deleted song (B → D)", !!(await playing(D.title)));
  await click(".player-icon", { label: "Next" });
  check("Next skips it too (D → B)", !!(await playing(B.title)));

  // A is unpublished while queued; B reaches its end and auto-advances into it.
  await service.from("songs").update({ status: "draft", published_at: null }).eq("id", A.id);
  await evaluate(() => { const a = document.querySelector("audio"); a.currentTime = a.duration - 0.8; });
  err = await waitFor((t) => document.querySelector(".player-title")?.textContent.includes(t) && document.querySelector(".player-error")?.textContent, A.title, 15000);
  check("unpublished song reached by auto-advance: \"no longer available\"", /no longer available/.test(err ?? ""), err);
  const settled = await waitFor((t) => { const a = document.querySelector("audio"); return a.paused && document.querySelector(".player-title")?.textContent.includes(t) && !document.querySelector(".player-error"); }, D.title, 8000);
  s = await state();
  check("…it was the last song (repeat off): back to the first available song, paused", !!settled && s.playLabel === "Play", s.title);
  check("…Next knows only D and B remain (still enabled at D)", s.nextDisabled === false);
  await click(".player-icon", { label: "Queue" }).catch(() => {});
  s = await state();
  if (!s.queue.length) { await click(".player-icon", { label: "Queue" }); s = await state(); }
  check("queue shows both missing songs as unavailable", s.queue.filter((q) => q.gone).map((q) => q.title).sort().join("|") === [A.title, C.title].sort().join("|"), s.queue);
  // Repeat all with two available songs: B → (A, C skipped) → D.
  await click(".player-modes .player-icon", { label: "Repeat" });
  await click(".player-queue-play", { text: B.title });
  await playing(B.title);
  await evaluate(() => { const a = document.querySelector("audio"); a.currentTime = a.duration - 0.8; });
  check("repeat all wraps around past the unavailable songs (B → D)", !!(await playing(D.title, 10000)));
  await click(".player-modes .player-icon", { label: "Repeat" });
  await click(".player-modes .player-icon", { label: "Repeat" });
  await click(".player-icon", { label: "Pause" });
  // After a reload the queue is rebuilt from the database: the missing songs are simply gone.
  await go("/");
  await waitFor(() => { const b = document.querySelector(".player .player-icon"); return !!b && Object.keys(b).some((k) => k.startsWith("__reactProps")) && document.querySelector(".player").getAnimations().length === 0; }); // hydrated, slide-in done
  await click(".player-icon", { label: "Queue" });
  s = await state();
  check("reload: the queue now holds only D and B", queueTitles(s).join("|") === [D.title, B.title].join("|"), queueTitles(s));
  await click(".player-panel .edge-link", { text: "Close" });

  // ===== 12. Responsive: mobile navigation and controls =====================================
  heading("Mobile");
  await viewport(390, 844, true);
  await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  await go("/");
  await waitFor(() => { const b = document.querySelector(".player .player-icon"); return !!b && Object.keys(b).some((k) => k.startsWith("__reactProps")) && document.querySelector(".player").getAnimations().length === 0; }); // hydrated, slide-in done
  await sleep(1500);
  s = await state();
  check("mobile: loads paused (no autoplay)", s.paused && s.src === "");
  await tap(".player-icon", { label: "Play" });
  const mobileTitle = (await state()).title;
  check("mobile: tap Play plays", !!(await playing(mobileTitle)));
  await evaluate(() => { document.querySelector("audio").__probe = "mobile"; });
  await tap("nav[aria-label=Main] a", { text: "Work" });
  await waitFor(() => location.pathname === "/work");
  await sleep(800);
  s = await state();
  check("mobile: navigating keeps playing", !s.paused && s.probe === "mobile" && s.path === "/work");
  const geo = await evaluate(() => { const p = document.querySelector(".player").getBoundingClientRect(); const link = [...document.querySelectorAll("main a")].find((a) => a.textContent.includes("Back"))?.getBoundingClientRect(); return { top: p.top, linkBottom: link?.bottom ?? 0, overflow: document.documentElement.scrollWidth > innerWidth }; });
  check("mobile: the 404 page sits clear of the player, no sideways scroll", geo.linkBottom < geo.top && !geo.overflow, geo);
  await shot("06-mobile-404-playing");
  await tap(".player-now");
  await tap(".player-panel-modes .player-icon", { label: "Shuffle" });
  s = await state();
  check("mobile: shuffle from the panel while on another page", s.shuffle === "true" && !s.paused);
  await tap(".player-icon", { label: "Next" });
  const nextTitle = (await state()).title;
  check("mobile: Next plays the other song", nextTitle !== mobileTitle && !!(await playing(nextTitle)));
  await tap(".player-icon", { label: "Pause" });
  check("mobile: Pause", (await state()).paused);

  heading("Overall");
  check("no page errors", pageErrors.length === 0, pageErrors);
  // Expected: the blocked and offline loads log network errors in the console; nothing else may.
  const unexpected = consoleErrors.filter((e) => !/ERR_BLOCKED_BY_CLIENT|ERR_INTERNET_DISCONNECTED|Failed to load resource|404/.test(e));
  check("no unexpected console errors", unexpected.length === 0, unexpected);
} catch (e) {
  check("test ran to completion", false, String(e?.stack ?? e));
} finally {
  heading("Cleanup");
  for (const id of made.songs) {
    await service.from("songs").delete().eq("id", id);
    for (const bucket of ["audio", "artwork"]) {
      const { data } = await service.storage.from(bucket).list(`songs/${id}`);
      const files = (data ?? []).filter((o) => o.id !== null).map((o) => `songs/${id}/${o.name}`);
      if (files.length) await service.storage.from(bucket).remove(files);
    }
  }
  if (made.album) {
    const { data } = await service.storage.from("artwork").list(`albums/${made.album}`);
    const files = (data ?? []).filter((o) => o.id !== null).map((o) => `albums/${made.album}/${o.name}`);
    if (files.length) await service.storage.from("artwork").remove(files);
    await service.from("albums").delete().eq("id", made.album);
  }
  for (const id of made.artists) await service.from("artists").delete().eq("id", id);
  const rows = ((await service.from("songs").select("id").like("slug", `%-${run}`)).data ?? []).length
    + ((await service.from("artists").select("id").like("slug", `%-${run}`)).data ?? []).length
    + ((await service.from("albums").select("id").like("slug", `%-${run}`)).data ?? []).length;
  check("test records and files removed", rows === 0, `${rows} rows left`);
  writeFileSync(join(out, "playback-results.json"), JSON.stringify({ base: BASE, ranAt: new Date().toISOString(), failures, results }, null, 2));
  console.log(`\n${results.length - failures}/${results.length} passed`);
  ws.close();
  edge.kill();
  process.exit(failures ? 1 : 0);
}
