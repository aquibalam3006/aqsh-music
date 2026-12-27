// Phase 5.4: responsive and performance audit of the whole site, against the real Supabase project.
//
//   node docs/screens/phase-5.4/audit.mjs <label>
//
// Starts its own `next start` on :3126 (stopped at the end). Creates a real listener with 20
// playlist songs and two published songs with full-size (2000 × 2000) covers, then measures every
// public and account page at desktop, laptop, tablet (both ways) and mobile (two sizes, touch):
// horizontal overflow, layout shifts (CLS), LCP, long tasks, bytes by type, oversized images, the
// size and visibility of the profile and player controls. Plus: animation frame timing, touch
// taps, reduced motion, audio loading, requests while browsing, and server time of the per-visitor
// APIs. Writes docs/screens/phase-5.4/audit-<label>.json and prints a summary. Deletes everything.
import { createClient } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";
import { execFileSync, spawn } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");
const BASE = "http://localhost:3126";
const SB_URL = process.env.SUPABASE_URL;
const PUB = process.env.SUPABASE_PUBLISHABLE_KEY ?? process.env.SUPABASE_ANON_KEY;
const opts = { auth: { persistSession: false, autoRefreshToken: false } };
const service = createClient(SB_URL, process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY, opts);
const out = resolve("docs/screens/phase-5.4");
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
    b.onEvent?.(m);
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
async function startServer(port, env) {
  const proc = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-p", String(port)], { env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
  proc.log = "";
  proc.stdout.on("data", (d) => (proc.log += d));
  proc.stderr.on("data", (d) => (proc.log += d));
  for (let i = 0; i < 60; i++) { await sleep(500); try { if ((await fetch(`http://localhost:${port}/`)).ok) return proc; } catch {} }
  throw new Error("server didn't start:\n" + proc.log);
}
// ---- Phase 5.4 audit -----------------------------------------------------------------------------
const LABEL = process.argv[2] ?? "audit";
/** pages | special | all: the parts to run (each part fits in a few minutes). */
const PART = process.argv[3] ?? "all";
const ALNUM = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
const rid = (n) => Array.from({ length: n }, () => ALNUM[Math.floor(Math.random() * ALNUM.length)]).join("");
const made = { artists: [], songs: [] };
const users = [];
let server = null;
let A = null;

const VIEWPORTS = [
  { name: "desktop", w: 1920, h: 1080, dpr: 1, touch: false },
  { name: "laptop", w: 1366, h: 768, dpr: 1, touch: false },
  { name: "tablet-landscape", w: 1024, h: 768, dpr: 2, touch: true },
  { name: "tablet-portrait", w: 768, h: 1024, dpr: 2, touch: true },
  { name: "mobile", w: 390, h: 844, dpr: 3, touch: true },
  { name: "small-mobile", w: 320, h: 640, dpr: 2, touch: true },
];

/** Observers installed before any page script: layout shifts, LCP, long tasks. */
const OBSERVERS = `(() => {
  window.__m = { cls: 0, shifts: [], lcp: 0, long: 0, longCount: 0 };
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) { __m.cls += e.value; __m.shifts.push({ v: +e.value.toFixed(4), t: Math.round(e.startTime), src: (e.sources || []).map((s) => s.node ? (s.node.className || s.node.nodeName).toString().slice(0, 60) : "?").slice(0, 3) }); } }).observe({ type: "layout-shift", buffered: true }); } catch {}
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) __m.lcp = Math.round(e.startTime); }).observe({ type: "largest-contentful-paint", buffered: true }); } catch {}
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) { __m.long += e.duration; __m.longCount++; } }).observe({ type: "longtask", buffered: true }); } catch {}
})();`;

async function setViewport(b, v) {
  await b.send("Emulation.setDeviceMetricsOverride", { width: v.w, height: v.h, deviceScaleFactor: v.dpr, mobile: v.touch });
  await b.send("Emulation.setTouchEmulationEnabled", v.touch ? { enabled: true, maxTouchPoints: 5 } : { enabled: false });
  await b.send("Emulation.setEmulatedMedia", { features: [{ name: "hover", value: v.touch ? "none" : "hover" }, { name: "pointer", value: v.touch ? "coarse" : "fine" }] });
}

