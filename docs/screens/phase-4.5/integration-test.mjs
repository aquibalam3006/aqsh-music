// Phase 4.5: the complete listener workflow, end to end against the real Supabase project.
//
//   node docs/screens/phase-4.5/integration-test.mjs
//
// Runs in the foreground: starts its own `next start` on :3124 (pointed at stand-in Spotify and
// YouTube *search* servers that answer with real ids, as in the Phase 4.4 test) and stops it at
// the end. Needs `next build` done, ffmpeg on PATH, internet access (the official players), and
// the Supabase keys in .env.local.
//
// A new listener, in headless Edge with the browser's normal autoplay rules, goes through the
// whole experience: the profile icon, empty states, loading states, search, saving results to a
// playlist (including a brand-new one), playing uploads in the site player and external songs in
// their official players, the player across navigation and a reload, playlist edits, saved
// preferences, ended sessions (sign in again and come back), and switching accounts in the same
// browser. Every record and file is deleted.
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
const out = resolve("docs/screens/phase-4.5");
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
    if (q.startsWith("nothing")) return send(200, { tracks: { items: [] } });
    if (q.startsWith("slow")) await sleep(3500);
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
    const q = url.searchParams.get("q");
    if (q.startsWith("nothing")) return send(200, { items: [] });
    if (q.startsWith("slow")) await sleep(3500);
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
const tmp = mkdtempSync(join(tmpdir(), "aqsh-integ-"));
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
    if (b.netlog && m.method === "Network.requestWillBeSent" && m.params.request.url.startsWith(BASE)) b.netlog.push(`→ ${m.params.request.method} ${m.params.request.url.replace(BASE, "")} ${m.params.request.headers["Next-Action"] ? "[action]" : ""}${m.params.request.headers.RSC ? "[rsc]" : ""}`);
    if (b.netlog && m.method === "Network.responseReceived" && m.params.response.url.startsWith(BASE)) { const h = m.params.response.headers; b.netlog.push(`← ${m.params.response.status} ${m.params.response.url.replace(BASE, "")} ${h["x-action-revalidated"] ? `revalidated=${h["x-action-revalidated"]}` : ""} ${h.location ?? h.Location ?? ""} ${h["set-cookie"] ? "set-cookie" : ""}`); }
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
  const email = `integration-test-${run}-${tag}@example.com`;
  const { data, error } = await service.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { display_name: tag } });
  if (error) throw error;
  users.push(data.user.id);
  return { email, password, id: data.user.id };
}

