// Phase 4.3: external music search (Spotify, YouTube) and supported playback.
//
//   node docs/screens/phase-4.3/discover-test.mjs
//
// Needs `next build` done, ffmpeg on PATH, and the Supabase keys in .env.local.
//
// Two parts:
//  A. Behaviour, against stand-in Spotify and YouTube servers run by this script (a second
//     `next start` on :3124 pointed at them through SPOTIFY_ACCOUNTS_URL / SPOTIFY_API_URL /
//     YOUTUBE_API_URL). This is the only way to make the sources answer "429", "quota exceeded",
//     "bad key", "token expired", "500" or "too slow" on demand. It checks the results page, the
//     error and rate-limit handling, caching, the per-listener limit, and that no key or token
//     reaches the browser.
//  B. The real APIs, on the normal server (:3123, `next start -p 3123` must be running), with the
//     keys from .env.local: real searches, artwork, and the official Spotify and YouTube embedded
//     players, with playback checked inside them. Without keys, B checks the "not set up" state.
//
// Test songs and listeners are created and deleted.
import { createClient } from "@supabase/supabase-js";
import { execFileSync, spawn } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");
let BASE = "http://localhost:3123";
const REAL_BASE = "http://localhost:3123";
const STUB_BASE = "http://localhost:3124";
const opts = { auth: { persistSession: false, autoRefreshToken: false } };
const service = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY, opts);
const out = resolve("docs/screens/phase-4.3");
mkdirSync(out, { recursive: true });
const run = Date.now().toString(36);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const REAL = { spotify: !!(process.env.SPOTIFY_CLIENT_ID && process.env.SPOTIFY_CLIENT_SECRET), youtube: !!process.env.YOUTUBE_API_KEY };

let failures = 0;
const results = [];
let section = "";
const check = (name, ok, detail = "") => {
  if (!ok) failures++;
  const d = typeof detail === "string" ? detail : JSON.stringify(detail);
  results.push({ section, name, ok: !!ok, detail: d });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${d ? `  (${d.slice(0, 220)})` : ""}`);
};
const skip = (name, why) => { results.push({ section, name, ok: null, detail: `skipped: ${why}` }); console.log(`SKIP  ${name}  (${why})`); };
const heading = (t) => { section = t; console.log(`\n== ${t}`); };

// ---- stand-in Spotify + YouTube ----------------------------------------------------------------
const STUB_SECRET = `stub-spotify-secret-${run}`;
const STUB_KEY = `stub-youtube-key-${run}`;
const stub = { token: 0, spotify: 0, youtube: 0, tokenFail: false, lastKey: null, lastAuth: null, lastParams: null };
const jpeg = (() => { const f = join(mkdtempSync(join(tmpdir(), "disc-")), "a.jpg"); execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "color=c=0xb98aa0:s=64x64", "-frames:v", "1", f]); return readFileSync(f); })();
let STUB_PORT = 0;
const sp = (i, q) => ({
  id: `stubtrack${String(i).padStart(13, "0")}`, name: `${q} — Spotify song ${i}`, duration_ms: 200000 + i * 1000, explicit: i === 2, is_playable: i !== 3,
  external_urls: { spotify: `https://open.spotify.com/track/stubtrack${i}` },
  artists: [{ name: `Stub Artist ${i}`, external_urls: { spotify: `https://open.spotify.com/artist/a${i}` } }, ...(i === 1 ? [{ name: "Guest Singer", external_urls: { spotify: "https://open.spotify.com/artist/g" } }] : [])],
  album: { name: `Stub Album ${i}`, release_date: "2019-05-01", external_urls: { spotify: `https://open.spotify.com/album/b${i}` }, images: [640, 300, 64].map((w) => ({ url: `http://127.0.0.1:${STUB_PORT}/img/${i}-${w}.jpg`, width: w, height: w })) },
});
const yt = (i, q) => ({
  kind: "youtube#searchResult", id: { kind: "youtube#video", videoId: `vid${String(i).padStart(8, "0")}` },
  snippet: { title: `${q} &amp; friends &#39;live&#39; ${i}`, channelId: `UCchan${i}`, channelTitle: `Stub Channel ${i} &amp; Co`, publishedAt: "2021-03-04T00:00:00Z", liveBroadcastContent: "none",
    thumbnails: { default: { url: `http://127.0.0.1:${STUB_PORT}/img/y${i}-d.jpg`, width: 120, height: 90 }, high: { url: `http://127.0.0.1:${STUB_PORT}/img/y${i}-h.jpg`, width: 480, height: 360 } } },
});
const stubServer = createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  const send = (status, body, headers = {}) => { res.writeHead(status, { "content-type": "application/json", ...headers }); res.end(typeof body === "string" ? body : JSON.stringify(body)); };
  if (url.pathname.startsWith("/img/")) { res.writeHead(200, { "content-type": "image/jpeg" }); return res.end(jpeg); }
  if (url.pathname === "/api/token") {
    stub.token++;
    stub.lastAuth = req.headers.authorization;
    if (stub.tokenFail) return send(400, { error: "invalid_client", error_description: "Invalid client" });
    return send(200, { access_token: `stub-token-${stub.token}-${run}`, token_type: "Bearer", expires_in: 3600 });
  }
  if (url.pathname === "/v1/search") {
    stub.spotify++;
    stub.lastParams = Object.fromEntries(url.searchParams);
    const q = url.searchParams.get("q");
    if (!/^Bearer stub-token-/.test(req.headers.authorization ?? "")) return send(401, { error: { status: 401, message: "No token" } });
    // "expired…": the first request for this search is refused as if the token had expired.
    if (q.startsWith("expired") && stub.expiredOnce !== q) { stub.expiredOnce = q; return send(401, { error: { status: 401, message: "The access token expired" } }); }
    if (q.startsWith("spbusy")) return send(429, { error: { status: 429, message: "API rate limit exceeded" } }, { "retry-after": "6" });
    if (q.startsWith("quota")) return send(429, { error: { status: 429, message: "Too many requests", reason: "QUOTA_EXCEEDED" } });
    if (q.startsWith("broken")) return send(500, { error: { status: 500, message: "Server error" } });
    if (q.startsWith("forbidden")) return send(403, { error: { status: 403, message: "Active premium subscription required for the owner of the app." } });
    if (q.startsWith("slow")) await sleep(12000);
    if (q.startsWith("nothing")) return send(200, { tracks: { items: [] } });
    return send(200, { tracks: { items: [1, 2, 3, 4].map((i) => sp(i, q)) } });
  }
  if (url.pathname === "/youtube/v3/search") {
    stub.youtube++;
    stub.lastKey = url.searchParams.get("key");
    stub.lastYtParams = Object.fromEntries(url.searchParams);
    const q = url.searchParams.get("q");
    const gerr = (code, reason, extra = {}) => send(code, { error: { code, message: reason, errors: [{ reason, domain: "youtube.quota" }] } }, extra);
    if (q.startsWith("ratelimit")) return gerr(403, "rateLimitExceeded", { "retry-after": "4" });
    if (q.startsWith("badkey")) return gerr(400, "keyInvalid");
    if (q.startsWith("quota")) return gerr(403, "quotaExceeded");
    if (q.startsWith("nothing")) return send(200, { items: [] });
    return send(200, { items: [1, 2, 3].map((i) => yt(i, q)) });
  }
  send(404, { error: "no route" });
});
await new Promise((r) => stubServer.listen(0, "127.0.0.1", r));
STUB_PORT = stubServer.address().port;
const stubUrl = `http://127.0.0.1:${STUB_PORT}`;

