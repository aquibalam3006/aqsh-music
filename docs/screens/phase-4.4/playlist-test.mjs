// Phase 4.4: personal playlists, end to end against the real Supabase project.
//
//   node docs/screens/phase-4.4/playlist-test.mjs
//
// Needs `next build` done, ffmpeg on PATH, internet access (the official Spotify and YouTube
// players load from their sites), and SUPABASE_URL / SUPABASE_PUBLISHABLE_KEY /
// SUPABASE_SECRET_KEY in .env.local. The script starts its own `next start` on :3124, pointed
// at stand-in Spotify/YouTube *search* servers (as in the Phase 4.3 test), because no API keys
// are configured yet. The stand-ins answer with real Spotify and YouTube ids, so adding them to a
// playlist goes through the real Discover page, and playing them uses the real official players.
//
// Creates real published songs (MP3s made with ffmpeg) and two listeners (alice, bob; no email
// is sent). Alice, in headless Edge with the browser's normal autoplay rules: creates, renames
// and deletes playlists; adds uploads (from Discover and from saved songs) and Spotify/YouTube
// references (from Discover); removes and reorders (buttons and drag, saved with "Save order");
// checks it all persists after a browser restart; plays single songs, the playlist in sequence
// across the site player and the official embeds, and shuffled. Bob checks that nobody can read
// or change another listener's playlists (API and the site's own actions). Everything is deleted.
import { createClient } from "@supabase/supabase-js";
import { execFileSync, spawn } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");
const BASE = "http://localhost:3124";
const SB_URL = process.env.SUPABASE_URL;
const PUB = process.env.SUPABASE_PUBLISHABLE_KEY ?? process.env.SUPABASE_ANON_KEY;
const opts = { auth: { persistSession: false, autoRefreshToken: false } };
const service = createClient(SB_URL, process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY, opts);
const out = resolve("docs/screens/phase-4.4");
mkdirSync(out, { recursive: true });
const run = Date.now().toString(36);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let failures = 0;
const results = [];
let section = "";
const notes = [];
const check = (name, ok, detail = "") => {
  if (!ok) failures++;
  const d = typeof detail === "string" ? detail : JSON.stringify(detail);
  results.push({ section, name, ok: !!ok, detail: d });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${d ? `  (${d.slice(0, 260)})` : ""}`);
};
const heading = (t) => { section = t; console.log(`\n== ${t}`); };

// ---- real ids the stand-ins hand out -----------------------------------------------------------
// Spotify: "Cut To The Feeling" (the track Spotify's own Web API docs use). YouTube: "Me at the zoo" (19 s, embeddable).
const SP_ID = "11dFghVXANMlKmJXsNCbNl";
const YT_ID = "jNQXAC9IVRw";
const SP_ART = "https://i.scdn.co/image/ab67616d0000b273stand1n";
const YT_ART = `https://i.ytimg.com/vi/${YT_ID}/hqdefault.jpg`;

// ---- stand-in Spotify + YouTube search ---------------------------------------------------------
const STUB_SECRET = `stub-spotify-secret-${run}`;
const STUB_KEY = `stub-youtube-key-${run}`;
const stub = { videos: 0, videosFail: false, deleted: new Set(), lastVideoIds: null };
const stubServer = createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  const send = (status, body) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
  if (url.pathname === "/api/token") return send(200, { access_token: `stub-token-${run}`, token_type: "Bearer", expires_in: 3600 });
  if (url.pathname === "/v1/search") {
    const q = url.searchParams.get("q");
    return send(200, { tracks: { items: [
      { id: SP_ID, name: "Cut To The Feeling", duration_ms: 207959, explicit: false, is_playable: true, external_urls: { spotify: `https://open.spotify.com/track/${SP_ID}` },
        artists: [{ name: "Carly Rae Jepsen", external_urls: { spotify: "https://open.spotify.com/artist/x" } }],
        album: { name: "Cut To The Feeling", release_date: "2017-05-26", external_urls: { spotify: "https://open.spotify.com/album/y" }, images: [{ url: SP_ART, width: 640, height: 640 }] } },
      // A result whose artwork is on some other server: added without the artwork.
      { id: "0000000000000000stand2", name: `${q} other`, duration_ms: 1000, explicit: true, is_playable: true, external_urls: { spotify: "https://open.spotify.com/track/0000000000000000stand2" },
        artists: [{ name: "Elsewhere" }], album: { name: "Elsewhere", release_date: "2020", images: [{ url: "https://evil.example/cover.jpg", width: 64, height: 64 }] } },
    ] } });
  }
  if (url.pathname === "/youtube/v3/search") {
    return send(200, { items: [{ kind: "youtube#searchResult", id: { kind: "youtube#video", videoId: YT_ID },
      snippet: { title: "Me at the zoo", channelId: "UC4QobU6STFB0P71PMvOGN5A", channelTitle: "jawed", publishedAt: "2005-04-24T03:31:52Z", liveBroadcastContent: "none",
        thumbnails: { high: { url: YT_ART, width: 480, height: 360 } } } }] });
  }
  if (url.pathname === "/youtube/v3/videos") {
    stub.videos++;
    stub.lastVideoIds = url.searchParams.get("id");
    if (stub.videosFail) return send(500, { error: { code: 500, message: "backend error", errors: [{ reason: "backendError" }] } });
    const ids = (url.searchParams.get("id") ?? "").split(",").filter((id) => !stub.deleted.has(id));
    return send(200, { items: ids.map((id) => ({ id, snippet: { title: "Me at the zoo (refreshed)", channelTitle: "jawed", thumbnails: { high: { url: `https://i.ytimg.com/vi/${id}/hqdefault.jpg` } } },
      contentDetails: { duration: "PT19S" }, status: { embeddable: true, privacyStatus: "public" } })) });
  }
  send(404, { error: "no route" });
});
await new Promise((r) => stubServer.listen(0, "127.0.0.1", r));
const stubUrl = `http://127.0.0.1:${stubServer.address().port}`;