/** Everything measured on one page at one viewport. */
async function measure(b) {
  return b.evaluate(() => {
    const vw = innerWidth;
    const res = performance.getEntriesByType("resource");
    const sum = (type) => res.filter((r) => r.initiatorType === type).reduce((n, r) => n + (r.transferSize || 0), 0);
    const imgs = [...document.querySelectorAll("img")].filter((i) => i.complete && i.naturalWidth && i.getClientRects().length).map((i) => {
      const r = i.getBoundingClientRect();
      const need = Math.max(r.width, r.height) * devicePixelRatio;
      return { src: i.currentSrc.replace(location.origin, "").slice(0, 90), natural: i.naturalWidth, shown: Math.round(Math.max(r.width, r.height)), oversize: +(i.naturalWidth / Math.max(need, 1)).toFixed(1) };
    });
    const control = (el) => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return { name: (el.getAttribute("aria-label") || el.textContent.trim()).slice(0, 30), w: Math.round(r.width), h: Math.round(r.height), visible: r.width > 0 && r.height > 0 && cs.visibility !== "hidden" && cs.display !== "none" && r.right <= vw + 1 && r.left >= -1, focusable: el.tabIndex >= 0 && !el.disabled }; };
    const player = [...document.querySelectorAll(".player button, .player a, .player input")].map(control);
    const profile = [...document.querySelectorAll("a[data-profile], header a")].map(control);
    return {
      overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      cls: +window.__m.cls.toFixed(4), shifts: window.__m.shifts.slice(0, 5), lcp: window.__m.lcp, longTaskMs: Math.round(window.__m.long), longTasks: window.__m.longCount,
      bytes: { img: sum("img"), media: sum("audio") + sum("video") + res.filter((r) => /\/playback|\/storage\/v1\/object\/sign\/audio/.test(r.name)).reduce((n, r) => n + (r.transferSize || 0), 0), fetch: sum("fetch"), script: sum("script"), css: sum("link") + sum("css"), total: res.reduce((n, r) => n + (r.transferSize || 0), 0) },
      requests: res.length, libraryCalls: res.filter((r) => r.name.includes("/api/me/library")).length, heroCalls: res.filter((r) => r.name.includes("/api/me/hero")).length,
      imgs, worstOversize: Math.max(0, ...imgs.map((i) => i.oversize)),
      player, profile,
      smallControls: [...player, ...profile].filter((c) => c.visible && (c.w < 24 || c.h < 24)).map((c) => `${c.name} ${c.w}x${c.h}`),
      hiddenPlayerControls: player.filter((c) => !c.visible).map((c) => c.name),
    };
  });
}

/** Bytes on the wire per resource type, from the browser's network events (cross-origin sizes included). */
function watchNetwork(b) {
  const reqs = new Map();
  b.onEvent = (m) => {
    if (m.method === "Network.requestWillBeSent") reqs.set(m.params.requestId, { url: m.params.request.url, type: m.params.type, bytes: 0 });
    if (m.method === "Network.loadingFinished" && reqs.has(m.params.requestId)) reqs.get(m.params.requestId).bytes = m.params.encodedDataLength;
  };
  return () => {
    const list = [...reqs.values()];
    const by = (t) => list.filter((r) => r.type === t).reduce((n, r) => n + r.bytes, 0);
    return {
      bytes: { img: by("Image"), media: by("Media"), fetch: by("Fetch") + by("XHR"), script: by("Script"), css: by("Stylesheet"), doc: by("Document"), total: list.reduce((n, r) => n + r.bytes, 0) },
      bigImages: list.filter((r) => r.type === "Image" && r.bytes > 100_000).map((r) => `${r.url.replace(BASE, "").slice(0, 80)} ${Math.round(r.bytes / 1024)}KB`),
      requests: list.length,
    };
  };
}

async function visit(b, path, settle = 4500, attempt = 1) {
  try {
    return await visitOnce(b, path, settle);
  } catch (e) {
    if (attempt > 1) throw e;
    await b.send("Page.navigate", { url: "about:blank" }).catch(() => {});
    await sleep(1500);
    return visit(b, path, settle, attempt + 1);
  }
}
async function visitOnce(b, path, settle) {
  const net = watchNetwork(b);
  b.pageErrors.length = 0;
  b.consoleErrors.length = 0;
  const loaded = new Promise((r) => { const prev = b.onEvent; b.onEvent = (m) => { prev?.(m); if (m.method === "Page.loadEventFired") r(); }; });
  await b.send("Page.navigate", { url: BASE + path });
  await Promise.race([loaded, sleep(20000)]);
  await sleep(settle);
  const m = await measure(b);
  return { ...m, ...net(), errors: [...b.pageErrors, ...b.consoleErrors].slice(0, 3) };
}