// ---- browsers (CDP) ----------------------------------------------------------------------------
/** A headless Edge with its own profile directory (cookie jar). Reopening the same dir = same browser after a restart. */
async function launch(profileDir, attempt = 1) {
  // A just-closed Edge can hold its profile for a few seconds: wait for its lock to go.
  for (let i = 0; i < 40 && existsSync(join(profileDir, "lockfile")); i++) {
    try { rmSync(join(profileDir, "lockfile")); } catch {}
    await sleep(250);
  }
  const port = 9400 + Math.floor(Math.random() * 500);
  const proc = spawn("C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", ["--headless=new", `--remote-debugging-port=${port}`,
    `--user-data-dir=${profileDir}`, "--no-first-run", "--hide-scrollbars", "--force-color-profile=srgb", "--mute-audio", "--autoplay-policy=no-user-gesture-required", "about:blank"]);
  let target;
  for (let i = 0; i < 100 && !target; i++) { await sleep(200); try { target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === "page"); } catch {} }
  if (!target) {
    proc.kill();
    if (attempt < 3) { await sleep(2000); return launch(profileDir, attempt + 1); }
    throw new Error("Edge didn't start");
  }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener("open", r));
  let mid = 0;
  const pending = new Map();
  const b = { pageErrors: [], consoleErrors: [], documents: [] };
  ws.addEventListener("message", (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); if (m.error) rej(new Error(JSON.stringify(m.error))); else res(m.result); return; }
    if (m.method === "Runtime.exceptionThrown" && !m.sessionId) b.pageErrors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
    if (m.method === "Runtime.consoleAPICalled" && !m.sessionId && m.params.type === "error") b.consoleErrors.push(m.params.args.map((a) => a.value ?? a.description).join(" "));
    if (m.method === "Network.requestWillBeSent" && m.params.type === "Document") b.documents.push(m.params.request.url);
    if (m.method === "Target.attachedToTarget") (b.attached ??= []).push(m.params);
  });
  b.send = (method, params = {}) => new Promise((res, rej) => { const i = ++mid; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
  /** A command for an attached frame (flattened session), e.g. an embedded player's iframe. */
  b.sendTo = (sessionId, method, params = {}) => new Promise((res, rej) => { const i = ++mid; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, sessionId, method, params })); });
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
/** Run a search the way a listener does: type, choose where, press Search (client navigation). */
async function search(b, q, where = "all") {
  await b.evaluate((q, where) => {
    const input = document.querySelector("#discover-q");
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, q);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    document.querySelector("#discover-in").value = where;
  }, q, where);
  await b.evaluate(() => { const r = document.querySelector(".discover-results"); if (r) r.__old = true; });
  await b.click(".discover-form button[type=submit]");
  // A new results element (keyed by the search) that has finished loading.
  await b.waitFor((q) => { const r = document.querySelector(".discover-results"); return !!r && !r.__old && r.dataset.query === q.replace(/\s+/g, " ").trim() && !r.querySelector("[aria-busy=true]"); }, q, 30000);
  await sleep(150);
}
/** What the page shows, per section. */
const shown = (b) => b.evaluate(() => Object.fromEntries([...document.querySelectorAll(".discover-section")].map((s) => [s.dataset.source, {
  error: s.querySelector("[data-error-kind]") ? { kind: s.querySelector("[data-error-kind]").dataset.errorKind, text: s.querySelector("[data-error-kind]").textContent } : null,
  empty: s.querySelector(".account-intro")?.textContent ?? null,
  rows: [...s.querySelectorAll(".discover-row")].map((r) => ({
    source: r.dataset.result, id: r.dataset.id,
    title: r.querySelector(".song-title")?.textContent, artist: r.querySelector(".song-artist")?.textContent,
    artistLinks: [...r.querySelectorAll(".discover-credit")].map((a) => a.href),
    detail: r.querySelector(".discover-detail")?.textContent ?? null,
    art: r.querySelector(".discover-art img")?.src ?? null, artLoaded: !!r.querySelector(".discover-art img")?.naturalWidth,
    tag: r.querySelector(".source-tag")?.textContent, explicit: !!r.querySelector(".song-explicit"),
    time: r.querySelector(".song-time")?.textContent,
    action: r.querySelector(".discover-action")?.textContent ?? null, unavailable: r.textContent.includes("Not available here"),
    open: r.querySelector(".discover-open") ? { href: r.querySelector(".discover-open").href, target: r.querySelector(".discover-open").target, rel: r.querySelector(".discover-open").rel } : null,
  })),
}])));
const users = [];
async function createUser(tag, password) {
  const email = `discover-test-${run}-${tag}@example.com`;
  const { data, error } = await service.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { display_name: tag } });
  if (error) throw error;
  users.push(data.user.id);
  return { email, password, id: data.user.id };
}
/** Start `next start` on a port with extra env, and wait until it answers. */
async function startServer(port, env) {
  const proc = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-p", String(port)], { env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
  proc.log = "";
  proc.stdout.on("data", (d) => (proc.log += d));
  proc.stderr.on("data", (d) => (proc.log += d));
  for (let i = 0; i < 60; i++) { await sleep(500); try { if ((await fetch(`http://localhost:${port}/`)).ok) return proc; } catch {} }
  throw new Error("server didn't start:\n" + proc.log);
}
/** All text the browser received for this page: the HTML and every script it loaded. */
async function everythingTheBrowserGot(b) {
  return b.evaluate(async () => {
    const urls = [location.href, ...performance.getEntriesByType("resource").map((e) => e.name).filter((u) => u.startsWith(location.origin) && /\.js(\?|$)/.test(u))];
    const texts = await Promise.all(urls.map(async (u) => { try { return await (await fetch(u)).text(); } catch { return ""; } }));
    return { urls: urls.length, text: texts.join("\n") + document.documentElement.outerHTML };
  });
}