// ---- real media -------------------------------------------------------------------------------
const tmp = mkdtempSync(join(tmpdir(), "aqsh-playlist-"));
const tone = (name, freq, secs) => { const f = join(tmp, name); execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", `sine=frequency=${freq}:duration=${secs}`, "-ar", "44100", "-ac", "2", "-b:a", "128k", f]); return f; };

// ---- browsers (CDP) ----------------------------------------------------------------------------
/** A headless Edge with its own profile directory (cookie jar). Reopening the same dir = same browser after a restart. */
async function launch(profileDir, { realisticAutoplay = false } = {}, attempt = 1) {
  // A just-closed Edge can hold its profile for a few seconds: wait for its lock to go.
  for (let i = 0; i < 40 && existsSync(join(profileDir, "lockfile")); i++) {
    try { rmSync(join(profileDir, "lockfile")); } catch {}
    await sleep(250);
  }
  const port = 9400 + Math.floor(Math.random() * 500);
  const proc = spawn("C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", ["--headless=new", `--remote-debugging-port=${port}`,
    `--user-data-dir=${profileDir}`, "--no-first-run", "--hide-scrollbars", "--force-color-profile=srgb", "--mute-audio", ...(realisticAutoplay ? [] : ["--autoplay-policy=no-user-gesture-required"]), "about:blank"]);
  let target;
  for (let i = 0; i < 100 && !target; i++) { await sleep(200); try { target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === "page"); } catch {} }
  if (!target) {
    proc.kill();
    if (attempt < 3) { await sleep(2000); return launch(profileDir, { realisticAutoplay }, attempt + 1); }
    throw new Error("Edge didn't start");
  }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await Promise.race([new Promise((r) => ws.addEventListener("open", r)), sleep(15000).then(() => { throw new Error("Edge's debugging socket didn't open"); })]);
  let mid = 0;
  const pending = new Map();
  const b = { pageErrors: [], consoleErrors: [], documents: [] };
  ws.addEventListener("message", (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); if (m.error) rej(new Error(JSON.stringify(m.error))); else res(m.result); return; }
    if (m.method === "Target.attachedToTarget") (b.attached ??= []).push(m.params);
    if (m.method === "Target.detachedFromTarget") b.attached = (b.attached ?? []).filter((t) => t.sessionId !== m.params.sessionId);
    if (m.sessionId) return; // events from embedded players' frames
    if (m.method === "Runtime.exceptionThrown") b.pageErrors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
    if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") b.consoleErrors.push(m.params.args.map((a) => a.value ?? a.description).join(" "));
    if (m.method === "Network.requestWillBeSent" && m.params.type === "Document") b.documents.push(m.params.request.url);
  });
  /** A command for an attached frame (flattened session): an embedded player's iframe. */
  // Every command gives up after 45 s, so a stuck browser fails the test instead of hanging it.
  const command = (msg) => new Promise((res, rej) => {
    const i = ++mid;
    const timer = setTimeout(() => { pending.delete(i); rej(new Error(`CDP ${msg.method} timed out`)); }, 45000);
    pending.set(i, { res: (v) => { clearTimeout(timer); res(v); }, rej: (e) => { clearTimeout(timer); rej(e); } });
    ws.send(JSON.stringify({ id: i, ...msg }));
  });
  b.sendTo = (sessionId, method, params = {}) => command({ sessionId, method, params });
  b.send = (method, params = {}) => command({ method, params });
  b.evaluate = async (fn, ...args) => {
    const r = await b.send("Runtime.evaluate", { expression: `(${fn})(...${JSON.stringify(args)})`, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 400));
    return r.result.value;
  };
  b.waitFor = async (fn, arg, timeout = 15000) => {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      try { const v = await b.evaluate(fn, ...(arg === undefined ? [] : Array.isArray(arg) ? arg : [arg])); if (v) return v; } catch {}
      await sleep(100);
    }
    return null;
  };
  b.viewport = (w, h, mobile = false) => b.send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: mobile ? 2 : 1, mobile });
  /** Navigate, wait for load, and for React to own the form (hydrated) when there is one. */
  b.go = async (path) => {
    await b.send("Page.navigate", { url: path.startsWith("http") ? path : BASE + path });
    await b.waitFor(() => document.readyState === "complete");
    await b.hydrated();
  };
  b.hydrated = () => b.waitFor(() => {
    if (document.querySelector(".account-skeleton")) return false;
    const btn = document.querySelector("form button[type=submit]");
    return !btn || Object.keys(btn).some((k) => k.startsWith("__reactProps"));
  });
  b.path = () => b.evaluate(() => location.pathname + location.search);
  /** Fill inputs by name (React-safe: native setter + input event). */
  b.fill = async (values, formSel = "form") => {
    await b.waitFor((names) => names.every((n) => document.querySelector(`form [name="${n}"]`)), [Object.keys(values)], 10000);
    return b.fillNow(values, formSel);
  };
  b.fillNow = (values, formSel = "form") => b.evaluate((vals, sel) => {
    const forms = [...document.querySelectorAll(sel)];
    for (const [name, value] of Object.entries(vals)) {
      const el = forms.map((f) => f.querySelector(`[name="${name}"]`)).find(Boolean);
      if (!el) throw new Error("no field " + name);
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, value);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    }
    return true;
  }, values, formSel);
  /** Real mouse click on the first visible element matching selector (and text). */
  b.click = async (selector, text) => {
    // Wait (up to 10 s) for the target: it may still be behind a loading skeleton.
    await b.waitFor((sel, txt) => [...document.querySelectorAll(sel)].some((e) => e.getClientRects().length > 0 && (!txt || e.textContent.trim().includes(txt))), [selector, text ?? null], 10000);
    await b.hydrated();
    const box = await b.evaluate((sel, txt) => {
      const el = [...document.querySelectorAll(sel)].find((e) => e.getClientRects().length > 0 && (!txt || e.textContent.trim().includes(txt)));
      if (!el) return null;
      el.scrollIntoView({ block: "center" });
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    }, selector, text ?? null);
    if (!box) throw new Error(`nothing to click: ${selector} ${text ?? ""}`);
    for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await b.send("Input.dispatchMouseEvent", { type, x: box.x, y: box.y, button: "left", clickCount: type === "mouseMoved" ? 0 : 1 });
    await sleep(120);
  };
  b.submit = (text) => b.click("form button[type=submit]", text);
  /**
   * Submit and wait for *this* submission's answer: forms re-create their inputs on every result,
   * so mark the current ones and wait until they've been replaced (or the page moved on).
   */
  b.submitFresh = async (text) => {
    const from = await b.evaluate(() => { document.querySelectorAll("form input").forEach((i) => (i.__stale = true)); return location.href; });
    await b.submit(text);
    await b.waitFor((href) => location.href !== href || [...document.querySelectorAll("form input:not([type=hidden])")].some((i) => !i.__stale), from, 20000);
    await b.hydrated(); // a redirect lands on a page that may still show its loading skeleton
    await sleep(150);
  };
  /** Form message, field errors and aria-invalid fields, as shown. */
  b.formState = () => b.evaluate(() => ({
    message: document.querySelector(".account-msg")?.textContent.trim() ?? null,
    tone: document.querySelector(".account-msg")?.dataset.tone ?? null,
    fieldErrors: Object.fromEntries([...document.querySelectorAll(".field")].map((f) => [f.querySelector("input")?.name, f.querySelector(".field-error")?.textContent ?? null]).filter(([, e]) => e)),
    invalid: [...document.querySelectorAll("input[aria-invalid=true]")].map((i) => i.name),
    values: Object.fromEntries([...document.querySelectorAll("form input:not([type=hidden])")].map((i) => [i.name, i.value])),
  }));
  /** The session cookie(s): "sb-<ref>-auth-token", possibly chunked (.0, .1); not the PKCE "-code-verifier". */
  b.cookies = async () => (await b.send("Network.getCookies", { urls: [BASE] })).cookies.filter((c) => /^sb-.+-auth-token(\.\d+)?$/.test(c.name));
  b.allCookies = async () => (await b.send("Network.getCookies", { urls: [BASE] })).cookies.filter((c) => c.name.startsWith("sb-"));
  b.shot = async (name) => writeFileSync(join(out, `${name}.png`), Buffer.from((await b.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false })).data, "base64"));
  /** Close properly (Browser.close, then wait for the process to exit) so cookies are written to disk. */
  b.close = async () => {
    const exited = new Promise((r) => proc.once("exit", r));
    try { await b.send("Browser.close"); } catch {}
    await Promise.race([exited, sleep(8000)]);
    ws.close();
    proc.kill();
    await sleep(500);
  };
  await b.send("Page.enable"); await b.send("Runtime.enable"); await b.send("Network.enable");
  await b.viewport(1440, 900);
  return b;
}



