// Phase 5.2: taste-based hero personalization, checked against the real Supabase project.
//
//   node docs/screens/phase-5.2/hero-test.mjs
//
// Runs in the foreground: starts its own `next start` on :3125 and stops it at the end. Needs
// `next build` done, ffmpeg on PATH and the Supabase keys in .env.local.
//
// A. The taste rules as pure functions (weights, ranking, reasons, slots, fallbacks, consistency).
// B. Real artists, songs (audio + cover art, tagged with the real genres and moods) and listeners
//    with favourites, saved songs and playlists; the hero the site's server works out for each.
// C. The landing page in headless Edge: a guest's default hero, then a listener's personal one.
// Every record and file is deleted.
import { createClient } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";
import { buildPersonalHero, pickAtmosphere, tasteProfile, ATMOSPHERES } from "../../../src/lib/taste.ts";
import { artworks as DEFAULTS } from "../../../src/data/artworks.ts";
import { execFileSync, spawn } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");
const BASE = "http://localhost:3125";
const SB_URL = process.env.SUPABASE_URL;
const PUB = process.env.SUPABASE_PUBLISHABLE_KEY ?? process.env.SUPABASE_ANON_KEY;
const opts = { auth: { persistSession: false, autoRefreshToken: false } };
const service = createClient(SB_URL, process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY, opts);
const out = resolve("docs/screens/phase-5.2");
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
// ---- Phase 5.2 ---------------------------------------------------------------------------------