const made = { songs: [], artists: [] };
let stubNext = null;
let A = null;
try {
  heading("Setup");
  const { data: artist, error: aErr } = await service.from("artists").insert({ slug: `discover-artist-${run}`, name: `Harbourline ${run}` }).select().single();
  if (aErr) throw aErr;
  made.artists.push(artist.id);
  const local = { title: `Harbour Song ${run}` };
  {
    const { data: song, error } = await service.from("songs").insert({ slug: `discover-song-${run}`, title: local.title, artist_id: artist.id }).select().single();
    if (error) throw error;
    made.songs.push(song.id);
    local.id = song.id;
    const f = join(mkdtempSync(join(tmpdir(), "disc-a-")), "t.mp3");
    execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=330:duration=20", "-b:a", "128k", f]);
    const bytes = readFileSync(f);
    const path = `songs/${song.id}/audio-${run}.mp3`;
    if ((await service.storage.from("audio").upload(path, bytes, { contentType: "audio/mpeg" })).error) throw new Error("upload");
    await service.from("songs").update({ audio_path: path, audio_mime_type: "audio/mpeg", audio_size_bytes: bytes.length, duration_ms: 20000, status: "published", published_at: null }).eq("id", song.id);
  }
  await sleep(3500);
  const alice = await createUser("alice", "alice-Password-41");
  const bob = await createUser("bob", "bob-Password-77");
  check("an uploaded song (real MP3) and two listeners", made.songs.length === 1 && users.length === 2);
  stubNext = await startServer(3124, {
    SPOTIFY_CLIENT_ID: `stub-client-${run}`, SPOTIFY_CLIENT_SECRET: STUB_SECRET, SPOTIFY_ACCOUNTS_URL: stubUrl, SPOTIFY_API_URL: stubUrl,
    YOUTUBE_API_KEY: STUB_KEY, YOUTUBE_API_URL: `${stubUrl}/youtube/v3`, SPOTIFY_MARKET: "GB",
  });
  check("second server started against the stand-in Spotify and YouTube", !!stubNext);

  // =========================================================================================
  // A. Behaviour (stand-in sources)
  // =========================================================================================
  BASE = STUB_BASE;
  A = await launch(mkdtempSync(join(tmpdir(), "disc-a-")));
  heading("A1. Access");
  const anon = await fetch(`${STUB_BASE}/account/discover?q=x`, { redirect: "manual" });
  check("signed out: Discover → sign in (searching spends the sources' allowances, so it's for listeners)", anon.status === 307 && anon.headers.get("location").includes("/login?next=%2Faccount%2Fdiscover"), `${anon.status} ${anon.headers.get("location")}`);
  await signIn(A, alice.email, alice.password);
  await A.click("nav[aria-label=Account] a", "Discover");
  await A.waitFor(() => location.pathname === "/account/discover" && !!document.querySelector("#discover-q"));
  await A.hydrated();
  check("Discover is in the account navigation (profile icon → Discover)", (await A.evaluate(() => document.querySelector("nav[aria-label=Account] a[aria-current=page]")?.textContent)) === "Discover");
  check("before searching: what it does, nothing fetched", /Search by song or artist/.test(await A.evaluate(() => document.querySelector("main").textContent)) && stub.spotify + stub.youtube === 0);

  heading("A2. Results: title, artist, artwork, source");
  const q1 = `Harbour ${run}`;
  await search(A, q1);
  let s = await shown(A);
  check("three separate sections: On AQSH, Spotify, YouTube", Object.keys(s).join() === "aqsh,spotify,youtube", Object.keys(s));
  check("the URL holds the search (reload/share)", (await A.path()) === `/account/discover?q=${encodeURIComponent(q1).replace(/%20/g, "+")}&in=all`, await A.path());
  const L = s.aqsh.rows[0];
  check("AQSH: the uploaded song, tagged 'AQSH upload', plays in the site player", s.aqsh.rows.length === 1 && L.title === local.title && L.artist === artist.name && L.tag === "AQSH upload" && L.action === "Play" && !L.open, L);
  const S1 = s.spotify.rows[0];
  check("Spotify: title, artists (linked), album · year, artwork, duration, source tag", S1.title === `${q1} — Spotify song 1` && S1.artist === "Stub Artist 1, Guest Singer" && S1.artistLinks.length === 2 && S1.detail === "Stub Album 1 · 2019" && /\/img\/1-300\.jpg$/.test(S1.art) && S1.artLoaded && S1.time === "3:21" && S1.tag === "Spotify · external", S1);
  check("Spotify: explicit marked; a track not playable in the market says so", s.spotify.rows[1].explicit && s.spotify.rows[2].unavailable && !s.spotify.rows[2].action, s.spotify.rows.map((r) => [r.explicit, r.unavailable]));
  check("Spotify: 'Open in Spotify' to the track, new tab, noopener", S1.open?.href === "https://open.spotify.com/track/stubtrack1" && S1.open.target === "_blank" && /noopener/.test(S1.open.rel));
  const Y1 = s.youtube.rows[0];
  check("YouTube: title and channel (HTML entities decoded), year, thumbnail, source tag", Y1.title === `${q1} & friends 'live' 1` && /Stub Channel 1 & Co/.test(Y1.artist) && Y1.detail === "Published 2021" && /y1-h\.jpg$/.test(Y1.art) && Y1.artLoaded && Y1.tag === "YouTube · external" && Y1.action === "Watch", Y1);
  check("YouTube: 'Open on YouTube' to the video", Y1.open?.href === "https://www.youtube.com/watch?v=vid00000001");
  check("server asked Spotify for 10 tracks in the configured market; YouTube for embeddable music videos", stub.lastParams?.limit === "10" && stub.lastParams.type === "track" && stub.lastParams.market === "GB" && stub.lastYtParams?.videoEmbeddable === "true" && stub.lastYtParams.videoCategoryId === "10" && stub.lastYtParams.type === "video", { sp: stub.lastParams, yt: { ...stub.lastYtParams, key: "…" } });
  check("each source says what it is and how it plays", await A.evaluate(() => /preview of up to 30 seconds/.test(document.querySelector("[data-source=spotify] .discover-attribution")?.textContent) && /YouTube's own player/.test(document.querySelector("[data-source=youtube] .discover-attribution")?.textContent)));
  await A.shot("01-results");

  heading("A3. Supported playback");
  const before = A.requests?.length ?? 0;
  check("no Spotify or YouTube player is loaded until asked", await A.evaluate(() => !document.querySelector(".discover-embed") && !performance.getEntriesByType("resource").some((e) => /open\.spotify\.com|youtube\.com\/embed/.test(e.name))));
  await A.click(`[data-result=aqsh] .discover-action`);
  const sitePlaying = await A.waitFor((t) => { const a = document.querySelector("audio"); return !a.paused && a.currentTime > 0.2 && document.querySelector(".player-title")?.textContent.includes(t); }, local.title, 15000);
  check("AQSH upload: plays in the site player (full song, our own file)", !!sitePlaying);
  await A.click(`[data-result=spotify][data-id="${S1.id}"] .discover-action`);
  let emb = await A.evaluate(() => { const f = document.querySelector("[data-embed=spotify] iframe"); return f && { src: f.src, allow: f.getAttribute("allow"), h: f.getBoundingClientRect().height }; });
  check("Spotify 'Play': Spotify's official Embed player opens for that track", emb?.src === `https://open.spotify.com/embed/track/${S1.id}?utm_source=generator` && /encrypted-media/.test(emb.allow) && emb.h === 152, emb);
  check("…and the site player pauses (one thing at a time)", await A.evaluate(() => document.querySelector("audio").paused));
  await A.click(`[data-result=youtube][data-id="${Y1.id}"] .discover-action`);
  emb = await A.evaluate(() => { const f = document.querySelector("[data-embed=youtube] iframe"); const r = f?.getBoundingClientRect(); return f && { src: f.src, ref: f.referrerPolicy, w: r.width, h: r.height, spotifyOpen: !!document.querySelector("[data-embed=spotify]") }; });
  const ytUrl = emb && new URL(emb.src);
  check("YouTube 'Watch': YouTube's own embedded player, visible (≥ 200×200, 16:9), with origin", ytUrl?.origin === "https://www.youtube.com" && ytUrl.pathname === `/embed/${Y1.id}` && ytUrl.searchParams.get("origin") === STUB_BASE && emb.w >= 200 && emb.h >= 200 && Math.abs(emb.w / emb.h - 16 / 9) < 0.05 && emb.ref === "strict-origin-when-cross-origin", emb);
  check("…no autoplay parameter: playback starts only from YouTube's own play button", !ytUrl?.searchParams.has("autoplay"));
  // Phase 4.5: one embed open on the page at a time (opening YouTube closes Spotify's).
  check("…one embed open at a time: opening YouTube closed Spotify's", emb?.spotifyOpen === false);
  await A.click(".player-transport .player-icon[aria-label=Play]");
  await A.waitFor(() => !document.querySelector(".discover-embed"), undefined, 8000);
  check("starting the site player closes the open embeds", await A.evaluate(() => !document.querySelector(".discover-embed") && !document.querySelector("audio").paused));
  await A.click(".player-transport .player-icon[aria-label=Pause]");

  heading("A4. Credentials stay on the server");
  const got = await everythingTheBrowserGot(A);
  check(`no secret, key or token in the page or its ${got.urls} scripts`, ![STUB_SECRET, STUB_KEY, `stub-token-`, "SPOTIFY_CLIENT_SECRET", "YOUTUBE_API_KEY"].some((x) => got.text.includes(x)), got.urls);
  check("the browser never called Spotify's or Google's APIs itself", await A.evaluate(() => !performance.getEntriesByType("resource").some((e) => /api\.spotify\.com|accounts\.spotify\.com|googleapis\.com/.test(e.name))));
  check("the server sent them: Basic auth with the secret for the token, the key to YouTube", stub.lastAuth === `Basic ${Buffer.from(`stub-client-${run}:${STUB_SECRET}`).toString("base64")}` && stub.lastKey === STUB_KEY);
  const builtSecretNames = (() => { const hits = []; const walk = (d) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else if (/\.js$/.test(f) && /SPOTIFY_CLIENT_SECRET|YOUTUBE_API_KEY|accounts\.spotify\.com\/api\/token/.test(readFileSync(p, "utf8"))) hits.push(f); } }; walk(".next/static"); return hits; })();
  check("the built browser bundles contain no credential names or the token endpoint", builtSecretNames.length === 0, builtSecretNames);

  heading("A5. Caching and validation");
  let counts = { sp: stub.spotify, yt: stub.youtube };
  await search(A, `  harbour   ${run.toUpperCase()} `);
  check("the same search again (any case, extra spaces): answered from cache, no new upstream calls", stub.spotify === counts.sp && stub.youtube === counts.yt && (await shown(A)).spotify.rows.length === 4, { counts, now: { sp: stub.spotify, yt: stub.youtube } });
  await search(A, `only spotify ${run}`, "spotify");
  s = await shown(A);
  check("'Search in: Spotify' asks only Spotify", Object.keys(s).join() === "spotify" && stub.youtube === counts.yt);
  await search(A, `nothing ${run}`);
  s = await shown(A);
  check("no matches: each section says so", /No uploaded songs match/.test(s.aqsh.empty) && /No results on Spotify/.test(s.spotify.empty) && /No results on YouTube/.test(s.youtube.empty), s);
  await A.go(`/account/discover?q=${"x".repeat(101)}`);
  check("an over-long search is refused without calling anyone", /under 100 characters/.test(await A.evaluate(() => document.querySelector("main").textContent)));
  await A.go(`/account/discover?q=${encodeURIComponent("100%_off")}&in=aqsh`);
  check("SQL wildcards in a search are literal (no song matches '100%_off')", /No uploaded songs match/.test(await A.evaluate(() => document.querySelector("[data-source=aqsh]")?.textContent ?? "")));

  heading("A6. API errors and rate limits");
  await A.go("/account/discover");
  await search(A, `spbusy ${run}`);
  s = await shown(A);
  check("Spotify 429: 'busy, try again in 6 seconds', other sections unaffected", s.spotify.error?.kind === "rate-limited" && /busy\. Try again in 6 seconds/.test(s.spotify.error.text) && s.youtube.rows.length === 3 && s.aqsh, s.spotify);
  counts = { sp: stub.spotify };
  await search(A, `after ratelimit ${run}`, "spotify");
  s = await shown(A);
  check("…while it cools down, Spotify isn't asked again", s.spotify.error?.kind === "rate-limited" && stub.spotify === counts.sp, { calls: stub.spotify - counts.sp });
  await sleep(6500);
  await search(A, `after cooldown ${run}`, "spotify");
  check("…and after Retry-After it searches again", (await shown(A)).spotify.rows.length === 4);
  const tokensBefore = stub.token;
  await search(A, `expired ${run}`, "spotify");
  check("expired token (401): a new token is fetched once and the search succeeds", (await shown(A)).spotify.rows.length === 4 && stub.token === tokensBefore + 1, { tokens: stub.token - tokensBefore });
  await search(A, `broken ${run}`, "spotify");
  s = await shown(A);
  check("Spotify 500: 'isn't available right now', not cached (asked again next time)", s.spotify.error?.kind === "unavailable" && /isn't available right now/.test(s.spotify.error.text));
  counts = { sp: stub.spotify };
  await search(A, `broken ${run}`, "all");
  check("…the failed search was not cached", stub.spotify === counts.sp + 1);
  await search(A, `forbidden ${run}`, "spotify");
  s = await shown(A);
  check("Spotify 403 (e.g. the app owner's Premium lapsed): a clear message", s.spotify.error?.kind === "unavailable" && /refused the search/.test(s.spotify.error.text), s.spotify.error);
  await A.evaluate((q) => {
    const input = document.querySelector("#discover-q");
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, q);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    document.querySelector("#discover-in").value = "all";
  }, `slow ${run}`);
  const t0 = Date.now();
  await A.click(".discover-form button[type=submit]");
  const ytFirst = await A.waitFor(() => document.querySelectorAll("[data-source=youtube] .discover-row").length === 3 && !!document.querySelector("[data-source=spotify][aria-busy=true]"), undefined, 8000);
  console.log(`      YouTube shown after ${Date.now() - t0} ms`);
  check("a slow source doesn't hold the page: YouTube shows while Spotify still loads", !!ytFirst);
  await A.waitFor(() => !!document.querySelector("[data-source=spotify] [data-error-kind]"), undefined, 20000);
  s = await shown(A);
  check("…Spotify gives up after 8 s: 'Couldn't reach Spotify'", s.spotify.error?.kind === "unavailable" && /Couldn't reach Spotify/.test(s.spotify.error.text) && Date.now() - t0 < 11000, { ms: Date.now() - t0, e: s.spotify.error });
  stub.tokenFail = true;
  await search(A, `expired again ${run}`, "spotify");
  s = await shown(A);
  check("credentials refused by Spotify: 'isn't set up correctly'", s.spotify.error?.kind === "unavailable" && /isn't set up correctly/.test(s.spotify.error.text), s.spotify.error);
  stub.tokenFail = false;
  await search(A, `ratelimit ${run}`, "youtube");
  s = await shown(A);
  check("YouTube rateLimitExceeded: 'busy, try again', with its Retry-After", s.youtube.error?.kind === "rate-limited" && /Try again in 4 seconds/.test(s.youtube.error.text), s.youtube.error);
  await sleep(4500);
  await search(A, `badkey ${run}`, "youtube");
  s = await shown(A);
  check("YouTube keyInvalid: 'isn't set up correctly'", s.youtube.error?.kind === "unavailable" && /isn't set up correctly/.test(s.youtube.error.text), s.youtube.error);
  check("the key isn't in the server log", !stubNext.log.includes(STUB_KEY) && !stubNext.log.includes(STUB_SECRET));
  await A.shot("02-errors");

  heading("A7. Per-listener limit");
  const B = await launch(mkdtempSync(join(tmpdir(), "disc-b-")));
  BASE = STUB_BASE;
  await signIn(B, bob.email, bob.password);
  await B.go("/account/discover");
  const kinds = await B.evaluate(async (run) => {
    const out = [];
    for (let i = 0; i < 21; i++) {
      const html = await (await fetch(`/account/discover?in=youtube&q=${encodeURIComponent(`bob ${run} ${i}`)}`)).text();
      out.push(/data-error-kind="rate-limited"/.test(html) ? "limited" : /discover-row/.test(html) ? "ok" : "other");
    }
    return out;
  }, run);
  if (kinds[0] !== "ok") { // say what the page was, not just "other"
    const d = await B.evaluate(async (run) => { const r = await fetch(`/account/discover?in=youtube&q=${encodeURIComponent(`bob ${run} 0`)}`); const t = await r.text(); return { status: r.status, url: r.url, len: t.length, title: t.match(/<title>[^<]*/)?.[0], digest: t.match(/data-dgst="[^"]*"|NEXT_[A-Z_]+[^"<]{0,80}/g)?.slice(0, 4), main: t.match(/<main[\s\S]{0,20000}/)?.[0].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").slice(0, 300) }; }, run);
    console.log("INFO ", JSON.stringify(d), "cookies", (await B.cookies?.())?.length, "\nINFO  server log:", stubNext.log.slice(-2500));
  }
  check("20 new searches in 10 minutes per listener, then 'You've searched a lot just now'", kinds.slice(0, 20).every((k) => k === "ok") && kinds[20] === "limited", kinds.join(","));
  await B.go(`/account/discover?in=youtube&q=${encodeURIComponent(`bob ${run} 3`)}`);
  check("…a search already made still answers (from cache)", (await B.evaluate(() => document.querySelectorAll("[data-source=youtube] .discover-row").length)) === 3);
  await search(A, `alice after bob ${run}`, "youtube");
  check("…other listeners aren't affected", (await shown(A)).youtube.rows.length === 3);
  await B.close();

  heading("A8. Daily quotas (last: they stop a source until the reset)");
  await search(A, `quota ${run}`);
  s = await shown(A);
  check("Spotify QUOTA_EXCEEDED: 'reached its limit for now'", s.spotify.error?.kind === "quota" && /reached its limit for now/.test(s.spotify.error.text), s.spotify.error);
  check("YouTube quotaExceeded: 'daily limit… resets in about N hours' (midnight Pacific)", s.youtube.error?.kind === "quota" && /daily limit\. It resets in (about \d+ hours|\d+ minutes)/.test(s.youtube.error.text), s.youtube.error);
  check("…the uploaded songs still search fine", !!s.aqsh && !s.aqsh.error);
  counts = { sp: stub.spotify, yt: stub.youtube };
  await search(A, `fresh after quota ${run}`);
  s = await shown(A);
  check("…and neither source is asked again until then", s.spotify.error?.kind === "quota" && s.youtube.error?.kind === "quota" && stub.spotify === counts.sp && stub.youtube === counts.yt);

  heading("A9. Mobile");
  await A.viewport(390, 844, true);
  await A.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  await A.go(`/account/discover?q=${encodeURIComponent(q1)}`);
  await A.waitFor(() => document.querySelectorAll(".discover-row").length >= 3);
  await A.click(`[data-result=youtube] .discover-action`);
  const m = await A.evaluate(() => { const f = document.querySelector("[data-embed=youtube] iframe").getBoundingClientRect(); return {
    overflow: document.documentElement.scrollWidth > innerWidth, w: f.width, h: f.height,
    small: [...document.querySelectorAll("main button:not(:disabled), main select, main input")].filter((e) => e.getClientRects().length && e.getBoundingClientRect().height < 44).map((e) => e.textContent || e.name),
  }; });
  check("mobile: no sideways scroll, 44 px controls, YouTube player still ≥ 200×200", !m.overflow && m.small.length === 0 && m.w >= 200 && m.h >= 200, m);
  await A.shot("03-mobile");
  await A.viewport(1440, 900);
  await A.send("Emulation.setTouchEmulationEnabled", { enabled: false });
  check("no page errors (stand-in part)", A.pageErrors.length === 0, A.pageErrors);
  await A.close();
  A = null;

  // =========================================================================================
  // B. The real APIs
  // =========================================================================================
  heading("B. Real Spotify and YouTube (server on :3123, keys from .env.local)");
  BASE = REAL_BASE;
  let realUp = false;
  try { realUp = (await fetch(REAL_BASE + "/")).ok; } catch {}
  if (!realUp) {
    check("the normal server is running on :3123", false, "start it with `npx next start -p 3123`");
  } else {
    A = await launch(mkdtempSync(join(tmpdir(), "disc-r-")));
    await A.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true });
    await signIn(A, alice.email, alice.password);
    await A.go("/account/discover");
    const realQuery = "Daft Punk Get Lucky";
    await search(A, realQuery);
    await A.waitFor(() => [...document.querySelectorAll(".discover-art img")].every((i) => i.complete && i.naturalWidth > 0), undefined, 15000); // covers come from the internet
    s = await shown(A);
    await A.shot("04-real-results");
    for (const source of ["spotify", "youtube"]) {
      const name = source === "spotify" ? "Spotify" : "YouTube";
      if (!REAL[source]) {
        check(`${name}: without keys the page says it isn't set up (and nothing breaks)`, s[source]?.error?.kind === "not-configured" && /isn't set up on this site yet/.test(s[source].error.text), s[source]);
        skip(`${name}: real search and playback`, `${source === "spotify" ? "SPOTIFY_CLIENT_ID/SECRET" : "YOUTUBE_API_KEY"} not in .env.local`);
        continue;
      }
      const rows = s[source]?.rows ?? [];
      check(`${name}: real results with title, artist, artwork and source`, rows.length > 0 && rows.every((r) => r.title && r.artist && r.tag === `${name} · external` && r.open?.href) && rows.filter((r) => r.art).every((r) => r.artLoaded) && rows.some((r) => r.art), s[source]?.error ?? rows.slice(0, 2));
      check(`${name}: results match the search`, rows.some((r) => /get lucky/i.test(r.title) && /daft punk/i.test(r.artist + r.title)), rows.slice(0, 3).map((r) => `${r.title} / ${r.artist}`));
    }
    // Inside the official players: attach to their frames and look at the media element.
    const frameSession = async (re) => {
      for (let i = 0; i < 60; i++) {
        // A frame can attach before it has an address, so ask the frame itself.
        for (const x of A.attached ?? []) {
          const href = re.test(x.targetInfo.url) ? x.targetInfo.url : await A.sendTo(x.sessionId, "Runtime.evaluate", { expression: "location.href", returnByValue: true }).then((r) => r.result?.value ?? "", () => "");
          if (re.test(href)) return x.sessionId;
        }
        await sleep(250);
      }
      return null;
    };
    const inFrame = async (sid, fn) => {
      const r = await A.sendTo(sid, "Runtime.evaluate", { expression: `(${fn})()`, returnByValue: true, awaitPromise: true });
      return r.result?.value;
    };
    if (REAL.spotify && s.spotify?.rows?.length) {
      const row = s.spotify.rows.find((r) => r.action === "Play");
      await A.click(`[data-result=spotify][data-id="${row.id}"] .discover-action`);
      const sid = await frameSession(/open\.spotify\.com\/embed\/track/);
      check("Spotify: the official Embed loads for the track", !!sid);
      if (sid) {
        await A.sendTo(sid, "Runtime.enable");
        const ready = await (async () => { for (let i = 0; i < 60; i++) { const v = await inFrame(sid, () => !!document.querySelector("[data-testid=play-pause-button], button[aria-label=Play], button[title=Play]")); if (v) return true; await sleep(250); } return false; })();
        check("Spotify: the embed shows its play button", ready);
        // Press Spotify's own play button with a real click at its position on the page.
        const box = await inFrame(sid, () => { const b = document.querySelector("[data-testid=play-pause-button], button[aria-label=Play], button[title=Play]"); const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
        const frameBox = await A.evaluate(() => { const r = document.querySelector("[data-embed=spotify] iframe").getBoundingClientRect(); return { x: r.left, y: r.top }; });
        for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await A.send("Input.dispatchMouseEvent", { type, x: frameBox.x + box.x, y: frameBox.y + box.y, button: "left", clickCount: type === "mouseMoved" ? 0 : 1 });
        // Spotify keeps its audio element out of the page, so go by its own button: "Pause" while playing, and still so 3 s later.
        const playing = () => inFrame(sid, () => [...document.querySelectorAll("button")].some((b) => b.getAttribute("aria-label") === "Pause"));
        let on = false; for (let i = 0; i < 60 && !on; i++) { on = await playing(); if (!on) await sleep(250); }
        await sleep(3000);
        check("Spotify: pressing its play button plays in Spotify's player (a preview when not signed in to Spotify)", on && (await playing()), { on });
      }
    }
    if (REAL.youtube && s.youtube?.rows?.length) {
      const row = s.youtube.rows[0];
      await A.click(`[data-result=youtube][data-id="${row.id}"] .discover-action`);
      const sid = await frameSession(/youtube\.com\/embed\//);
      check("YouTube: the official embedded player loads for the video", !!sid);
      if (sid) {
        await A.sendTo(sid, "Runtime.enable");
        await (async () => { for (let i = 0; i < 60; i++) { if (await inFrame(sid, () => !!document.querySelector("video") && !!document.querySelector(".ytp-large-play-button, .ytp-play-button"))) return; await sleep(250); } })();
        // YouTube's own big play button, pressed with a real click.
        const box = await inFrame(sid, () => { const b = document.querySelector(".ytp-large-play-button") ?? document.querySelector(".ytp-play-button"); const r = b?.getBoundingClientRect(); return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null; });
        const frameBox = await A.evaluate(() => { const r = document.querySelector("[data-embed=youtube] iframe").getBoundingClientRect(); return { x: r.left, y: r.top }; });
        if (box) for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await A.send("Input.dispatchMouseEvent", { type, x: frameBox.x + box.x, y: frameBox.y + box.y, button: "left", clickCount: type === "mouseMoved" ? 0 : 1 });
        const media = await (async () => { for (let i = 0; i < 80; i++) { const v = await inFrame(sid, () => { const m = document.querySelector("video"); return m && !m.paused && m.currentTime > 0.5 ? { t: m.currentTime } : null; }); if (v) return v; await sleep(250); } return await inFrame(sid, () => { const m = document.querySelector("video"); return { paused: m?.paused, t: m?.currentTime, err: document.querySelector(".ytp-error")?.textContent ?? null }; }); })();
        check("YouTube: pressing its play button plays the video in YouTube's player", media && media.t > 0.5 && media.paused !== true, media);
        await A.shot("05-real-youtube");
      }
    }
    const got2 = await everythingTheBrowserGot(A);
    const secrets = [process.env.SPOTIFY_CLIENT_SECRET, process.env.YOUTUBE_API_KEY].filter(Boolean);
    check("real keys: none of them in the page or its scripts", secrets.every((x) => !got2.text.includes(x)), `${secrets.length} keys checked`);
    check("no page errors (real part)", A.pageErrors.length === 0, A.pageErrors);
  }
} catch (e) {
  check("test ran to completion", false, String(e?.stack ?? e));
  try { console.log("INFO  at", await A.evaluate(() => location.href + " :: " + document.body.innerText.slice(0, 500)), "cookies", (await A.cookies?.())?.length); } catch {}
  try { console.log("INFO  server log:", stubNext.log.slice(-4000)); } catch {}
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
  const left = { users: data.users.filter((u) => u.email?.includes(run)).length, songs: ((await service.from("songs").select("id").like("slug", `%-${run}`)).data ?? []).length };
  check("test listeners, song and files removed", left.users === 0 && left.songs === 0, left);
  writeFileSync(join(out, "discover-results.json"), JSON.stringify({ ranAt: new Date().toISOString(), real: REAL, failures, results }, null, 2));
  const skipped = results.filter((r) => r.ok === null).length;
  console.log(`\n${results.filter((r) => r.ok).length}/${results.length - skipped} passed${skipped ? `, ${skipped} skipped` : ""}`);
  await A?.close();
  stubNext?.kill();
  stubServer.close();
  process.exit(failures ? 1 : 0);
}