// ---- helpers ----------------------------------------------------------------------------------
async function signIn(b, email, password) {
  await b.go("/login");
  await b.fill({ email, password });
  await b.submit("Sign in");
  await b.waitFor(() => location.pathname === "/account", undefined, 20000);
  await b.hydrated();
}
async function queueTitles(b) {
  await b.click(".player-modes .player-icon[aria-label=Queue]");
  await b.waitFor(() => document.querySelectorAll(".player-queue-title").length > 0);
  const titles = await b.evaluate(() => [...document.querySelectorAll(".player-queue-title")].map((e) => e.textContent.trim()));
  await b.click(".player-modes .player-icon[aria-label=Queue]");
  return titles;
}
const playingTitle = (b, title, timeout = 15000) => b.waitFor((t) => { const a = document.querySelector("audio"); return !a.paused && a.currentTime > 0.2 && document.querySelector(".player-title")?.textContent.includes(t); }, title, timeout);
const nearEnd = (b) => b.evaluate(() => { const a = document.querySelector("audio"); a.currentTime = Math.max(0, a.duration - 0.4); return a.duration; });
const audioPaused = (b) => b.evaluate(() => document.querySelector("audio").paused);
async function apiAs(email, password) {
  const c = createClient(SB_URL, PUB, opts);
  const { error } = await c.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return c;
}
async function startServer(port, env) {
  const proc = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-p", String(port)], { env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
  proc.log = "";
  proc.stdout.on("data", (d) => (proc.log += d));
  proc.stderr.on("data", (d) => (proc.log += d));
  for (let i = 0; i < 60; i++) { await sleep(500); try { if ((await fetch(`http://localhost:${port}/`)).ok) return proc; } catch {} }
  throw new Error("server didn't start:\n" + proc.log);
}
async function search(b, q) {
  await b.evaluate((q) => {
    const input = document.querySelector("#discover-q");
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, q);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    document.querySelector("#discover-in").value = "all";
    const r = document.querySelector(".discover-results");
    if (r) r.__old = true;
  }, q);
  await b.click(".discover-form button[type=submit]");
  await b.waitFor((q) => { const r = document.querySelector(".discover-results"); return !!r && !r.__old && r.dataset.query === q && !r.querySelector("[aria-busy=true]"); }, q, 30000);
  await b.hydrated();
  await sleep(200);
}
/** "Add to…" in a row: choose the playlist, press Add, return the answer shown in the row. */
async function addVia(b, rowSel, playlistId) {
  const before = await b.evaluate((sel) => document.querySelector(`${sel} .row-note`)?.dataset.at ?? null, rowSel);
  await b.evaluate((sel, pid) => {
    const s = document.querySelector(`${sel} .row-add select`);
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(s, pid);
    s.dispatchEvent(new Event("change", { bubbles: true }));
  }, rowSel, playlistId);
  await b.click(`${rowSel} .row-add button[type=submit]`);
  return b.waitFor((sel, prev) => { const n = document.querySelector(`${sel} .row-note`); return n && n.dataset.at !== prev ? n.textContent : null; }, [rowSel, before], 20000);
}
const dbEntries = async (pid) => (await service.from("playlist_songs").select("*").eq("playlist_id", pid).order("position").order("added_at")).data ?? [];
const pageOrder = (b) => b.evaluate(() => [...document.querySelectorAll("[data-list=playlist] .song-row")].map((r) => r.dataset.entryId));
const status = (b) => b.evaluate(() => document.querySelector(".playlist-session-status")?.textContent.trim() ?? null);
/** Wait for a fresh result after an action that re-renders the page (server action + refresh). */
const settle = async (b) => { await sleep(300); await b.waitFor(() => !document.querySelector("form[aria-busy=true], button:disabled[aria-busy]"), undefined, 5000); };

// Inside the official players: their frames are attached as flattened sessions.
async function frameSession(b, re, timeout = 20000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    // A frame can attach before it has its address: ask each one where it is now (newest first).
    for (const t of [...(b.attached ?? [])].reverse()) {
      if (re.test(t.targetInfo.url)) return t.sessionId;
      const href = await inFrame(b, t.sessionId, () => location.href);
      if (typeof href === "string" && re.test(href)) return t.sessionId;
    }
    await sleep(250);
  }
  return null;
}
async function inFrame(b, sid, fn) {
  try {
    const r = await b.sendTo(sid, "Runtime.evaluate", { expression: `(${fn})()`, returnByValue: true, awaitPromise: true });
    return r.exceptionDetails ? { evalError: r.exceptionDetails.exception?.description ?? r.exceptionDetails.text } : r.result?.value;
  } catch (e) { return { cdpError: String(e.message).slice(0, 200) }; }
}
/** Press a button inside an embed with a real mouse click at its position on the page. */
async function clickInFrame(b, sid, frameSel, buttonSel) {
  const box = await inFrame(b, sid, `() => { const el = document.querySelector(${JSON.stringify(buttonSel)}); if (!el) return null; const r = el.getBoundingClientRect(); return r.width ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null; }`);
  if (!box || typeof box.x !== "number") return false;
  const frame = await b.evaluate((sel) => { const r = document.querySelector(sel).getBoundingClientRect(); return { x: r.left, y: r.top }; }, frameSel);
  for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await b.send("Input.dispatchMouseEvent", { type, x: frame.x + box.x, y: frame.y + box.y, button: "left", clickCount: type === "mouseMoved" ? 0 : 1 });
  return true;
}
const rowPlaying = (b, entryId) => b.evaluate((id) => !!document.querySelector(`.song-row[data-entry-id="${id}"][aria-current=true] .song-eq`), entryId);

// ---- data ---------------------------------------------------------------------------------------
const made = { artists: [], songs: [] };
const users = [];
async function createUser(tag, password) {
  const email = `playlist-test-${run}-${tag}@example.com`;
  const { data, error } = await service.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { display_name: tag } });
  if (error) throw error;
  users.push(data.user.id);
  return { email, password, id: data.user.id };
}