const SQUARES = DEFAULTS.map((a, i) => (Math.abs(a.ratio - 1) < 0.01 ? i : -1)).filter((i) => i >= 0);
const ALNUM = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
const rid = (n) => Array.from({ length: n }, () => ALNUM[Math.floor(Math.random() * ALNUM.length)]).join("");
const cover = (name, color) => { const f = join(tmp, name); execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", `color=c=${color}:s=600x600`, "-frames:v", "1", f]); return f; };
const made = { artists: [], songs: [] };
const users = [];
let nextPos = 0;
let server = null;
let A = null;
const profileDir = mkdtempSync(join(tmpdir(), "hero52-edge-"));

/** A confirmed listener: supabase-js client as them, plus the site's session cookie (via @supabase/ssr). */
async function listener(tag) {
  const email = `hero-test-${run}-${tag}@example.com`, password = `Hero-${run}-Pass9`;
  const { data, error } = await service.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  users.push(data.user.id);
  const db = createClient(SB_URL, PUB, opts);
  if ((await db.auth.signInWithPassword({ email, password })).error) throw new Error("sign in");
  const jar = new Map();
  const ssr = createServerClient(SB_URL, PUB, { cookies: { getAll: () => [...jar].map(([name, value]) => ({ name, value })), setAll: (l) => l.forEach(({ name, value }) => (value ? jar.set(name, value) : jar.delete(name))) } });
  if ((await ssr.auth.signInWithPassword({ email, password })).error) throw new Error("ssr sign in");
  return { id: data.user.id, email, password, db, cookie: [...jar].map(([n, v]) => `${n}=${v}`).join("; ") };
}
const heroFor = async (who) => (await fetch(`${BASE}/api/me/hero`, { headers: who ? { cookie: who.cookie } : {} })).json();
const playlistOf = async (who, name) => { const { data, error } = await who.db.from("playlists").insert({ name }).select("id").single(); if (error) throw error; return data.id; };
async function addExternal(who, pl, artist) { const id = rid(22); const r = await who.db.from("playlist_songs").insert({ playlist_id: pl, position: nextPos++, source: "spotify", external_id: id, ext_title: `Track ${id.slice(0, 5)}`, ext_artist: artist }).select("id").single(); if (r.error) throw r.error; return r.data.id; }
async function addUpload(who, pl, songId) { const r = await who.db.from("playlist_songs").insert({ playlist_id: pl, position: nextPos++, song_id: songId }).select("id").single(); if (r.error) throw r.error; return r.data.id; }
async function tagIds(table) { const { data } = await service.from(table).select("id, slug"); return Object.fromEntries(data.map((r) => [r.slug, r.id])); }

try {
  // ===== A. The rules, as pure functions ==========================================================
  heading("A. Taste rules (unit)");
  const T = (slug) => ({ slug, name: slug[0].toUpperCase() + slug.slice(1) });
  const song = (id, artist, genres, moods, extra = {}) => ({ id, title: `Song ${id}`, artist: T(artist), genres: genres.map(T), moods: moods.map(T), explicit: false, albumKind: null, year: 2026, artwork: { url: `https://example.test/${id}.png` }, publishedAt: "2026-01-01T00:00:00Z", ...extra });
  const input = {
    favouriteArtists: [], favouriteGenres: [T("ambient")], favouriteMoods: [T("dreamy")],
    saved: [song("a1", "halden", ["ambient"], ["dreamy", "calm"]), song("b1", "mirelle", ["electronic"], ["nocturnal"])],
    playlist: [song("a2", "halden", ["ambient"], ["dreamy"]), song("b1", "mirelle", ["electronic"], ["nocturnal"])],
    externalArtists: ["Mirelle", "Mirelle, Someone Else", "Nobody Known"],
  };
  const cat = [
    song("a1", "halden", ["ambient"], ["dreamy", "calm"]), song("a2", "halden", ["ambient"], ["dreamy"]),
    song("b1", "mirelle", ["electronic"], ["nocturnal"]), song("b2", "mirelle", ["electronic"], ["dreamy"], { explicit: true }),
    song("n1", "halden", ["ambient"], ["calm"], { artwork: null }), song("c1", "okoro", ["hip-hop"], ["energetic"]),
  ];
  const prof = tasteProfile(input, [T("halden"), T("mirelle"), T("okoro")]);
  check("taste profile: moods dreamy 8 > nocturnal 3 > calm 2 (favourite 5, saved 2 per tag, playlist 1)", JSON.stringify(prof.moods.map((m) => [m.slug, m.score])) === JSON.stringify([["dreamy", 8], ["nocturnal", 3], ["calm", 2]]), prof.moods.map((m) => [m.slug, m.score]));
  check("…artists: Mirelle 7 (saved 3 + playlist 2 + two Spotify credits) > Halden 5", JSON.stringify(prof.artists.map((a) => [a.slug, a.score])) === JSON.stringify([["mirelle", 7], ["halden", 5]]), prof.artists.map((a) => [a.slug, a.score]));
  const h1 = buildPersonalHero(input, cat, DEFAULTS, { explicitAllowed: true });
  check("featured songs ranked by match: a1 23, a2 21, b2 18, n1 15, b1 13; the unrelated song never", JSON.stringify(h1.featured.map((f) => [f.id, f.score])) === JSON.stringify([["a1", 23], ["a2", 21], ["b2", 18], ["n1", 15], ["b1", 13]]), h1.featured.map((f) => [f.id, f.score]));
  check("every pick says why", h1.featured.every((f) => f.reason.length > 0), h1.featured.map((f) => f.reason));
  check("covers go into the square slots in order (a song without artwork gets no tile)", h1.artworks[SQUARES[0]].songId === "a1" && h1.artworks[SQUARES[1]].songId === "a2" && h1.artworks[SQUARES[2]].songId === "b2" && h1.artworks[SQUARES[3]].songId === "b1" && h1.artworks.filter((t) => t.songId).length === 4);
  check("composition kept: 28 tiles, same ratios, same order and ids", h1.artworks.length === DEFAULTS.length && h1.artworks.every((t, i) => t.ratio === DEFAULTS[i].ratio && t.id === DEFAULTS[i].id));
  check("atmosphere from the strongest mood (dreamy), generated tiles in its palettes", h1.atmosphere?.name === "dreamy" && h1.artworks.filter((t) => !t.src).every((t) => ATMOSPHERES.dreamy.palettes.includes(t.palette)));
  check("the top pick comes forward", h1.initial === SQUARES[0]);
  const h2 = buildPersonalHero(input, cat, DEFAULTS, { explicitAllowed: false });
  check("explicit songs off: the explicit song is never picked", !h2.featured.some((f) => f.id === "b2") && h2.artworks[SQUARES[2]].songId === "b1");
  check("consistent: the same library gives exactly the same hero", JSON.stringify(buildPersonalHero(input, [...cat].reverse(), DEFAULTS, { explicitAllowed: true })) === JSON.stringify(h1));
  const empty = { favouriteArtists: [], favouriteGenres: [], favouriteMoods: [], saved: [], playlist: [], externalArtists: ["Nobody"] };
  check("fallback: no taste signals → no personal hero (the default)", buildPersonalHero(empty, cat, DEFAULTS, { explicitAllowed: true }) === null);
  const onlyMood = buildPersonalHero({ ...empty, favouriteMoods: [T("hopeful")] }, cat, DEFAULTS, { explicitAllowed: true });
  check("fallback: taste but no matching songs → the default artworks in the listener's atmosphere", onlyMood?.mode === "atmosphere" && onlyMood.atmosphere?.name === "hopeful" && onlyMood.featured.length === 0 && onlyMood.artworks.every((t, i) => !t.songId && t.title === DEFAULTS[i].title) && onlyMood.initial === 0);
  check("fallback: genres but no moods → a mood that suits the genre (jazz → nocturnal)", pickAtmosphere({ artists: [], genres: [{ ...T("jazz"), score: 5, because: {} }], moods: [] })?.name === "nocturnal");

  // ===== B. Real data, through the site's server ==================================================
  heading("B. Real catalogue and listeners");
  server = await startServer(3125, {});
  const G = await tagIds("genres"), M = await tagIds("moods");
  const artist = async (key, name) => { const { data, error } = await service.from("artists").insert({ slug: `hero-${key}-${run}`, name }).select().single(); if (error) throw error; made.artists.push(data.id); return data; };
  const halden = await artist("halden", `Halden ${run}`), mirelle = await artist("mirelle", `Mirelle ${run}`), okoro = await artist("okoro", `Okoro ${run}`);
  const S = {};
  const specs = [
    ["a1", halden, ["ambient"], ["dreamy", "calm"], "#5a4f66", false, true],
    ["a2", halden, ["ambient"], ["dreamy"], "#6b5566", false, true],
    ["b1", mirelle, ["electronic"], ["nocturnal"], "#3b4048", false, true],
    ["b2", mirelle, ["electronic"], ["dreamy"], "#4a4458", true, true],
    ["n1", halden, ["ambient"], ["calm"], null, false, true],
    ["c1", okoro, ["hip-hop"], ["energetic"], "#6e4b45", false, true],
    ["d1", halden, ["ambient"], ["dreamy"], "#29272b", false, false], // a draft: never in the hero
  ];
  const audio = readFileSync(tone("t.mp3", 330, 2));
  for (const [key, who, genres, moods, color, explicit, publish] of specs) {
    const { data: s, error } = await service.from("songs").insert({ slug: `hero-${key}-${run}`, title: `Hero ${key.toUpperCase()} ${run}`, artist_id: who.id, explicit, release_date: "2025-06-01" }).select().single();
    if (error) throw error;
    made.songs.push(s.id);
    const ap = `songs/${s.id}/audio-${run}.mp3`;
    if ((await service.storage.from("audio").upload(ap, audio, { contentType: "audio/mpeg" })).error) throw new Error("audio upload");
    const patch = { audio_path: ap, audio_mime_type: "audio/mpeg", audio_size_bytes: audio.length, duration_ms: 2000 };
    if (color) {
      const img = readFileSync(cover(`${key}.png`, color));
      const cp = `songs/${s.id}/cover-${run}.png`;
      if ((await service.storage.from("artwork").upload(cp, img, { contentType: "image/png" })).error) throw new Error("artwork upload");
      Object.assign(patch, { artwork_path: cp, artwork_width: 600, artwork_height: 600 });
    }
    if (publish) Object.assign(patch, { status: "published", published_at: null });
    const { error: uErr } = await service.from("songs").update(patch).eq("id", s.id);
    if (uErr) throw uErr;
    await service.from("song_genres").insert(genres.map((g) => ({ song_id: s.id, genre_id: G[g] })));
    await service.from("song_moods").insert(moods.map((m) => ({ song_id: s.id, mood_id: M[m] })));
    S[key] = s.id;
    await sleep(1100);
  }
  check("7 real songs (6 published with audio, 5 with cover art, 1 draft), tagged with real genres and moods", Object.keys(S).length === 7);

  // faye: favourite genre ambient + mood dreamy; saved a1, b1; playlist a2, b1 + 18 Spotify songs (2 by Mirelle): 20 songs.
  const faye = await listener("faye");
  await faye.db.from("favourite_genres").insert({ user_id: faye.id, genre_id: G.ambient });
  await faye.db.from("favourite_moods").insert({ user_id: faye.id, mood_id: M.dreamy });
  for (const id of [S.a1, S.b1]) { const r = await faye.db.from("saved_songs").insert({ user_id: faye.id, song_id: id }); if (r.error) throw r.error; }
  const pl = await playlistOf(faye, `Hero ${run}`);
  await addUpload(faye, pl, S.a2); await addUpload(faye, pl, S.b1);
  await addExternal(faye, pl, mirelle.name); await addExternal(faye, pl, `${mirelle.name}, Someone Else`);
  const extIds = [];
  for (let i = 0; i < 16; i++) extIds.push(await addExternal(faye, pl, `Unknown Artist ${i}`));

  heading("B1. Default hero where it should be");
  const guest = await heroFor(null);
  check("guest → default hero", guest.kind === "default" && guest.reason === "guest", guest);
  const lastExt = extIds.pop();
  await faye.db.from("playlist_songs").delete().eq("id", lastExt);
  const below = await heroFor(faye);
  check("19 playlist songs → default hero (Phase 5.1 threshold), even with favourites", below.kind === "default" && below.reason === "below-threshold" && below.personalization.songs === 19, below);
  extIds.push(await addExternal(faye, pl, "Unknown Artist X"));

  heading("B2. Faye's personal hero (20 songs)");
  const h = await heroFor(faye);
  const hero = h.hero;
  check("eligible → personal hero", h.kind === "personal" && hero?.mode === "personal", { kind: h.kind, reason: h.reason, songs: h.personalization?.songs });
  check("primary preferences: moods dreamy > nocturnal > calm; genres ambient > electronic; artists Mirelle > Halden",
    JSON.stringify(hero.profile.moods.map((m) => [m.slug, m.score])) === JSON.stringify([["dreamy", 8], ["nocturnal", 3], ["calm", 2]]) &&
    JSON.stringify(hero.profile.genres.map((g) => [g.slug, g.score])) === JSON.stringify([["ambient", 8], ["electronic", 3]]) &&
    JSON.stringify(hero.profile.artists.map((a) => [a.name, a.score])) === JSON.stringify([[mirelle.name, 7], [halden.name, 5]]),
    { moods: hero.profile.moods.map((m) => [m.slug, m.score]), genres: hero.profile.genres.map((g) => [g.slug, g.score]), artists: hero.profile.artists.map((a) => [a.name, a.score]) });
  const order = hero.featured.map((f) => Object.keys(S).find((k) => S[k] === f.id));
  check("featured songs: a1, a2, b2, n1, b1 by match; the unrelated song and the draft never", JSON.stringify(order) === JSON.stringify(["a1", "a2", "b2", "n1", "b1"]), order);
  check("each with its reason", hero.featured.every((f) => f.reason), hero.featured.map((f) => `${order[hero.featured.indexOf(f)]}: ${f.reason}`));
  const tiles = hero.artworks.map((t, i) => (t.songId ? [i, Object.keys(S).find((k) => S[k] === t.songId)] : null)).filter(Boolean);
  check("artwork: the songs' real covers (from AQSH storage) in the square slots; nothing unrelated", JSON.stringify(tiles) === JSON.stringify([[SQUARES[0], "a1"], [SQUARES[1], "a2"], [SQUARES[2], "b2"], [SQUARES[3], "b1"]]) && hero.artworks.filter((t) => t.songId).every((t) => t.src.startsWith(`${SB_URL}/storage/v1/object/public/artwork/songs/`)), tiles);
  check("composition kept: 28 tiles, same ratios and order", hero.artworks.length === DEFAULTS.length && hero.artworks.every((t, i) => t.ratio === DEFAULTS[i].ratio && t.id === DEFAULTS[i].id));
  check("atmosphere: dreamy (her strongest mood)", hero.atmosphere?.name === "dreamy" && hero.atmosphere.from.kind === "mood", hero.atmosphere?.from);
  check("explainable: a one-line summary", /dreamy/i.test(hero.summary) && /ambient/i.test(hero.summary), hero.summary);
  const again = await heroFor(faye);
  check("consistent: asking again gives exactly the same hero", JSON.stringify(again) === JSON.stringify(h));

  heading("B3. Changes to her data change the hero");
  await faye.db.from("profiles").update({ pref_explicit: false }).eq("id", faye.id);
  const noExplicit = (await heroFor(faye)).hero;
  check("explicit songs turned off → the explicit song leaves the hero", !noExplicit.featured.some((f) => f.id === S.b2) && noExplicit.artworks[SQUARES[2]].songId === S.b1);
  await faye.db.from("favourite_moods").delete().eq("user_id", faye.id);
  await faye.db.from("favourite_moods").insert({ user_id: faye.id, mood_id: M.nocturnal });
  const moved = (await heroFor(faye)).hero;
  check("favourite mood changed to nocturnal → nocturnal atmosphere, Mirelle's nocturnal song moves up", moved.atmosphere?.name === "nocturnal" && moved.profile.moods[0].slug === "nocturnal", { atmosphere: moved.atmosphere?.name, moods: moved.profile.moods.map((m) => [m.slug, m.score]), first: moved.featured.map((f) => Object.keys(S).find((k) => S[k] === f.id)) });
  await faye.db.from("favourite_moods").delete().eq("user_id", faye.id);
  await faye.db.from("favourite_moods").insert({ user_id: faye.id, mood_id: M.dreamy });
  await faye.db.from("profiles").update({ pref_explicit: true }).eq("id", faye.id);

  heading("B4. Fallbacks for other listeners");
  const gus = await listener("gus");
  const gpl = await playlistOf(gus, `Gus ${run}`);
  for (let i = 0; i < 20; i++) await addExternal(gus, gpl, `Stranger ${i}`);
  const g = await heroFor(gus);
  check("eligible but no taste signals the catalogue knows → default hero", g.kind === "default" && g.reason === "no-taste" && g.personalization.eligible, g);
  await gus.db.from("favourite_moods").insert({ user_id: gus.id, mood_id: M.hopeful });
  const g2 = await heroFor(gus);
  check("…a favourite mood with no matching songs → default artworks in a hopeful atmosphere", g2.kind === "personal" && g2.hero.mode === "atmosphere" && g2.hero.atmosphere.name === "hopeful" && g2.hero.artworks.every((t, i) => !t.songId && t.title === DEFAULTS[i].title), { kind: g2.kind, mode: g2.hero?.mode, atm: g2.hero?.atmosphere?.name });
  const forged = await (await fetch(`${BASE}/api/me/hero`, { headers: { cookie: "sb-forged-auth-token=base64-eyJ4IjoxfQ" } })).json();
  check("a forged session cookie → default hero", forged.kind === "default", forged);

  // ===== C. In the browser ========================================================================
  heading("C. The landing page in a browser");
  A = await launch(profileDir);
  await A.go("/");
  await A.waitFor(() => document.querySelectorAll(".collage-tile").length > 0, undefined, 20000);
  const guestLook = await A.evaluate(() => ({ hero: document.querySelector("section[aria-label='Selected work']").dataset.hero ?? null, imgs: document.querySelectorAll(".collage-tile img").length, tiles: document.querySelectorAll(".collage-tile").length }));
  await sleep(3000);
  const guestCalls = await A.evaluate(() => performance.getEntriesByType("resource").filter((e) => e.name.includes("/api/me/hero")).length);
  check("guest: the default hero, and the hero isn't even asked for", guestLook.hero === null && guestLook.imgs === 0 && guestLook.tiles === 28 && guestCalls === 0, { ...guestLook, guestCalls });
  await signIn(A, faye.email, faye.password);
  await A.go("/");
  const personal = await A.waitFor(() => { const s = document.querySelector("section[aria-label='Selected work']"); return s?.dataset.hero ? { hero: s.dataset.hero, atmosphere: s.dataset.atmosphere, glow: getComputedStyle(s).getPropertyValue("--atm-glow").trim(), tiles: document.querySelectorAll(".collage-tile").length, imgs: [...document.querySelectorAll(".collage-tile img")].map((i) => i.closest(".collage-tile").dataset.index + ":" + (i.complete && i.naturalWidth > 0)) } : null; }, undefined, 20000);
  check("faye: personal hero with her covers and the dreamy atmosphere, same 28 tiles", personal?.hero === "personal" && personal.atmosphere === "dreamy" && personal.glow.replace(/^rgba?\(|[\s,/]+/g, " ").trim().startsWith(ATMOSPHERES.dreamy.glow.replace(/[\s,]+/g, " ").trim()) && personal.tiles === 28 && personal.imgs.length === 4, personal);
  const front = await A.waitFor((i) => (document.querySelector(".collage-tile[data-current]")?.dataset.index === String(i) ? document.querySelector("[data-title]")?.textContent ?? "" : null), SQUARES[0], 20000);
  check("after the entrance her top song comes forward and is named in the bar", typeof front === "string" && front.includes("Hero A1"), front);
  await sleep(2500); // let the collage finish turning
  await A.shot("01-personal-hero");
  await A.viewport(390, 844);
  await sleep(1200);
  await A.shot("02-personal-hero-mobile");
  await A.viewport(1440, 900);
  const ok = await A.evaluate(async () => { const r = await fetch("/api/me/hero"); return { cc: r.headers.get("cache-control") }; });
  check("the hero answer is never cached", /no-store/.test(ok.cc ?? ""), ok);
} catch (e) {
  check("test ran to completion", false, e instanceof Error ? String(e.stack) : JSON.stringify(e));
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
  const { data } = await service.auth.admin.listUsers({ perPage: 1000 });
  const left = {
    users: data.users.filter((u) => u.email?.includes(run)).length,
    songs: ((await service.from("songs").select("id").like("slug", `%-${run}`)).data ?? []).length,
    artists: ((await service.from("artists").select("id").like("slug", `%-${run}`)).data ?? []).length,
  };
  check("everything the test created is gone", Object.values(left).every((n) => n === 0), left);
  console.log(`\n${results.filter((r) => r.ok).length}/${results.length} passed`);
  process.exitCode = failures ? 1 : 0;
}