let stubNext = null;
let A = null;
const profileDirA = mkdtempSync(join(tmpdir(), "integ-a-"));
const visibleText = (b) => b.evaluate(() => document.querySelector("main")?.textContent ?? "");
try {
  heading("Setup");
  const { data: artist, error: aErr } = await service.from("artists").insert({ slug: `integ-artist-${run}`, name: `Ember Lane ${run}` }).select().single();
  if (aErr) throw aErr;
  made.artists.push(artist.id);
  const U = {};
  for (const [key, freq] of [["u1", 294], ["u2", 349]]) {
    const title = `Ember ${key.toUpperCase()} ${run}`;
    const { data: song, error } = await service.from("songs").insert({ slug: `integ-${key}-${run}`, title, artist_id: artist.id }).select().single();
    if (error) throw error;
    made.songs.push(song.id);
    const bytes = readFileSync(tone(`${key}.mp3`, freq, 30));
    const path = `songs/${song.id}/audio-${run}.mp3`;
    if ((await service.storage.from("audio").upload(path, bytes, { contentType: "audio/mpeg" })).error) throw new Error("upload");
    await service.from("songs").update({ audio_path: path, audio_mime_type: "audio/mpeg", audio_size_bytes: bytes.length, duration_ms: 30000, status: "published", published_at: null }).eq("id", song.id);
    U[key] = { id: song.id, title };
    await sleep(1100);
  }
  await sleep(3500);
  const casey = await createUser("casey", "casey-Password-58");
  await service.from("profiles").update({ display_name: "Casey Moor", username: `casey_${run}` }).eq("id", casey.id);
  const drew = await createUser("drew", "drew-Password-63");
  await service.from("profiles").update({ display_name: "Drew Hale" }).eq("id", drew.id);
  check("2 published uploads (real 30 s MP3s) and two new listeners", made.songs.length === 2 && users.length === 2);
  stubNext = await startServer(3124, {
    SPOTIFY_CLIENT_ID: `stub-client-${run}`, SPOTIFY_CLIENT_SECRET: STUB_SECRET, SPOTIFY_ACCOUNTS_URL: stubUrl, SPOTIFY_API_URL: stubUrl,
    YOUTUBE_API_KEY: STUB_KEY, YOUTUBE_API_URL: `${stubUrl}/youtube/v3`,
  });
  check("server on :3124 (stand-in search servers)", !!stubNext);

  A = await launch(profileDirA, { realisticAutoplay: true });
  await A.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });

  // ===== 1. The profile icon leads to the right account =========================================
  heading("1. Profile icon → the signed-in listener's own account");
  await A.go("/");
  await A.click("a[data-profile]");
  await A.waitFor(() => location.pathname === "/login", undefined, 15000);
  check("signed out: the profile icon asks to sign in, returning to the account", (await A.path()) === "/login?next=%2Faccount" || (await A.path()) === "/login", await A.path());
  await A.hydrated();
  await A.fill({ email: casey.email, password: casey.password });
  await A.submit("Sign in");
  await A.waitFor(() => location.pathname === "/account" && !!document.querySelector("[data-greeting]"), undefined, 20000);
  await A.hydrated();
  const who = await A.evaluate(() => ({ greet: document.querySelector("[data-greeting]")?.textContent, user: document.querySelector("[data-username]")?.textContent }));
  check("…signed in: Casey's profile (name and username)", /Hello, Casey Moor\./.test(who.greet ?? "") && who.user === `@casey_${run}`, who);
  await A.go("/");
  await A.click("a[data-profile]");
  await A.waitFor(() => location.pathname === "/account" && !!document.querySelector("[data-greeting]"), undefined, 15000);
  check("from the landing page, the icon opens Casey's account directly", /Casey Moor/.test((await A.evaluate(() => document.querySelector("[data-greeting]")?.textContent)) ?? ""));
  await A.click("nav[aria-label=Account] a", "Settings");
  await A.waitFor(() => !!document.querySelector("[data-email]"), undefined, 15000);
  check("Settings shows Casey's email", (await A.evaluate(() => document.querySelector("[data-email]").textContent)) === casey.email);

  // ===== 9a. Empty states ======================================================================
  heading("9. Empty states");
  await A.click("nav[aria-label=Account] a", "Profile");
  await A.waitFor(() => !!document.querySelector("[data-count=saved]"), undefined, 15000);
  const counts = await A.evaluate(() => ({ saved: document.querySelector("[data-count=saved]").textContent, playlists: document.querySelector("[data-count=playlists]").textContent }));
  check("profile: no saved songs, no playlists", /^(0 songs|None yet|No songs)/i.test(counts.saved) && /^(0 playlists|None yet|No playlists)/i.test(counts.playlists), counts);
  await A.click("nav[aria-label=Account] a", "Library");
  await A.waitFor(() => /Nothing saved yet/.test(document.querySelector("main")?.textContent ?? ""), undefined, 15000);
  check("library: 'Nothing saved yet'", /Nothing saved yet/.test(await visibleText(A)));
  await A.click("nav[aria-label=Account] a", "Playlists");
  await A.waitFor(() => /No playlists yet/.test(document.querySelector("main")?.textContent ?? ""), undefined, 15000);
  check("playlists: 'No playlists yet' with the create form", /No playlists yet/.test(await visibleText(A)) && (await A.evaluate(() => !!document.querySelector("form[aria-label='New playlist'] input[name=name]"))));
  await A.click("nav[aria-label=Account] a", "Discover");
  await A.waitFor(() => !!document.querySelector("#discover-q"), undefined, 15000);
  await A.hydrated();
  check("Discover before searching: explains what it does", /Search by song or artist/.test(await visibleText(A)));
  await search(A, `nothing ${run}`);
  const empties = await A.evaluate(() => [...document.querySelectorAll(".discover-section")].map((s) => `${s.dataset.source}: ${s.querySelector(".account-intro")?.textContent ?? "-"}`));
  check("a search with no results: each source says so", empties.length === 3 && empties.every((e) => /No (uploaded songs match|results on)/.test(e)), empties);

  // ===== 9b. Loading states ====================================================================
  heading("9. Loading states");
  await A.evaluate((q) => {
    const input = document.querySelector("#discover-q");
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, q);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }, `slow ${run}`);
  await A.click(".discover-form button[type=submit]");
  const busy = await A.waitFor(() => { const l = [...document.querySelectorAll(".discover-section[aria-busy=true]")].map((s) => s.dataset.source); return l.length ? l : null; }, undefined, 5000);
  check("a slow source shows its own loading section (aria-busy) while the others answer", Array.isArray(busy) && busy.includes("spotify") && busy.includes("youtube"), busy);
  const doneSlow = await A.waitFor(() => !document.querySelector(".discover-section[aria-busy=true]") && document.querySelectorAll(".discover-row").length > 0, undefined, 15000);
  check("…then its results", !!doneSlow);
  await A.send("Network.emulateNetworkConditions", { offline: false, latency: 1500, downloadThroughput: -1, uploadThroughput: -1 });
  await A.evaluate(() => { window.__sawSkeleton = false; new MutationObserver(() => { if (document.querySelector(".account-skeleton")) window.__sawSkeleton = true; }).observe(document.body, { subtree: true, childList: true }); });
  await A.click("nav[aria-label=Account] a", "Library");
  await A.waitFor(() => location.pathname === "/account/library" && /Nothing saved yet/.test(document.querySelector("main")?.textContent ?? ""), undefined, 20000);
  const sawSkeleton = await A.evaluate(() => window.__sawSkeleton || false);
  await A.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  check("on a slow connection, an account page shows its loading skeleton, then the content", sawSkeleton);

  // ===== 2. Search results saved to playlists ==================================================
  heading("2. Search results saved to playlists");
  await A.click("nav[aria-label=Account] a", "Discover");
  await A.waitFor(() => !!document.querySelector("#discover-q"), undefined, 15000);
  await search(A, `Ember ${run}`);
  const u1Row = `[data-result=aqsh][data-id="${U.u1.id}"]`;
  const opts = await A.evaluate((sel) => [...document.querySelectorAll(`${sel} .row-add select option`)].map((o) => o.textContent), u1Row);
  check("with no playlists yet, each result still offers 'Add to…' → 'New playlist…'", opts.join("|") === "Add to…|New playlist…", opts);
  await A.evaluate((sel) => { const s = document.querySelector(`${sel} .row-add select`); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(s, "__new"); s.dispatchEvent(new Event("change", { bubbles: true })); }, u1Row);
  await A.waitFor((sel) => !!document.querySelector(`${sel} input[name=newName]`), u1Row, 5000);
  await A.evaluate((sel) => { const i = document.querySelector(`${sel} input[name=newName]`); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(i, "  Evening   walk "); i.dispatchEvent(new Event("input", { bubbles: true })); }, u1Row);
  check("…choosing it asks for a name, and the button becomes 'Create & add'", (await A.evaluate((sel) => document.querySelector(`${sel} .row-add button[type=submit]`).textContent, u1Row)).includes("Create & add"));
  await A.click(`${u1Row} .row-add button[type=submit]`);
  const created = await A.waitFor((sel) => document.querySelector(`${sel} .row-note`)?.textContent ?? null, u1Row, 20000);
  const pl = (await service.from("playlists").select("*").eq("user_id", casey.id)).data ?? [];
  const plId = pl[0]?.id;
  let entries = plId ? await dbEntries(plId) : [];
  check("'Create & add': a new playlist 'Evening walk' for Casey, with that upload in it", /Created “Evening walk” with this song/.test(created ?? "") && pl.length === 1 && pl[0].name === "Evening walk" && entries.length === 1 && entries[0].song_id === U.u1.id, { created, pl, entries: entries.length });
  await A.waitFor((args) => [...document.querySelectorAll(`[data-result=spotify] .row-add select option`)].some((o) => o.value === args), plId, 15000);
  check("…and the new playlist appears in every result's menu", await A.evaluate((id) => [...document.querySelectorAll(".row-add select")].every((s) => [...s.options].some((o) => o.value === id)), plId));
  for (const [sel, what] of [[`[data-result=aqsh][data-id="${U.u2.id}"]`, "another upload"], [`[data-result=spotify][data-id="${SP_ID}"]`, "a Spotify track"], [`[data-result=youtube][data-id="${YT_ID}"]`, "a YouTube video"]]) {
    const note = await addVia(A, sel, plId);
    check(`add ${what} from the search results`, /Added to “Evening walk”/.test(note ?? ""), note);
  }
  entries = await dbEntries(plId);
  check("the database has all four, in the order added", entries.map((e) => e.song_id ?? `${e.source}:${e.external_id}`).join() === [U.u1.id, U.u2.id, `spotify:${SP_ID}`, `youtube:${YT_ID}`].join(), entries.map((e) => e.source));
  // The "New playlist…" name is checked too.
  await A.evaluate((sel) => { const s = document.querySelector(`${sel} .row-add select`); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(s, "__new"); s.dispatchEvent(new Event("change", { bubbles: true })); }, `[data-result=youtube][data-id="${YT_ID}"]`);
  await A.waitFor((sel) => !!document.querySelector(`${sel} input[name=newName]`), `[data-result=youtube][data-id="${YT_ID}"]`, 5000);
  await A.evaluate((sel) => { const i = document.querySelector(`${sel} input[name=newName]`); i.removeAttribute("required"); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(i, "   "); i.dispatchEvent(new Event("input", { bubbles: true })); }, `[data-result=youtube][data-id="${YT_ID}"]`);
  const before = await A.evaluate((sel) => document.querySelector(`${sel} .row-note`)?.dataset.at ?? null, `[data-result=youtube][data-id="${YT_ID}"]`);
  await A.click(`[data-result=youtube][data-id="${YT_ID}"] .row-add button[type=submit]`);
  const blank = await A.waitFor((sel, prev) => { const n = document.querySelector(`${sel} .row-note`); return n && n.dataset.at !== prev ? n.textContent : null; }, [`[data-result=youtube][data-id="${YT_ID}"]`, before], 15000);
  check("'New playlist…' with a blank name is refused; no playlist created", /name/i.test(blank ?? "") && ((await service.from("playlists").select("id").eq("user_id", casey.id)).data ?? []).length === 1, blank);
  await A.shot("01-search-save");

  // ===== 3 + 4. Playback ======================================================================
  heading("3–4. Uploads in the custom player, external songs in their official players");
  await A.click(`${u1Row} .discover-action`);
  const up = await playingTitle(A, U.u1.title);
  const src = await A.evaluate(() => document.querySelector("audio").currentSrc);
  check("an upload from the results plays in the site's own player (its own audio element, from AQSH)", !!up && /\/api\/songs\/|supabase\.co\/storage/.test(src) && (await A.evaluate(() => !document.querySelector("iframe"))), src.slice(0, 90));
  await A.click(`[data-result=spotify][data-id="${SP_ID}"] .discover-action`);
  const spFrame = await A.waitFor(() => document.querySelector("[data-embed=spotify] iframe")?.src ?? null, undefined, 15000);
  check("a Spotify result opens Spotify's official player, and the site player pauses", /^https:\/\/open\.spotify\.com\/embed\/track\/11dFghVXANMlKmJXsNCbNl/.test(spFrame ?? "") && (await audioPaused(A)), spFrame);
  await A.click(`[data-result=youtube][data-id="${YT_ID}"] .discover-action`);
  const ytFrame = await A.waitFor(() => document.querySelector("[data-embed=youtube] iframe")?.src ?? null, undefined, 15000);
  check("a YouTube result opens YouTube's official player (one embed at a time)", /^https:\/\/www\.youtube\.com\/embed\/jNQXAC9IVRw/.test(ytFrame ?? "") && (await A.evaluate(() => document.querySelectorAll(".discover-embed iframe").length === 1)), ytFrame);
  await A.click(`[data-result=youtube][data-id="${YT_ID}"] .discover-action`); // close

  // In the playlist: the sequence moves from the uploads into YouTube's player.
  await A.go(`/account/playlists/${plId}`);
  await A.waitFor(() => document.querySelectorAll("[data-list=playlist] .song-row").length === 4, undefined, 15000);
  const ytEntry = entries.find((e) => e.source === "youtube").id;
  const spEntry = entries.find((e) => e.source === "spotify").id;
  await A.click(`.song-row[data-entry-id="${spEntry}"] .song-play`);
  const stage = await A.waitFor(() => document.querySelector(".playlist-stage[data-source=spotify] iframe")?.src ?? null, undefined, 20000);
  check("in the playlist, a Spotify entry plays in Spotify's player on the page", /open\.spotify\.com\/embed/.test(stage ?? "") && /^Playing 3 of 4/.test((await status(A)) ?? ""), await status(A));
  await A.click(".playlist-session button", "Stop");

  // ===== 7. Player state across navigation ======================================================
  heading("7. The player across navigation");
  await A.waitFor(() => !document.querySelector(".playlist-stage"), undefined, 10000);
  await A.click(`.song-row[data-entry-id="${entries[1].id}"] .song-play`);
  if (!(await playingTitle(A, U.u2.title))) {
    notes.push(`section 7 start: ${JSON.stringify(await A.evaluate(() => { const a = document.querySelector("audio"); return { paused: a.paused, t: a.currentTime, src: a.currentSrc.slice(0, 80), err: a.error?.code ?? null, title: document.querySelector(".player-title")?.textContent ?? null, status: document.querySelector(".playlist-session")?.textContent?.slice(0, 160) ?? null }; }))}`);
    await A.shot("debug-sec7");
  }
  const t0 = (await A.evaluate(() => document.querySelector("audio").currentTime));
  const trail = [];
  const hop = async (label, how) => {
    await how();
    await sleep(1200);
    const s = await A.evaluate(() => { const a = document.querySelector("audio"); return { path: location.pathname, paused: a.paused, t: a.currentTime, title: document.querySelector(".player-title")?.textContent ?? null }; });
    trail.push({ label, ...s });
  };
  await hop("Discover", () => A.click("nav[aria-label=Account] a", "Discover"));
  await hop("Preferences", () => A.click("nav[aria-label=Account] a", "Preferences"));
  await hop("landing page (Home)", () => A.click("header a", "Home"));
  await hop("a missing page", () => A.click("header a", "Work"));
  await hop("profile icon", () => A.click("a[data-profile]"));
  const continuous = trail.every((x, i) => !x.paused && x.title?.includes(U.u2.title) && x.t > (i ? trail[i - 1].t : t0));
  check("the upload keeps playing, uninterrupted, through the account pages, the landing page and a 404 page", continuous, trail.map((x) => `${x.label}: ${x.paused ? "paused" : "playing"} ${x.t.toFixed(1)}s`));
  const at = await A.evaluate(() => document.querySelector("audio").currentTime);
  await A.send("Page.reload");
  await A.waitFor(() => document.readyState === "complete");
  const restored = await A.waitFor((t) => { const a = document.querySelector("audio"); const title = document.querySelector(".player-title")?.textContent ?? ""; return title.includes(t) ? { paused: a.paused, title } : null; }, U.u2.title, 20000);
  check("after a reload: the same song is back in the player, paused (not started by itself)", !!restored && restored.paused, restored);
  // Wait for the player to hydrate and finish sliding in before pressing play.
  await A.waitFor(() => { const btn = document.querySelector(".player .player-icon"); return !!btn && Object.keys(btn).some((k) => k.startsWith("__reactProps")) && document.querySelector(".player").getAnimations().length === 0; }, undefined, 20000);
  await A.click(".player-transport .player-icon[aria-label=Play]");
  const resumed = await A.waitFor((t) => { const a = document.querySelector("audio"); return !a.paused && a.currentTime > t - 5 ? a.currentTime : null; }, at, 15000);
  check("…and pressing play resumes near where it was", !!resumed, { at, resumed });
  await A.click(".player-transport .player-icon[aria-label=Pause]");

  // ===== 5. Playlist changes update the database ===============================================
  heading("5. Playlist changes update the database");
  await A.go(`/account/playlists/${plId}`);
  await A.waitFor(() => document.querySelectorAll("[data-list=playlist] .song-row").length === 4, undefined, 15000);
  await A.click(`.song-row[data-entry-id="${ytEntry}"] button[aria-label^="Remove"]`);
  await A.waitFor((id) => !document.querySelector(`.song-row[data-entry-id="${id}"]`), ytEntry, 15000);
  await A.click(`.song-row[data-entry-id="${spEntry}"] button[aria-label$=" up"]`);
  await A.click(".playlist-order-bar button", "Save order");
  await A.waitFor(() => /Order saved/.test(document.querySelector(".playlist-editor .account-msg")?.textContent ?? ""), undefined, 15000);
  await A.fill({ name: "Evening walk (long)" });
  await A.submitFresh("Rename");
  entries = await dbEntries(plId);
  const plNow = (await service.from("playlists").select("name").eq("id", plId).single()).data;
  check("remove, reorder (saved) and rename are all in the database", entries.map((e) => e.id).join() === [entries.find((e) => e.song_id === U.u1.id)?.id, spEntry, entries.find((e) => e.song_id === U.u2.id)?.id].join() && plNow.name === "Evening walk (long)" && !entries.some((e) => e.id === ytEntry), { names: plNow.name, order: entries.map((e) => e.source) });

  // ===== 6. Preferences remain saved ============================================================
  heading("6. Preferences remain saved");
  await A.go("/account/preferences");
  await A.waitFor(() => !!document.querySelector("input[name=explicit]"), undefined, 15000);
  await A.evaluate(() => { for (const n of ["explicit", "autoplay"]) { const i = document.querySelector(`input[name=${n}]`); if (i.checked) i.click(); } });
  await A.click("form button[type=submit]", "Save preferences");
  await A.waitFor(() => /preferences are saved/i.test(document.querySelector("main")?.textContent ?? ""), undefined, 15000);
  let prof = (await service.from("profiles").select("pref_explicit, pref_autoplay").eq("id", casey.id).single()).data;
  check("explicit songs off, autoplay off: saved", prof.pref_explicit === false && prof.pref_autoplay === false, prof);

  // ===== 8. Authentication errors ==============================================================
  heading("8. Ended sessions are handled");
  await A.go(`/account/discover?q=${encodeURIComponent(`Ember ${run}`)}`);
  await A.waitFor(() => document.querySelectorAll("[data-result=aqsh]").length > 0, undefined, 20000);
  await A.go(`/account/playlists/${plId}`);
  await A.waitFor(() => document.querySelectorAll("[data-list=playlist] .song-row").length === 3, undefined, 15000);
  await A.click(`.song-row[data-entry-id="${spEntry}"] button[aria-label$=" up"]`);
  A.netlog = [];
  // Casey signs out everywhere from another device: this browser's session ends.
  const other = await apiAs(casey.email, casey.password);
  await other.auth.signOut({ scope: "global" });
  await sleep(1000);
  await A.click(".playlist-order-bar button", "Save order");
  const orderErr = await A.waitFor(() => { const m = document.querySelector(".playlist-editor .account-msg[data-tone=error]"); return m ? { text: m.textContent, link: !!m.querySelector("[data-sign-in-again]") } : null; }, undefined, 15000);
  check("Save order after the session ended: 'Your session has ended' with 'Sign in again'; nothing changed", /session has ended/.test(orderErr?.text ?? "") && orderErr.link, orderErr);
  await A.click(`.song-row[data-entry-id="${spEntry}"] button[aria-label^="Remove"]`);
  const rmErr = await A.waitFor((id) => { const n = document.querySelector(`.song-row[data-entry-id="${id}"] .row-note[data-tone=error]`); return n ? { text: n.textContent, link: !!n.querySelector("[data-sign-in-again]") } : null; }, spEntry, 15000);
  if (!rmErr) {
    notes.push(`network: ${A.netlog.join(" | ")}`);
    notes.push(`after Remove: ${JSON.stringify(await A.evaluate(() => ({ path: location.pathname + location.search, rows: document.querySelectorAll("[data-list=playlist] .song-row").length, text: (document.querySelector("main")?.textContent ?? "").slice(0, 300) })))}`);
    await A.shot("debug-remove");
  }
  check("Remove after the session ended: the same message and link; the song stays", /session has ended/.test(rmErr?.text ?? "") && rmErr.link && (await dbEntries(plId)).some((e) => e.id === spEntry), rmErr);
  // The library provider notices too: the player's heart goes (it's only for signed-in listeners).
  await A.click(`.song-row[data-entry-id="${entries.find((e) => e.song_id === U.u1.id).id}"] .song-play`);
  const heartGone = await A.waitFor(() => !document.querySelector(".player-save"), undefined, 15000);
  check("the player keeps working for the signed-out visitor; its heart (save) disappears", !!heartGone && !!(await playingTitle(A, U.u1.title)));
  await A.click(".player-transport .player-icon[aria-label=Pause]");
  // Sign in again, and come back to the same page.
  await A.click("[data-sign-in-again]");
  await A.waitFor(() => location.pathname === "/login", undefined, 15000);
  const nextParam = new URL(BASE + (await A.path())).searchParams.get("next");
  check("'Sign in again' → sign-in page, set to return here", nextParam === `/account/playlists/${plId}`, nextParam);
  await A.hydrated();
  await A.fill({ email: casey.email, password: "wrong-Password-00" });
  await A.submit("Sign in");
  // Scoped to the sign-in form: the playlist page stays mounted (hidden) after client navigation.
  const wrong = await A.waitFor(() => document.querySelector("form:has(input[name=next]) .account-msg[data-tone=error]")?.textContent ?? null, undefined, 15000);
  check("a wrong password: a clear error, still on the sign-in page", !!wrong && (await A.path()).startsWith("/login"), wrong);
  await A.fill({ email: casey.email, password: casey.password });
  await A.submit("Sign in");
  await A.waitFor((id) => location.pathname === `/account/playlists/${id}` && document.querySelectorAll("[data-list=playlist] .song-row").length === 3, plId, 20000);
  check("signed in again: back on the playlist", (await A.path()) === `/account/playlists/${plId}`);
  await A.click(`.song-row[data-entry-id="${spEntry}"] button[aria-label$=" up"]`);
  await A.click(".playlist-order-bar button", "Save order");
  await A.waitFor(() => /Order saved/.test(document.querySelector(".playlist-editor .account-msg")?.textContent ?? ""), undefined, 15000);
  check("…and the change that failed now saves", (await dbEntries(plId))[0].id === spEntry);
  check("the heart is back for the signed-in listener", !!(await A.waitFor(() => !!document.querySelector(".player-save"), undefined, 15000)));
  // Signed out completely: account pages send to sign in, coming back afterwards.
  const anon = await fetch(`${BASE}/account/playlists/${plId}`, { redirect: "manual" });
  check("a visitor without a session opening a playlist URL is sent to sign in (and back)", anon.status === 307 && (anon.headers.get("location") ?? "").includes(`next=%2Faccount%2Fplaylists%2F${plId}`), `${anon.status} ${anon.headers.get("location")}`);
  const api = await fetch(`${BASE}/api/me/library`);
  check("the library API answers a visitor without a session as signed out (no error)", api.ok && (await api.json()).signedIn === false);

  // Preferences survive signing out and in.
  await A.go("/account/preferences");
  await A.waitFor(() => !!document.querySelector("input[name=explicit]"), undefined, 15000);
  check("preferences after signing in again: still off", await A.evaluate(() => !document.querySelector("input[name=explicit]").checked && !document.querySelector("input[name=autoplay]").checked));

  // ===== 1b. Switching accounts in the same browser =============================================
  heading("1. Switching accounts in the same browser");
  await A.go("/account/settings");
  await A.click("form button[type=submit]", "Sign out");
  await A.waitFor(() => location.pathname === "/login", undefined, 20000);
  await A.hydrated();
  await A.fill({ email: drew.email, password: drew.password });
  await A.submit("Sign in");
  await A.waitFor(() => location.pathname === "/account" && !!document.querySelector("[data-greeting]"), undefined, 20000);
  await A.go("/");
  await A.click("a[data-profile]");
  await A.waitFor(() => location.pathname === "/account" && !!document.querySelector("[data-greeting]"), undefined, 15000);
  const drewView = await A.evaluate(() => document.querySelector("[data-greeting]").textContent);
  await A.click("nav[aria-label=Account] a", "Playlists");
  await A.waitFor(() => location.pathname === "/account/playlists" && !!document.querySelector("main #playlists"), undefined, 15000);
  const drewLists = await visibleText(A);
  await A.go(`/account/playlists/${plId}`);
  const notHis = /Nothing here yet/.test(await visibleText(A));
  await A.go("/account/preferences");
  await A.waitFor(() => !!document.querySelector("input[name=explicit]"), undefined, 15000);
  const drewPrefs = await A.evaluate(() => document.querySelector("input[name=explicit]").checked && document.querySelector("input[name=autoplay]").checked);
  check("after switching to Drew: the profile icon opens Drew's account; none of Casey's playlists, playlist URL or preferences show", /Drew Hale/.test(drewView) && /No playlists yet/.test(drewLists) && !/Evening walk/.test(drewLists) && notHis && drewPrefs, { drewView, notHis, drewPrefs });

  check("no page errors", A.pageErrors.length === 0, A.pageErrors.slice(0, 3));
  await A.go(`/account/discover?q=${encodeURIComponent(`Ember ${run}`)}`);
  await A.waitFor(() => document.querySelectorAll("[data-result=aqsh]").length > 0, undefined, 20000);
  await A.shot("02-drew-discover");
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
  check("test listeners, songs, playlists and files removed", Object.values(left).every((v) => v === 0), left);
  writeFileSync(join(out, "integration-results.json"), JSON.stringify({ ranAt: new Date().toISOString(), failures, notes, results }, null, 2));
  for (const n of notes) console.log(`NOTE  ${n}`);
  console.log(`\n${results.filter((r) => r.ok).length}/${results.length} passed`);
  await A?.close();
  stubNext?.kill();
  stubServer.close();
  process.exit(failures ? 1 : 0);
}