let stubNext = null;
let A = null;
let B = null;
const profileDirA = mkdtempSync(join(tmpdir(), "playlist-a-"));
try {
  heading("Setup");
  const { data: artist, error: aErr } = await service.from("artists").insert({ slug: `playlist-artist-${run}`, name: `Lanterns ${run}` }).select().single();
  if (aErr) throw aErr;
  made.artists.push(artist.id);
  const U = {};
  for (const [key, freq] of [["u1", 262], ["u2", 330], ["u3", 392], ["u4", 440]]) {
    const title = `Tide ${key.toUpperCase()} ${run}`;
    const { data: song, error } = await service.from("songs").insert({ slug: `playlist-${key}-${run}`, title, artist_id: artist.id }).select().single();
    if (error) throw error;
    made.songs.push(song.id);
    const bytes = readFileSync(tone(`${key}.mp3`, freq, 6));
    const path = `songs/${song.id}/audio-${run}.mp3`;
    if ((await service.storage.from("audio").upload(path, bytes, { contentType: "audio/mpeg" })).error) throw new Error("upload");
    await service.from("songs").update({ audio_path: path, audio_mime_type: "audio/mpeg", audio_size_bytes: bytes.length, duration_ms: 6000, status: "published", published_at: null }).eq("id", song.id);
    U[key] = { id: song.id, title };
    await sleep(1100);
  }
  await sleep(3500); // the local clock runs a few seconds ahead of the database
  const alice = await createUser("alice", "alice-Password-41");
  const bob = await createUser("bob", "bob-Password-77");
  check("4 published uploads (real MP3s) and two listeners", made.songs.length === 4 && users.length === 2);
  stubNext = await startServer(3124, {
    SPOTIFY_CLIENT_ID: `stub-client-${run}`, SPOTIFY_CLIENT_SECRET: STUB_SECRET, SPOTIFY_ACCOUNTS_URL: stubUrl, SPOTIFY_API_URL: stubUrl,
    YOUTUBE_API_KEY: STUB_KEY, YOUTUBE_API_URL: `${stubUrl}/youtube/v3`,
    // Test-only: YouTube snapshots count as due for refresh after 20 s and too old to show after 40 s.
    YOUTUBE_SNAPSHOT_REFRESH_SECONDS: "20", YOUTUBE_SNAPSHOT_MAX_AGE_SECONDS: "40",
  });
  check("server on :3124 against stand-in search servers", !!stubNext);
  const aliceApi = await apiAs(alice.email, alice.password);
  const bobApi = await apiAs(bob.email, bob.password);

  A = await launch(profileDirA, { realisticAutoplay: true });
  await A.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });

  // ===== Access from the profile ==============================================================
  heading("Playlists from the profile");
  await signIn(A, alice.email, alice.password);
  await A.waitFor(() => document.querySelectorAll("nav[aria-label=Account] a").length > 0, undefined, 15000);
  const nav = await A.evaluate(() => [...document.querySelectorAll("nav[aria-label=Account] a")].map((a) => a.textContent.trim()));
  check("account menu (from the profile icon) has Playlists", nav.includes("Playlists"), nav);
  await A.click("nav[aria-label=Account] a", "Playlists");
  await A.waitFor(() => location.pathname === "/account/playlists");
  await A.hydrated();
  check("→ /account/playlists, marked current, empty state", await A.evaluate(() => document.querySelector("nav[aria-label=Account] a[aria-current=page]")?.textContent === "Playlists" && /No playlists yet/.test(document.querySelector("main").textContent)));
  const anon = await fetch(`${BASE}/account/playlists`, { redirect: "manual" });
  check("signed out: playlists → sign in", anon.status === 307 && /\/login\?next=%2Faccount%2Fplaylists/.test(anon.headers.get("location") ?? ""), `${anon.status} ${anon.headers.get("location")}`);

  // ===== Create ================================================================================
  heading("Create");
  await A.fill({ name: "  " });
  await A.submitFresh("Create playlist");
  check("a blank name is refused", /name/i.test((await A.formState()).fieldErrors.name ?? ""));
  await A.fill({ name: "Spare" });
  await A.submit("Create playlist");
  await A.waitFor(() => /^\/account\/playlists\/[0-9a-f-]{36}$/.test(location.pathname), undefined, 20000);
  const spareId = (await A.path()).split("/").pop();
  await A.go("/account/playlists");
  await A.fill({ name: "  Road   trip " });
  await A.submit("Create playlist");
  await A.waitFor((s) => /^\/account\/playlists\/[0-9a-f-]{36}$/.test(location.pathname) && !location.pathname.endsWith(s), spareId, 20000);
  await A.hydrated();
  const plId = (await A.path()).split("/").pop();
  const pl = (await service.from("playlists").select("*").eq("id", plId).maybeSingle()).data;
  check("created in the database for alice (name tidied), and opened", pl?.user_id === alice.id && pl.name === "Road trip" && (await A.evaluate(() => document.querySelector("[data-playlist-name]")?.textContent)) === "Road trip", pl);
  check("new playlist: empty, pointing to saved songs and Discover", await A.evaluate(() => /No songs yet/.test(document.querySelector("main").textContent) && !!document.querySelector('.playlist-add-hint a[href="/account/discover"]')));

  // ===== Add uploads and external references ===================================================
  heading("Add songs");
  await A.go("/account/discover");
  await search(A, `Tide ${run}`);
  const aqshRows = await A.evaluate(() => [...document.querySelectorAll("[data-result=aqsh]")].map((r) => r.dataset.id));
  check("Discover finds the uploads, each with 'Add to…'", [U.u1.id, U.u2.id].every((id) => aqshRows.includes(id)) && (await A.evaluate(() => document.querySelectorAll("[data-result=aqsh] .row-add select").length)) >= 2, aqshRows);
  let note = await addVia(A, `[data-result=aqsh][data-id="${U.u1.id}"]`, plId);
  check("add an upload from Discover", /Added to “Road trip”/.test(note ?? ""), note);
  note = await addVia(A, `[data-result=aqsh][data-id="${U.u2.id}"]`, plId);
  check("…a second upload", /Added to/.test(note ?? ""), note);
  const spRow = `[data-result=spotify][data-id="${SP_ID}"]`;
  const ytRow = `[data-result=youtube][data-id="${YT_ID}"]`;
  check("Spotify and YouTube results have 'Add to…' too", await A.evaluate((a, b) => !!document.querySelector(`${a} .row-add select`) && !!document.querySelector(`${b} .row-add select`), spRow, ytRow));
  note = await addVia(A, spRow, plId);
  check("add a Spotify track", /Added to/.test(note ?? ""), note);
  note = await addVia(A, `[data-result=spotify][data-id="0000000000000000stand2"]`, plId);
  check("add a second Spotify track (artwork from another server)", /Added to/.test(note ?? ""), note);
  note = await addVia(A, ytRow, plId);
  check("add a YouTube video", /Added to/.test(note ?? ""), note);
  note = await addVia(A, spRow, plId);
  check("adding the same Spotify track again: 'Already in', no duplicate", /Already in “Road trip”/.test(note ?? "") && (await dbEntries(plId)).filter((e) => e.external_id === SP_ID).length === 1, note);
  // Tampered form: a source that isn't supported.
  const forged = await A.evaluate((sel) => { const f = document.querySelector(`${sel} .row-add`); f.querySelector("input[name=source]").value = "soundcloud"; return true; }, ytRow);
  note = forged && (await addVia(A, ytRow, plId));
  check("a tampered form with an unsupported source is refused", /Only Spotify tracks and YouTube videos/.test(note ?? ""), note);
  await A.shot("01-discover-add");

  // From saved songs (an upload alice saved with the heart).
  await aliceApi.from("saved_songs").insert({ user_id: alice.id, song_id: U.u3.id });
  await A.go("/account/library");
  note = await addVia(A, `.song-row[data-song-id="${U.u3.id}"]`, plId);
  check("add an upload from saved songs", /Added to/.test(note ?? ""), note);

  let rows = await dbEntries(plId);
  const E = {
    u1: rows.find((r) => r.song_id === U.u1.id), u2: rows.find((r) => r.song_id === U.u2.id), u3: rows.find((r) => r.song_id === U.u3.id),
    sp: rows.find((r) => r.external_id === SP_ID), sp2: rows.find((r) => r.external_id === "0000000000000000stand2"), yt: rows.find((r) => r.external_id === YT_ID),
  };
  check("stored in order: upload, upload, Spotify, Spotify, YouTube, upload", rows.map((r) => r.id).join() === [E.u1, E.u2, E.sp, E.sp2, E.yt, E.u3].map((r) => r?.id).join(), rows.map((r) => r.source));
  check("uploads stored as references to the song (source aqsh, no snapshot)", E.u1?.source === "aqsh" && E.u1.external_id === null && E.u1.ext_title === null && E.u1.ext_meta_at === null);
  check("Spotify stored as a reference + snapshot (id, title, artist, album, artwork, duration, time taken)", E.sp?.source === "spotify" && E.sp.song_id === null && E.sp.ext_title === "Cut To The Feeling" && E.sp.ext_artist === "Carly Rae Jepsen" && E.sp.ext_album === "Cut To The Feeling" && E.sp.ext_artwork === SP_ART && E.sp.ext_duration_ms === 207959 && !!E.sp.ext_meta_at, E.sp);
  check("artwork from any other server is not stored; explicit kept", E.sp2?.ext_artwork === null && E.sp2.ext_explicit === true, E.sp2);
  check("YouTube stored as a reference + snapshot (channel as the credit)", E.yt?.source === "youtube" && E.yt.ext_title === "Me at the zoo" && E.yt.ext_artist === "jawed" && E.yt.ext_artwork === YT_ART && E.yt.ext_album === null, E.yt);

  // ===== The playlist page =====================================================================
  heading("Playlist page");
  await A.go(`/account/playlists/${plId}`);
  const view = await A.evaluate(() => [...document.querySelectorAll("[data-list=playlist] .song-row")].map((r) => ({
    id: r.dataset.entryId, kind: r.dataset.kind, title: r.querySelector(".song-title")?.textContent, artist: r.querySelector(".song-artist")?.textContent ?? null,
    tag: r.querySelector(".source-tag")?.textContent, open: r.querySelector(".discover-open")?.href ?? null, art: r.querySelector(".song-art img")?.getAttribute("src") ?? null,
    time: r.querySelector(".song-time")?.textContent, playable: !r.querySelector(".song-play").disabled,
  })));
  check("shows every entry in order", view.map((v) => v.id).join() === [E.u1, E.u2, E.sp, E.sp2, E.yt, E.u3].map((r) => r.id).join(), view.map((v) => v.kind));
  const vsp = view.find((v) => v.id === E.sp.id);
  const vyt = view.find((v) => v.id === E.yt.id);
  const vu1 = view.find((v) => v.id === E.u1.id);
  check("uploads: title, artist, 'AQSH upload'", vu1.title.includes(U.u1.title) && vu1.artist.includes("Lanterns") && vu1.tag === "AQSH upload" && vu1.time === "0:06", vu1);
  check("Spotify: title, artist · album, artwork, duration, 'Spotify · external', link built from the id", vsp.title === "Cut To The Feeling" && vsp.artist === "Carly Rae Jepsen · Cut To The Feeling" && vsp.art === SP_ART && vsp.time === "3:27" && vsp.tag === "Spotify · external" && vsp.open === `https://open.spotify.com/track/${SP_ID}`, vsp);
  check("YouTube: title, channel, artwork, 'YouTube · external', link built from the id", /^Me at the zoo( \(refreshed\))?$/.test(vyt.title) && vyt.artist === "jawed" && vyt.art?.startsWith(`https://i.ytimg.com/vi/${YT_ID}/`) && vyt.tag === "YouTube · external" && vyt.open === `https://www.youtube.com/watch?v=${YT_ID}`, vyt);
  check("Play and Shuffle buttons; '6 songs'", await A.evaluate(() => [...document.querySelectorAll(".playlist-play button")].map((b) => b.textContent).join() === "Play,Shuffle" && /6 songs/.test(document.querySelector(".playlist-play").textContent)));
  check("nothing from Spotify or YouTube loads until something is played", await A.evaluate(() => !document.querySelector("iframe") && !performance.getEntriesByType("resource").some((e) => /open\.spotify\.com|youtube\.com\/iframe_api/.test(e.name))));

  // ===== Remove ================================================================================
  heading("Remove");
  await A.click(`.song-row[data-entry-id="${E.sp2.id}"] button[aria-label^="Remove"]`);
  await A.waitFor((id) => !document.querySelector(`.song-row[data-entry-id="${id}"]`), E.sp2.id, 15000);
  rows = await dbEntries(plId);
  check("remove an external entry: gone from the page and the database", rows.length === 5 && !rows.some((r) => r.id === E.sp2.id), rows.length);

  // ===== Reorder ===============================================================================
  heading("Reorder and save");
  const dbOrder = async () => (await dbEntries(plId)).map((r) => r.id).join();
  const ids = (...k) => k.map((x) => E[x].id).join();
  await A.click(`button[aria-label^="Move Me at the zoo"][aria-label$=" up"]`);
  check("a move shows at once, with 'not saved yet' and Save order", (await pageOrder(A)).join() === ids("u1", "u2", "yt", "sp", "u3") && (await A.evaluate(() => /isn't saved yet/.test(document.querySelector(".playlist-order-bar")?.textContent ?? ""))));
  check("…and isn't stored until saved", (await dbOrder()) === ids("u1", "u2", "sp", "yt", "u3"));
  await A.click(".playlist-order-bar button", "Undo changes");
  check("Undo changes: back to the saved order", (await pageOrder(A)).join() === ids("u1", "u2", "sp", "yt", "u3") && (await A.evaluate(() => !document.querySelector(".playlist-order-bar"))));
  await A.click(`button[aria-label^="Move Me at the zoo"][aria-label$=" up"]`);
  await A.click(".playlist-order-bar button", "Save order");
  await A.waitFor(() => /Order saved/.test(document.querySelector(".playlist-editor .account-msg")?.textContent ?? ""), undefined, 15000);
  check("Save order: stored in one go", (await dbOrder()) === ids("u1", "u2", "yt", "sp", "u3"), await dbOrder());
  // Drag and drop (mouse): dragging the last song onto the first.
  const drag = (from, to) => A.evaluate((f, t) => {
    const rows = [...document.querySelectorAll("[data-list=playlist] .song-row")];
    const dt = new DataTransfer();
    const handle = rows[f].querySelector(".row-handle");
    handle.dispatchEvent(new DragEvent("dragstart", { bubbles: true, cancelable: true, dataTransfer: dt }));
    const data = dt.getData("application/x-aqsh-entry");
    const over = rows[t].dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: dt }));
    const dropped = rows[t].dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dt }));
    return { handle: !!handle, draggable: handle?.draggable, data, types: [...dt.types], overAccepted: !over, dropHandled: !dropped };
  }, from, to);
  const dragInfo = await drag(4, 0);
  await sleep(200);
  check("drag a row onto another: moved there (unsaved)", (await pageOrder(A)).join() === ids("u3", "u1", "u2", "yt", "sp"), dragInfo);
  const saveOrder = async () => {
    await A.evaluate(() => document.querySelector(".playlist-editor .account-msg")?.remove());
    await A.click(".playlist-order-bar button", "Save order");
    await A.waitFor(() => /Order saved/.test(document.querySelector(".playlist-editor .account-msg")?.textContent ?? ""), undefined, 15000);
  };
  await saveOrder();
  check("…saved", (await dbOrder()) === ids("u3", "u1", "u2", "yt", "sp"), await dbOrder());
  // Wait for the refreshed playlist (saved order) before the next drag.
  await A.waitFor(() => !document.querySelector(".playlist-order-bar"), undefined, 10000);
  await sleep(1500);
  await drag(0, 4);
  await sleep(200);
  check("…drag it back to the end (unsaved again)", (await pageOrder(A)).join() === ids("u1", "u2", "yt", "sp", "u3") && !!(await A.waitFor(() => !!document.querySelector(".playlist-order-bar"), undefined, 5000)));
  await saveOrder();
  check("drag back and save", (await dbOrder()) === ids("u1", "u2", "yt", "sp", "u3"), await dbOrder());
  // Saving an order the playlist no longer matches (changed elsewhere meanwhile) is refused.
  await A.click(`button[aria-label^="Move ${U.u3.title} up"]`);
  const extra = (await service.from("playlist_songs").insert({ playlist_id: plId, song_id: U.u4.id, position: 99 }).select().single()).data;
  await A.click(".playlist-order-bar button", "Save order");
  const stale = await A.waitFor(() => document.querySelector(".playlist-editor .account-msg[data-tone=error]")?.textContent ?? null, undefined, 15000);
  check("saving after the playlist changed elsewhere: refused, nothing reordered", /changed somewhere else/.test(stale ?? "") && (await dbEntries(plId)).filter((r) => r.id !== extra.id).map((r) => r.id).join() === ids("u1", "u2", "yt", "sp", "u3"), stale);
  await service.from("playlist_songs").delete().eq("id", extra.id);

  // ===== Rename, delete ========================================================================
  heading("Rename and delete");
  await A.go(`/account/playlists/${plId}`);
  await A.fill({ name: "Road trip 2026" });
  await A.submitFresh("Rename");
  check("rename saved", (await service.from("playlists").select("name").eq("id", plId).single()).data.name === "Road trip 2026");
  await A.go(`/account/playlists/${spareId}`);
  await aliceApi.from("playlist_songs").insert({ playlist_id: spareId, song_id: U.u4.id, position: 0 });
  await A.click("button", "Delete playlist…");
  await A.click("form[aria-label='Delete playlist'] button[type=submit]");
  await A.waitFor(() => location.pathname === "/account/playlists", undefined, 20000);
  await A.hydrated();
  const noticeShown = await A.waitFor(() => /The playlist is deleted/.test(document.querySelector("main")?.textContent ?? ""), undefined, 10000);
  const spareLeft = { row: !!(await service.from("playlists").select("id").eq("id", spareId).maybeSingle()).data, entries: (await dbEntries(spareId)).length, path: await A.path(), notice: !!noticeShown };
  check("delete: back on Playlists with a notice; the playlist and its songs are gone", spareLeft.notice && !spareLeft.row && spareLeft.entries === 0, spareLeft);
  const listed = await A.evaluate(() => [...document.querySelectorAll(".playlist-list li")].map((li) => ({ id: li.dataset.playlistId, text: li.textContent })));
  check("Playlists page lists the remaining playlist with its count", listed.length === 1 && listed[0].id === plId && /Road trip 2026/.test(listed[0].text) && /5 songs/.test(listed[0].text), listed);

  // ===== Persistence ===========================================================================
  heading("Saved: loads again after closing the browser");
  await A.close();
  A = await launch(profileDirA, { realisticAutoplay: true });
  await A.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
  await A.go("/account");
  await A.click("[data-count=playlists]");
  await A.waitFor(() => location.pathname === "/account/playlists");
  await A.hydrated();
  await A.click(`.playlist-list [data-playlist-id="${plId}"] a`);
  await A.waitFor((id) => location.pathname.endsWith(id) && document.querySelectorAll("[data-list=playlist] .song-row").length === 5, plId, 20000);
  check("profile → Playlists → the playlist: name, the 5 entries in the saved order", (await A.evaluate(() => document.querySelector("[data-playlist-name]").textContent)) === "Road trip 2026" && (await pageOrder(A)).join() === ids("u1", "u2", "yt", "sp", "u3"));
  await A.shot("02-playlist");

  // ===== Playback ==============================================================================
  heading("Play a single song");
  await A.click(`.song-row[data-entry-id="${E.u2.id}"] .song-play`);
  check("an upload plays in the site player", !!(await playingTitle(A, U.u2.title)));
  check("…the playlist panel says where: 'Playing 2 of 5'", /^Playing 2 of 5: .*in the player bar/.test((await status(A)) ?? ""), await status(A));
  check("…the row is marked as playing", await rowPlaying(A, E.u2.id));
  await A.click(".playlist-session button", "Stop");
  check("Stop: the panel closes and the music stops", await A.waitFor(() => !document.querySelector(".playlist-session") && document.querySelector("audio").paused, undefined, 5000));

  heading("Play the playlist in sequence (uploads → YouTube → Spotify → upload)");
  await A.click(".playlist-play button", "Play");
  check("Play: starts with the first song", !!(await playingTitle(A, U.u1.title)) && /^Playing 1 of 5/.test((await status(A)) ?? ""), await status(A));
  const q = await queueTitles(A);
  check("the site player gets the run of uploads before the first external song", q.length === 2 && q[0].includes(U.u1.title) && q[1].includes(U.u2.title), q);
  await nearEnd(A);
  check("…then the next upload, by itself", !!(await playingTitle(A, U.u2.title, 10000)) && /^Playing 2 of 5/.test((await status(A)) ?? ""));
  await nearEnd(A);
  // YouTube's turn: the site player stops, YouTube's player appears here.
  const ytStage = await A.waitFor(() => { const s = document.querySelector(".playlist-stage[data-source=youtube]"); const f = s?.querySelector("iframe"); return f ? { src: f.src, w: f.getBoundingClientRect().width, h: f.getBoundingClientRect().height, title: f.title } : null; }, undefined, 20000);
  check("…then YouTube's own player, on this page (≥ 200×200)", !!ytStage && /^https:\/\/www\.youtube\.com\/embed\/jNQXAC9IVRw/.test(ytStage.src) && ytStage.w >= 200 && ytStage.h >= 200 && /^Playing 3 of 5/.test((await status(A)) ?? ""), ytStage);
  check("…and the site player has stopped", await audioPaused(A));
  const ytSid = await frameSession(A, /youtube\.com\/embed\//);
  let started = await A.waitFor((id) => !!document.querySelector(`.song-row[data-entry-id="${id}"][aria-current=true] .song-eq`), E.yt.id, 12000);
  let how = started ? "started by itself (after the listener pressed Play)" : null;
  if (!started) {
    const hint = await A.evaluate(() => document.querySelector("[data-hint=press-play]")?.textContent ?? null);
    notes.push(`YouTube autoplay blocked; hint shown: ${hint}`);
    if (ytSid && (await clickInFrame(A, ytSid, ".playlist-stage iframe", ".ytp-large-play-button, .ytp-play-button"))) {
      started = await A.waitFor((id) => !!document.querySelector(`.song-row[data-entry-id="${id}"][aria-current=true] .song-eq`), E.yt.id, 15000);
      how = started ? `blocked by the browser; the page said "${hint}", and YouTube's play button started it` : null;
    }
  }
  if (!ytSid) notes.push(`YouTube frame not attached; attached: ${JSON.stringify((A.attached ?? []).map((t) => t.targetInfo.url.slice(0, 80)))}`);
  const ytMedia = ytSid ? await inFrame(A, ytSid, () => { const v = document.querySelector("video"); return v ? { paused: v.paused, t: v.currentTime, d: v.duration } : { err: document.querySelector(".ytp-error")?.textContent ?? "no video" }; }) : null;
  check(`YouTube plays in its player (${how ?? "didn't start"})`, !!started && ytMedia && ytMedia.paused === false, ytMedia);
  await A.shot("03-youtube-turn");
  // Let it end (skip to its last seconds inside YouTube's player), then Spotify's turn.
  if (ytSid) await inFrame(A, ytSid, () => { const v = document.querySelector("video"); if (v && v.duration) v.currentTime = v.duration - 1.5; return true; });
  const spStage = await A.waitFor(() => { const f = document.querySelector(".playlist-stage[data-source=spotify] iframe"); return f ? { src: f.src, title: f.title } : null; }, undefined, 40000);
  check("when the video ends, the playlist moves on: Spotify's own player", !!spStage && /open\.spotify\.com\/embed/.test(spStage.src) && /^Playing 4 of 5/.test((await status(A)) ?? "") && !(await A.evaluate(() => !!document.querySelector(".playlist-stage[data-source=youtube]"))), { spStage, status: await status(A) });
  check("…with Spotify's attribution and link back", await A.evaluate((id) => /Played by Spotify/.test(document.querySelector(".playlist-stage").textContent) && document.querySelector(".playlist-stage a")?.href === `https://open.spotify.com/track/${id}`, SP_ID));
  const spSid = await frameSession(A, /open\.spotify\.com\/embed/);
  started = await A.waitFor((id) => !!document.querySelector(`.song-row[data-entry-id="${id}"][aria-current=true] .song-eq`), E.sp.id, 12000);
  how = started ? "started by itself" : null;
  if (!started) {
    const hint = await A.waitFor(() => document.querySelector("[data-hint=press-play]")?.textContent ?? null, undefined, 4000);
    notes.push(`Spotify autoplay blocked; hint shown: ${hint}`);
    await (async () => { for (let i = 0; i < 40; i++) { if ((await inFrame(A, spSid, () => !!document.querySelector("[data-testid=play-pause-button]"))) === true) return; await sleep(250); } })();
    const playing = () => A.waitFor((id) => !!document.querySelector(`.song-row[data-entry-id="${id}"][aria-current=true] .song-eq`), E.sp.id, 25000);
    for (let attempt = 1; attempt <= 2 && !started; attempt++) {
      const clicked = spSid && (await clickInFrame(A, spSid, ".playlist-stage iframe", "[data-testid=play-pause-button], button[aria-label=Play]"));
      started = clicked && (await playing());
      notes.push(`Spotify play button press ${attempt}: clicked=${!!clicked}, started=${!!started}, frame=${JSON.stringify(spSid ? await inFrame(A, spSid, () => ({ btn: document.querySelector("[data-testid=play-pause-button]")?.getAttribute("aria-label") ?? null, media: (() => { const m = document.querySelector("audio, video"); return m ? { paused: m.paused, t: m.currentTime } : null; })() })) : null)}`);
    }
    how = started ? `blocked by the browser; the page said "${hint}", and Spotify's play button started it` : null;
  }
  check(`Spotify plays in its player (${how ?? "didn't start"})`, !!started, await status(A));
  await A.shot("04-spotify-turn");
  const spMedia = spSid ? await inFrame(A, spSid, () => { const m = document.querySelector("audio, video"); return m ? { paused: m.paused, t: Math.round(m.currentTime), d: Math.round(m.duration) } : null; }) : null;
  if (spMedia) notes.push(`Spotify embed media: ${JSON.stringify(spMedia)} (≈30 s duration = preview, as for anyone not signed in to Spotify)`);
  if (spSid) await inFrame(A, spSid, () => { const m = document.querySelector("audio, video"); if (m && m.duration) m.currentTime = m.duration - 1.5; return !!m; });
  const backToSite = await playingTitle(A, U.u3.title, 45000);
  check("when Spotify's track (preview) ends, the playlist moves on to the last upload in the site player", !!backToSite && /^Playing 5 of 5/.test((await status(A)) ?? "") && (await A.evaluate(() => !document.querySelector(".playlist-stage iframe"))), await status(A));
  await nearEnd(A);
  check("after the last song: the playlist is done (panel closes, nothing playing)", !!(await A.waitFor(() => !document.querySelector(".playlist-session") && document.querySelector("audio").paused, undefined, 10000)));

  heading("Playing one at a time; leaving the page");
  await A.click(`.song-row[data-entry-id="${E.yt.id}"] .song-play`);
  await A.waitFor(() => !!document.querySelector(".playlist-stage[data-source=youtube] iframe"), undefined, 20000);
  check("play a YouTube entry on its own: its player opens", /^Playing 3 of 5/.test((await status(A)) ?? ""));
  await A.click(".player-transport .player-icon[aria-label=Play]");
  check("pressing play in the site player closes YouTube's player (one thing at a time)", !!(await A.waitFor(() => !document.querySelector(".playlist-stage iframe") && !document.querySelector("audio").paused, undefined, 10000)));
  await A.click(".player-transport .player-icon[aria-label=Pause]");
  await A.click(`.song-row[data-entry-id="${E.yt.id}"] .song-play`);
  await A.waitFor(() => !!document.querySelector(".playlist-stage[data-source=youtube] iframe"), undefined, 20000);
  await A.click("nav[aria-label=Account] a", "Profile");
  await A.waitFor(() => location.pathname === "/account");
  await sleep(800);
  check("leaving the page removes YouTube's player (no background playback, even though Next keeps the page alive)", await A.evaluate(() => !document.querySelector("iframe[src*='youtube.com']")));
  await A.click("nav[aria-label=Account] a", "Playlists");
  await A.waitFor(() => location.pathname === "/account/playlists");
  await A.click(`.playlist-list [data-playlist-id="${plId}"] a`);
  await A.waitFor((id) => location.pathname.endsWith(id), plId);
  // Next may restore the page as it was (YouTube's player shown again, paused) or load it fresh (no player).
  await A.waitFor(() => !!document.querySelector(".playlist-stage iframe"), undefined, 8000);
  await sleep(2500);
  const back = await A.evaluate(() => ({ frame: !!document.querySelector(".playlist-stage iframe"), eq: !!document.querySelector(".song-row[aria-current=true] .song-eq"), stage: !!document.querySelector(".playlist-stage"), session: document.querySelector(".playlist-session-status")?.textContent ?? null }));
  check("coming back: nothing starts by itself (the player is shown again paused, or the page starts fresh)", !back.eq && (back.frame || !back.stage), back);
  if (await A.evaluate(() => !!document.querySelector(".playlist-session"))) await A.click(".playlist-session button", "Stop");

  heading("Shuffle");
  const orders = new Set();
  const all = new Set([E.u1, E.u2, E.yt, E.sp, E.u3].map((e) => e.id));
  let okShuffle = true;
  for (let i = 0; i < 6; i++) {
    await A.click(".playlist-play button", "Shuffle");
    const o = await A.waitFor(() => document.querySelector(".playlist-session")?.dataset.order ?? null, undefined, 10000);
    const list = (o ?? "").split(",");
    if (list.length !== 5 || new Set(list).size !== 5 || !list.every((id) => all.has(id)) || !/shuffled/.test((await status(A)) ?? "")) okShuffle = false;
    orders.add(o);
    await A.click(".playlist-session button", "Stop");
    await sleep(300);
  }
  check("Shuffle: every song once, in a random order (6 tries, ≥ 2 different orders), marked 'shuffled'", okShuffle && orders.size >= 2, `${orders.size} different orders`);
  check("the saved order is untouched by shuffling", (await dbOrder()) === ids("u1", "u2", "yt", "sp", "u3"));

  // ===== YouTube's 30-day rule (ages shortened to 20 s / 40 s on this server) ====================
  heading("Stored YouTube details are refreshed (YouTube's 30-day rule)");
  // Views during the playback tests may already have refreshed it: wait until the latest snapshot is due again.
  const lastMeta = (await dbEntries(plId)).find((r) => r.id === E.yt.id).ext_meta_at;
  await sleep(Math.max(0, Date.parse(lastMeta) + 22000 - Date.now()));
  const calls = stub.videos;
  await A.go(`/account/playlists/${plId}`);
  let yt = (await dbEntries(plId)).find((r) => r.id === E.yt.id);
  check("details older than the refresh age are refreshed from YouTube on the next view (one videos.list call)", stub.videos === calls + 1 && stub.lastVideoIds === YT_ID && yt.ext_title === "Me at the zoo (refreshed)" && yt.ext_duration_ms === 19000 && Date.parse(yt.ext_meta_at) > Date.parse(lastMeta), { calls: stub.videos - calls, yt: yt.ext_title });
  check("…shown on the page", await A.evaluate((id) => document.querySelector(`.song-row[data-entry-id="${id}"] .song-title`)?.textContent === "Me at the zoo (refreshed)", E.yt.id));
  stub.videosFail = true;
  await sleep(41000);
  await A.go(`/account/playlists/${plId}`);
  const hidden = await A.evaluate((id) => { const r = document.querySelector(`.song-row[data-entry-id="${id}"]`); return { title: r.querySelector(".song-title").textContent, art: !!r.querySelector(".song-art img"), playable: !r.querySelector(".song-play").disabled }; }, E.yt.id);
  check("older than the limit and YouTube can't be asked: the old details aren't shown (reference only, still playable)", hidden.title === "YouTube video" && !hidden.art && hidden.playable, hidden);
  stub.videosFail = false;
  stub.deleted.add(YT_ID);
  await A.go(`/account/playlists/${plId}`);
  yt = (await dbEntries(plId)).find((r) => r.id === E.yt.id);
  const gone = await A.evaluate((id) => { const r = document.querySelector(`.song-row[data-entry-id="${id}"]`); return { un: r.hasAttribute("data-unavailable"), text: r.textContent, playable: !r.querySelector(".song-play").disabled }; }, E.yt.id);
  check("a video YouTube no longer has: marked unavailable and can't be played", yt.ext_unavailable === true && gone.un && /No longer available on YouTube/.test(gone.text) && !gone.playable, gone);
  await A.click(".playlist-play button", "Play");
  await playingTitle(A, U.u1.title);
  const order2 = await A.evaluate(() => document.querySelector(".playlist-session")?.dataset.order ?? "");
  check("…and playing the playlist leaves it out", order2.split(",").length === 4 && !order2.includes(E.yt.id), order2);
  await A.click(".playlist-session button", "Stop");
  stub.deleted.delete(YT_ID);
  await sleep(21000);
  await A.go(`/account/playlists/${plId}`);
  check("…and back once YouTube has it again", (await dbEntries(plId)).find((r) => r.id === E.yt.id).ext_unavailable === false);

  // ===== Ownership =============================================================================
  heading("Nobody else can see or change alice's playlists");
  const peek = (await bobApi.from("playlist_songs").select("id").eq("playlist_id", plId)).data ?? [];
  const peekPl = (await bobApi.from("playlists").select("id").eq("id", plId)).data ?? [];
  check("bob reads none of alice's playlists or entries (API)", peek.length === 0 && peekPl.length === 0);
  const tries = {
    insertExternal: (await bobApi.from("playlist_songs").insert({ playlist_id: plId, source: "youtube", external_id: YT_ID, ext_title: "x", position: 0 })).error?.code,
    insertUpload: (await bobApi.from("playlist_songs").insert({ playlist_id: plId, song_id: U.u4.id, position: 0 })).error?.code,
    update: ((await bobApi.from("playlist_songs").update({ ext_title: "hacked", position: 0 }).eq("id", E.sp.id).select()).data ?? []).length,
    del: ((await bobApi.from("playlist_songs").delete().eq("id", E.sp.id).select()).data ?? []).length,
    rename: ((await bobApi.from("playlists").update({ name: "mine now" }).eq("id", plId).select()).data ?? []).length,
    delPlaylist: ((await bobApi.from("playlists").delete().eq("id", plId).select()).data ?? []).length,
    reorder: (await bobApi.rpc("reorder_playlist", { p_playlist: plId, p_items: [E.u3.id, E.sp.id, E.yt.id, E.u2.id, E.u1.id] })).error?.hint,
  };
  const intact = (await dbEntries(plId)).map((r) => r.id).join() === ids("u1", "u2", "yt", "sp", "u3") && (await dbEntries(plId)).find((r) => r.id === E.sp.id).ext_title === "Cut To The Feeling" && (await service.from("playlists").select("name").eq("id", plId).single()).data.name === "Road trip 2026";
  check("bob can't add to, edit, reorder, rename or delete alice's playlist (API); nothing changed", tries.insertExternal === "42501" && tries.insertUpload === "42501" && tries.update === 0 && tries.del === 0 && tries.rename === 0 && tries.delPlaylist === 0 && tries.reorder === "playlist:missing" && intact, tries);
  const bobPl = (await bobApi.from("playlists").insert({ name: "Bob's" }).select().single()).data;
  const own = {
    reorderWithAlices: (await bobApi.rpc("reorder_playlist", { p_playlist: bobPl.id, p_items: [E.u1.id] })).error?.hint,
    badSpotifyId: (await bobApi.from("playlist_songs").insert({ playlist_id: bobPl.id, source: "spotify", external_id: "not-an-id", ext_title: "x", position: 0 })).error?.code,
    badArtwork: (await bobApi.from("playlist_songs").insert({ playlist_id: bobPl.id, source: "youtube", external_id: YT_ID, ext_title: "x", ext_artwork: "https://evil.example/a.jpg", position: 0 })).error?.code,
    mixed: (await bobApi.from("playlist_songs").insert({ playlist_id: bobPl.id, source: "spotify", external_id: SP_ID, song_id: U.u1.id, ext_title: "x", position: 0 })).error?.code,
    backdate: (await bobApi.from("playlist_songs").insert({ playlist_id: bobPl.id, source: "youtube", external_id: YT_ID, ext_title: "x", ext_meta_at: "2000-01-01T00:00:00Z", position: 0 })).error?.code,
  };
  check("even in his own playlist: another listener's entries can't be pulled in; bad ids, foreign artwork, mixed entries and backdated snapshots are refused", own.reorderWithAlices === "playlist:changed" && own.badSpotifyId === "23514" && own.badArtwork === "23514" && own.mixed === "23514" && own.backdate === "42501", own);
  const ytOwn = (await bobApi.from("playlist_songs").insert({ playlist_id: bobPl.id, source: "youtube", external_id: YT_ID, ext_title: "x", position: 0 }).select().single()).data;
  const bumped = (await bobApi.from("playlist_songs").update({ ext_meta_at: "2000-01-01T00:00:00Z" }).eq("id", ytOwn.id).select("ext_meta_at").single()).data;
  check("a snapshot's time is always the server's (a 'refresh' can't backdate it)", Date.now() - Date.parse(bumped.ext_meta_at) < 120000, bumped);

  // Through the site's own forms, with tampered values.
  B = await launch(mkdtempSync(join(tmpdir(), "playlist-b-")));
  await signIn(B, bob.email, bob.password);
  await B.go(`/account/playlists/${plId}`);
  check("bob opening alice's playlist URL: not found", /Nothing here yet/.test(await B.evaluate(() => document.querySelector("main")?.textContent ?? "")));
  await B.go("/account/discover");
  await search(B, `Tide ${run}`);
  await B.evaluate((sel, pid) => { const s = document.querySelector(`${sel} .row-add select`); const o = document.createElement("option"); o.value = pid; o.textContent = "alice's"; s.append(o); }, `[data-result=aqsh][data-id="${U.u4.id}"]`, plId);
  note = await addVia(B, `[data-result=aqsh][data-id="${U.u4.id}"]`, plId);
  check("bob's 'Add to…' tampered to alice's playlist: refused as if it didn't exist; nothing added", /doesn't exist any more/.test(note ?? "") && !(await dbEntries(plId)).some((r) => r.song_id === U.u4.id), note);
  note = await addVia(B, `[data-result=aqsh][data-id="${U.u4.id}"]`, bobPl.id);
  check("…while adding to his own works", /Added to “Bob's”/.test(note ?? ""), note);
  await B.go(`/account/playlists/${bobPl.id}`);
  const firstRemove = `.song-row form`;
  await B.evaluate((sel, entry) => { const f = document.querySelector(sel); f.querySelector("input[name=entryId]").value = entry; }, firstRemove, E.sp.id);
  await B.click(`.song-row button[aria-label^="Remove"]`);
  const rmNote = await B.waitFor(() => document.querySelector(".song-row .row-note[data-tone=error]")?.textContent ?? null, undefined, 15000);
  await B.evaluate((sel, entry, pid) => { const f = document.querySelector(sel); f.querySelector("input[name=entryId]").value = entry; f.querySelector("input[name=playlistId]").value = pid; }, firstRemove, E.sp.id, plId);
  await B.click(`.song-row button[aria-label^="Remove"]`);
  await sleep(1500);
  check("bob's Remove tampered to alice's entry (and playlist): refused; alice's entry still there", /isn't in this playlist any more/.test(rmNote ?? "") && (await dbEntries(plId)).some((r) => r.id === E.sp.id), rmNote);
  check("no page errors (alice, bob)", A.pageErrors.length === 0 && B.pageErrors.length === 0, [...A.pageErrors, ...B.pageErrors].slice(0, 3));

  // ===== Screens ===============================================================================
  heading("Screens");
  await A.go(`/account/playlists/${plId}`);
  await A.click(`.song-row[data-entry-id="${E.yt.id}"] .song-play`);
  await A.waitFor(() => !!document.querySelector(".playlist-stage iframe"), undefined, 20000);
  await sleep(2500);
  await A.shot("05-playlist-desktop");
  await A.click(".playlist-session button", "Stop");
  await A.viewport(390, 844, true);
  await A.go(`/account/playlists/${plId}`);
  const overflow = await A.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  await A.shot("06-playlist-mobile");
  await A.go("/account/playlists");
  await A.shot("07-playlists-mobile");
  check("mobile: no sideways scrolling", overflow <= 0, overflow);
  await A.viewport(1440, 900);
} catch (e) {
  check("test ran to completion", false, String(e?.stack ?? e));
} finally {
  heading("Cleanup");
  for (const id of users) await service.auth.admin.deleteUser(id);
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
    playlists: users.length ? ((await service.from("playlists").select("id").in("user_id", users)).data ?? []).length : 0,
  };
  check("test listeners (with their playlists), songs and files removed", Object.values(left).every((v) => v === 0), left);
  writeFileSync(join(out, "playlist-results.json"), JSON.stringify({ ranAt: new Date().toISOString(), failures, notes, results }, null, 2));
  for (const n of notes) console.log(`NOTE  ${n}`);
  console.log(`\n${results.filter((r) => r.ok).length}/${results.length} passed`);
  await A?.close();
  await B?.close();
  stubNext?.kill();
  stubServer.close();
  process.exit(failures ? 1 : 0);
}