/** Frame timing over `ms`, optionally while doing something. */
async function frames(b, ms, during) {
  await b.evaluate((d) => { window.__f = []; let last = performance.now(); const end = last + d; const tick = (t) => { window.__f.push(t - last); last = t; if (t < end) requestAnimationFrame(tick); }; requestAnimationFrame(tick); }, ms);
  if (during) await during();
  await sleep(ms + 200);
  return b.evaluate(() => { const f = window.__f.slice(1).sort((a, b) => a - b); const p = (q) => +f[Math.min(f.length - 1, Math.floor(f.length * q))].toFixed(1); return { frames: f.length, fps: Math.round(1000 / (f.reduce((a, b) => a + b, 0) / f.length)), p50: p(0.5), p95: p(0.95), over50ms: f.filter((x) => x > 50).length }; });
}

const report = { label: LABEL, at: new Date().toISOString(), pages: [], special: {} };
try {
  heading(`Setup (${LABEL})`);
  server = await startServer(3126, {});
  const G = Object.fromEntries(((await service.from("genres").select("id, slug")).data).map((r) => [r.slug, r.id]));
  const M = Object.fromEntries(((await service.from("moods").select("id, slug")).data).map((r) => [r.slug, r.id]));
  const { data: artist } = await service.from("artists").insert({ slug: `audit-artist-${run}`, name: `Audit ${run}` }).select().single();
  made.artists.push(artist.id);
  const audio = readFileSync(tone("t.mp3", 330, 30));
  const songs = [];
  for (const [k, color] of [["one", "#5a4f66"], ["two", "#3b4048"]]) {
    const { data: s } = await service.from("songs").insert({ slug: `audit-${k}-${run}`, title: `Audit ${k} ${run}`, artist_id: artist.id, release_date: "2025-01-01" }).select().single();
    made.songs.push(s.id);
    const ap = `songs/${s.id}/audio-${run}.mp3`;
    await service.storage.from("audio").upload(ap, audio, { contentType: "audio/mpeg" });
    // A full-size cover, as an admin would upload it (2000 × 2000).
    const f = join(tmp, `${k}.png`);
    execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", `gradients=s=2000x2000:c0=${color}:c1=0xd9a9bd:n=2`, "-frames:v", "1", f]);
    const cp = `songs/${s.id}/cover-${run}.png`;
    await service.storage.from("artwork").upload(cp, readFileSync(f), { contentType: "image/png" });
    await service.from("songs").update({ audio_path: ap, audio_mime_type: "audio/mpeg", audio_size_bytes: audio.length, duration_ms: 30000, artwork_path: cp, artwork_width: 2000, artwork_height: 2000, status: "published", published_at: null }).eq("id", s.id);
    await service.from("song_genres").insert({ song_id: s.id, genre_id: G.ambient });
    await service.from("song_moods").insert({ song_id: s.id, mood_id: M.dreamy });
    songs.push(s.id);
    await sleep(1100);
  }
  const email = `audit-${run}@example.com`, password = `Audit-${run}-Pass9`;
  const { data: u } = await service.auth.admin.createUser({ email, password, email_confirm: true });
  users.push(u.user.id);
  const db = createClient(SB_URL, PUB, opts);
  await db.auth.signInWithPassword({ email, password });
  await db.from("favourite_moods").insert({ user_id: u.user.id, mood_id: M.dreamy });
  await db.from("saved_songs").insert({ user_id: u.user.id, song_id: songs[0] });
  const { data: pl } = await db.from("playlists").insert({ name: `Audit ${run}` }).select("id").single();
  let pos = 0;
  for (const s of songs) await db.from("playlist_songs").insert({ playlist_id: pl.id, position: pos++, song_id: s });
  for (let i = 0; i < 18; i++) await db.from("playlist_songs").insert({ playlist_id: pl.id, position: pos++, source: "spotify", external_id: rid(22), ext_title: `Track ${i}`, ext_artist: `Someone ${i}` });
  check("audit data: 2 published songs with full-size covers, a listener with 20 playlist songs", songs.length === 2);

  A = await launch(mkdtempSync(join(tmpdir(), "audit-edge-")));
  await A.send("Page.addScriptToEvaluateOnNewDocument", { source: OBSERVERS });
  // Every page measured as a first visit: nothing from the browser cache.
  await A.send("Network.setCacheDisabled", { cacheDisabled: true });
  const errors = [];
  A.on?.("Runtime.exceptionThrown", (e) => errors.push(e.exceptionDetails?.text));

  if (PART !== "special") {
  heading("Pages × viewports (guest)");
  const guestPages = ["/", "/login", "/signup", "/work"];
  for (const v of VIEWPORTS) {
    await setViewport(A, v);
    for (const p of guestPages) report.pages.push({ who: "guest", viewport: v.name, path: p, ...(await visit(A, p, p === "/" ? 5000 : 2500)) });
  }
  heading("Pages × viewports (signed in)");
  await setViewport(A, VIEWPORTS[0]);
  // The site's own session cookie, written by @supabase/ssr exactly as the sign-in page would.
  const jar = new Map();
  const ssr = createServerClient(SB_URL, PUB, { cookies: { getAll: () => [...jar].map(([name, value]) => ({ name, value })), setAll: (l) => l.forEach(({ name, value }) => (value ? jar.set(name, value) : jar.delete(name))) } });
  if ((await ssr.auth.signInWithPassword({ email, password })).error) throw new Error("ssr sign in");
  for (const [name, value] of jar) await A.send("Network.setCookie", { name, value, url: BASE, path: "/", sameSite: "Lax" });
  const memberPages = ["/", "/account", "/account/preferences", "/account/library", "/account/playlists", `/account/playlists/${pl.id}`, "/account/discover", "/account/settings"];
  for (const v of VIEWPORTS) {
    await setViewport(A, v);
    for (const p of memberPages) report.pages.push({ who: "listener", viewport: v.name, path: p.replace(pl.id, "[id]"), ...(await visit(A, p, p === "/" ? 6000 : 2500)) });
  }

  }
  if (PART !== "pages") {
  if (PART === "special") {
    const jar = new Map();
    const ssr = createServerClient(SB_URL, PUB, { cookies: { getAll: () => [...jar].map(([name, value]) => ({ name, value })), setAll: (l) => l.forEach(({ name, value }) => (value ? jar.set(name, value) : jar.delete(name))) } });
    if ((await ssr.auth.signInWithPassword({ email, password })).error) throw new Error("ssr sign in");
    for (const [name, value] of jar) await A.send("Network.setCookie", { name, value, url: BASE, path: "/", sameSite: "Lax" });
  }
  heading("Animation, touch, reduced motion, audio, requests");
  await A.send("Network.setCacheDisabled", { cacheDisabled: false });
  await setViewport(A, VIEWPORTS[1]);
  await A.send("Page.navigate", { url: BASE + "/" });
  await sleep(6000);
  report.special.idleFloat = await frames(A, 3000);
  report.special.nextTransition = await frames(A, 2500, async () => {
    await A.send("Input.dispatchKeyEvent", { type: "keyDown", key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 });
    await A.send("Input.dispatchKeyEvent", { type: "keyUp", key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 });
  });
  // Touch: a tap selects; no hover state or caption.
  await setViewport(A, VIEWPORTS[4]);
  await A.send("Page.navigate", { url: BASE + "/" });
  await sleep(5000);
  const before = await A.evaluate(() => document.querySelector(".collage-tile[data-current]")?.dataset.index);
  // A tile whose centre is really on top (not covered by another tile or the edge UI).
  const target = await A.evaluate(() => { for (const t of document.querySelectorAll(".collage-tile:not([data-current])")) { const r = t.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2; if (r.width < 30 || x < 0 || x > innerWidth || y < 0 || y > innerHeight) continue; if (document.elementFromPoint(x, y)?.closest(".collage-tile") === t) return { i: t.dataset.index, x, y }; } return null; });
  if (target) {
    await A.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: target.x, y: target.y }] });
    await A.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  }
  await sleep(1500);
  report.special.touch = await A.evaluate((b) => ({ before: b, after: document.querySelector(".collage-tile[data-current]")?.dataset.index, hover: document.querySelectorAll(".collage-tile[data-hover], .collage-tile[data-lit]").length, caption: getComputedStyle(document.querySelector(".cursor-caption")).display }), before);
  report.special.touch.tapped = target?.i ?? null;
  // Touch screens: the player's other controls live in the panel opened from the now-playing button.
  report.special.mobilePanel = {};
  for (const v of VIEWPORTS.filter((x) => x.touch)) {
    await setViewport(A, v);
    await sleep(600);
    await A.evaluate(() => document.querySelector(".player-now")?.click());
    await sleep(700);
    report.special.mobilePanel[v.name] = await A.evaluate(() => {
      const els = [...document.querySelectorAll(".player button, .player input")].filter((e) => { const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); return r.width > 0 && r.height > 0 && cs.visibility !== "hidden" && cs.display !== "none"; });
      const names = els.map((e) => e.getAttribute("aria-label") || e.textContent.trim());
      const small = els.filter((e) => { const r = e.getBoundingClientRect(); return r.width < 24 || r.height < 24; }).map((e) => `${e.getAttribute("aria-label") || e.textContent.trim()} ${Math.round(e.getBoundingClientRect().width)}x${Math.round(e.getBoundingClientRect().height)}`);
      // The panel itself is the queue (opened from the now-playing button).
      const need = ["Seek", "Volume", "Shuffle"].filter((n) => !names.some((x) => x?.startsWith(n)));
      if (!document.querySelector(".player-panel .player-queue")) need.push("Queue");
      return { reachable: need.length === 0 ? "all" : `missing ${need.join(", ")}`, small, panelOpen: !!document.querySelector(".player-panel") };
    });
    await A.evaluate(() => document.querySelector(".player-now")?.click());
    await sleep(400);
  }
  // Reduced motion.
  await A.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await setViewport(A, VIEWPORTS[1]);
  await A.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }, { name: "hover", value: "hover" }, { name: "pointer", value: "fine" }] });
  await A.send("Page.navigate", { url: BASE + "/" });
  await A.waitFor(() => document.readyState === "complete");
  await sleep(800);
  const rm1 = await A.evaluate(() => ({ intro: document.querySelector("section[aria-label='Selected work']")?.dataset.intro ?? null, t: [...document.querySelectorAll(".collage-tile")].slice(0, 6).map((e) => e.style.transform).join("|"), running: document.getAnimations().filter((a) => a.playState === "running").map((a) => a.animationName || a.constructor.name) }));
  await sleep(1500);
  const rm2 = await A.evaluate(() => [...document.querySelectorAll(".collage-tile")].slice(0, 6).map((e) => e.style.transform).join("|"));
  report.special.reducedMotion = { introLeft: rm1.intro, tilesStill: rm1.t === rm2, runningAnimations: rm1.running };
  await A.send("Emulation.setEmulatedMedia", { features: [{ name: "hover", value: "hover" }, { name: "pointer", value: "fine" }] });
  // A fresh page with normal motion (switching the emulation restarts the player's slide-in).
  await A.send("Page.navigate", { url: BASE + "/" });
  await sleep(5000);
  // Audio: nothing downloads until play; then time to sound.
  const audioBefore = await A.evaluate(() => ({ preload: document.querySelector("audio").preload, src: !!document.querySelector("audio").currentSrc, media: performance.getEntriesByType("resource").filter((r) => /playback|object\/sign\/audio/.test(r.name)).reduce((n, r) => n + (r.transferSize || 0), 0) }));
  // Network timeline of the audio requests.
  const timeline = [];
  const tl0 = Date.now();
  A.onEvent = (m) => {
    if (m.method === "Network.requestWillBeSent" && /playback|object\/sign\/audio/.test(m.params.request.url)) timeline.push(`${Date.now() - tl0}ms → ${m.params.type} ${m.params.request.url.replace(BASE, "").replace(/token=.*/, "token=…").slice(0, 90)}`);
    if (m.method === "Network.responseReceived" && /playback|object\/sign\/audio/.test(m.params.response.url)) timeline.push(`${Date.now() - tl0}ms ← ${m.params.response.status} ${m.params.response.url.replace(BASE, "").slice(0, 60)}`);
  };
  const audioState = () => A.evaluate(() => { const a = document.querySelector("audio"); return { paused: a.paused, t: +a.currentTime.toFixed(2), ready: a.readyState, net: a.networkState, err: a.error?.code ?? null, src: a.getAttribute("src"), label: document.querySelector(".player-transport .player-play")?.getAttribute("aria-label") }; });
  // Pressing Play as a mouse user does: the pointer reaches the button (~0.4 s) before the click.
  // Readiness marks from the audio element itself (when it could play), separate from when sound starts.
  await A.evaluate(() => { const a = document.querySelector("audio"); window.__au = {}; for (const ev of ["loadedmetadata", "canplay", "playing"]) a.addEventListener(ev, () => { window.__au[ev] ??= performance.now(); }); });
  const box = await A.evaluate(() => { const r = document.querySelector(".player-transport .player-icon[aria-label=Play]").getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2; const hit = document.elementFromPoint(x, y); return { x, y, hit: hit ? (hit.closest("button")?.getAttribute("aria-label") ?? hit.className?.toString().slice(0, 40)) : null, vw: innerWidth, vh: innerHeight }; });
  timeline.push(`pointer target: ${JSON.stringify(box)}`);
  await A.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: box.x, y: box.y });
  await sleep(400);
  const t0 = Date.now();
  const p0 = await A.evaluate(() => performance.now());
  await A.send("Input.dispatchMouseEvent", { type: "mousePressed", x: box.x, y: box.y, button: "left", clickCount: 1 });
  await A.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: box.x, y: box.y, button: "left", clickCount: 1 });
  const started = await A.waitFor(() => { const a = document.querySelector("audio"); return !a.paused && a.currentTime > 0 ? true : null; }, undefined, 15000);
  const hoverStart = started ? Date.now() - t0 : null;
  const hoverReady = await A.evaluate((p) => ({ canplayAfterClick: window.__au.canplay ? Math.round(window.__au.canplay - p) : null, playingAfterClick: window.__au.playing ? Math.round(window.__au.playing - p) : null }), p0);
  const afterHover = await audioState();
  timeline.push(`${Date.now() - tl0}ms (hover click done: ${JSON.stringify(afterHover)})`);
  await A.evaluate(() => document.querySelector(".player-transport .player-icon[aria-label=Pause]")?.click());
  // The next song, started with no warning (keyboard / script): the address and metadata are fetched on the click.
  await A.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: 5 });
  const t1 = Date.now();
  const p1 = await A.evaluate(() => { window.__au = {}; return performance.now(); });
  await A.evaluate(() => document.querySelector(".player-transport .player-icon[aria-label=Next]")?.click());
  const started2 = await A.waitFor(() => { const a = document.querySelector("audio"); return !a.paused && a.currentTime > 0 ? true : null; }, undefined, 15000);
  const nextReady = await A.evaluate((p) => ({ canplayAfterClick: window.__au.canplay ? Math.round(window.__au.canplay - p) : null, playingAfterClick: window.__au.playing ? Math.round(window.__au.playing - p) : null }), p1);
  report.special.audio = { ...audioBefore, hoverReady, nextReady, startAfterHoverMs: hoverStart, startNoWarningMs: started2 ? Date.now() - t1 : null, timeline, end: await audioState() };
  await A.evaluate(() => document.querySelector(".player-transport .player-icon[aria-label=Pause]")?.click());
  // Requests while browsing: client-side navigation through the account pages and back home.
  await A.send("Page.navigate", { url: BASE + "/account" });
  await sleep(3000);
  await A.evaluate(() => performance.clearResourceTimings());
  for (const label of ["Preferences", "Library", "Playlists", "Discover", "Settings", "Profile"]) {
    await A.evaluate((l) => [...document.querySelectorAll("nav[aria-label=Account] a")].find((a) => a.textContent.trim() === l)?.click(), label);
    await sleep(1500);
  }
  report.special.browsing = await A.evaluate(() => { const r = performance.getEntriesByType("resource"); return { navigations: 6, libraryCalls: r.filter((e) => e.name.includes("/api/me/library")).length, rscRequests: r.filter((e) => e.name.includes("_rsc")).length }; });
  // Server time for the library answer (the requests every page makes).
  const cookies = (await A.send("Network.getCookies", { urls: [BASE] })).cookies.filter((c) => c.name.startsWith("sb-")).map((c) => `${c.name}=${c.value}`).join("; ");
  const times = [];
  for (let i = 0; i < 9; i++) { const s = performance.now(); await (await fetch(`${BASE}/api/me/library`, { headers: { cookie: cookies } })).text(); times.push(performance.now() - s); }
  const htimes = [];
  for (let i = 0; i < 5; i++) { const s = performance.now(); await (await fetch(`${BASE}/api/me/hero`, { headers: { cookie: cookies } })).text(); htimes.push(performance.now() - s); }
  const med = (a) => Math.round([...a].sort((x, y) => x - y)[Math.floor(a.length / 2)]);
  report.special.server = { libraryMedianMs: med(times.slice(1)), heroMedianMs: med(htimes.slice(1)) };
  report.special.errors = errors;
  }
  check("audit ran", true);
} catch (e) {
  check("audit ran to completion", false, e instanceof Error ? String(e.stack) : JSON.stringify(e));
} finally {
  heading("Cleanup");
  try { await A?.close(); } catch {}
  for (const id of users) await service.auth.admin.deleteUser(id);
  for (const id of made.songs) {
    await service.from("songs").delete().eq("id", id);
    for (const bucket of ["audio", "artwork"]) {
      const { data } = await service.storage.from(bucket).list(`songs/${id}`);
      const files = (data ?? []).filter((o) => o.id !== null).map((o) => `songs/${id}/${o.name}`);
      if (files.length) await service.storage.from(bucket).remove(files);
    }
  }
  for (const id of made.artists) await service.from("artists").delete().eq("id", id);
  server?.kill();
  writeFileSync(join(out, `audit-${LABEL}${PART === "all" ? "" : `-${PART}`}.json`), JSON.stringify(report, null, 2));
  // Summary
  const rows = report.pages;
  const by = (f) => Object.entries(rows.reduce((m, r) => ((m[f(r)] ??= []).push(r), m), {}));
  console.log("\nviewport           overflow  maxCLS  maxLCP  imgKB(max)  totalKB(max)  worstOversize  smallControls  hiddenPlayer");
  for (const [vp, rs] of by((r) => r.viewport)) console.log(`${vp.padEnd(18)} ${String(Math.max(...rs.map((r) => r.overflowX))).padStart(8)}  ${Math.max(...rs.map((r) => r.cls)).toFixed(3)}  ${String(Math.max(...rs.map((r) => r.lcp))).padStart(6)}  ${String(Math.round(Math.max(...rs.map((r) => r.bytes.img)) / 1024)).padStart(10)}  ${String(Math.round(Math.max(...rs.map((r) => r.bytes.total)) / 1024)).padStart(12)}  ${String(Math.max(...rs.map((r) => r.worstOversize))).padStart(13)}  ${[...new Set(rs.flatMap((r) => r.smallControls))].join(", ") || "-"}  ${[...new Set(rs.flatMap((r) => r.hiddenPlayerControls))].join(", ") || "-"}`);
  console.log("\nper page (worst viewport):");
  for (const [p, rs] of by((r) => `${r.who} ${r.path}`)) console.log(`  ${p.padEnd(34)} overflow ${Math.max(...rs.map((r) => r.overflowX))} [${rs.filter((r) => r.overflowX > 0).map((r) => r.viewport).join(",")}]  cls ${Math.max(...rs.map((r) => r.cls)).toFixed(3)}  img ${Math.round(Math.max(...rs.map((r) => r.bytes.img)) / 1024)}KB  big: ${[...new Set(rs.flatMap((r) => r.bigImages))].slice(0, 2).join("; ")}  oversize ${Math.max(...rs.map((r) => r.worstOversize))}  errors: ${[...new Set(rs.flatMap((r) => r.errors))].slice(0, 2).join(" | ").slice(0, 160)}`);
  console.log("\nspecial", JSON.stringify(report.special, null, 1));
  const { data } = await service.auth.admin.listUsers({ perPage: 1000 });
  const left = { users: data.users.filter((x) => x.email?.includes(run)).length, songs: ((await service.from("songs").select("id").like("slug", `%-${run}`)).data ?? []).length };
  check("everything the audit created is gone", left.users === 0 && left.songs === 0, left);
}
