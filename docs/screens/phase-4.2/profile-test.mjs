// Phase 4.2: listener profile, preferences and library, end to end against the real Supabase project.
//
//   node docs/screens/phase-4.2/profile-test.mjs [baseUrl]     (default http://localhost:3123)
//
// Needs the app running (`next start -p 3123`), ffmpeg on PATH, and SUPABASE_URL /
// SUPABASE_PUBLISHABLE_KEY / SUPABASE_SECRET_KEY in .env.local.
//
// Creates real published songs (MP3s made with ffmpeg, one marked explicit, one draft) and two
// confirmed listener accounts (alice, bob; no email is sent). Alice uses the site in headless Edge
// through the upper-corner profile icon: username, name, profile picture (real image files),
// favourite artists/genres/moods, playback preferences (checked in the player), saved songs (the
// player's heart and the library), playlists (create, add, reorder, remove, rename, play, delete),
// settings, and finally deleting her account. Bob, signed in separately (browser and API), checks
// that nobody can read or change another listener's data. Every record and file is deleted.
import { createClient } from "@supabase/supabase-js";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");
const BASE = (process.argv[2] ?? "http://localhost:3123").replace(/\/$/, "");
const SB_URL = process.env.SUPABASE_URL;
const PUB = process.env.SUPABASE_PUBLISHABLE_KEY ?? process.env.SUPABASE_ANON_KEY;
const opts = { auth: { persistSession: false, autoRefreshToken: false } };
const service = createClient(SB_URL, process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY, opts);
const out = resolve("docs/screens/phase-4.2");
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
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${d ? `  (${d.slice(0, 220)})` : ""}`);
};
const heading = (t) => { section = t; console.log(`\n== ${t}`); };

// ---- real media -------------------------------------------------------------------------------
const tmp = mkdtempSync(join(tmpdir(), "aqsh-profile-"));
const ff = (...a) => execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...a]);
const tone = (name, freq, secs) => { const f = join(tmp, name); ff("-f", "lavfi", "-i", `sine=frequency=${freq}:duration=${secs}`, "-ar", "44100", "-ac", "2", "-b:a", "128k", f); return f; };
const picture = (name, size, src) => { const f = join(tmp, name); ff("-f", "lavfi", "-i", `${src}=s=${size}`, "-frames:v", "1", f); return f; };
const avatarPng = picture("me.png", "1200x800", "testsrc2");          // landscape PNG: must come out square
const avatarJpg = picture("me2.jpg", "640x900", "gradients");         // portrait JPEG, for "replace"
const notImage = join(tmp, "notes.txt");
writeFileSync(notImage, "not a picture");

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
  const b = { port, pageErrors: [], consoleErrors: [], documents: [] };
  ws.addEventListener("message", (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); if (m.error) rej(new Error(JSON.stringify(m.error))); else res(m.result); return; }
    if (m.method === "Runtime.exceptionThrown") b.pageErrors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
    if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") b.consoleErrors.push(m.params.args.map((a) => a.value ?? a.description).join(" "));
    if (m.method === "Network.requestWillBeSent" && m.params.type === "Document") b.documents.push(m.params.request.url);
  });
  b.send = (method, params = {}) => new Promise((res, rej) => { const i = ++mid; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
  b.evaluate = async (fn, ...args) => {
    const r = await b.send("Runtime.evaluate", { expression: `(${fn})(...${JSON.stringify(args)})`, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? JSON.stringify(r.exceptionDetails).slice(0, 400));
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
      if (!el) throw new Error("no field " + name + " at " + location.href + " :: " + (document.querySelector("main")?.innerText ?? "").slice(0, 160));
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
/** The player is on screen, hydrated and done sliding in. */
const playerReady = (b) => b.waitFor(() => {
  const btn = document.querySelector(".player .player-icon");
  return !!btn && Object.keys(btn).some((k) => k.startsWith("__reactProps")) && document.querySelector(".player").getAnimations().length === 0;
}, undefined, 20000);
/** Titles in the player's queue (opens the panel, reads it, closes it). */
async function queueTitles(b) {
  await b.click(".player-modes .player-icon[aria-label=Queue]");
  await b.waitFor(() => document.querySelectorAll(".player-queue-title").length > 0);
  const titles = await b.evaluate(() => [...document.querySelectorAll(".player-queue-title")].map((e) => e.textContent.trim()));
  await b.click(".player-modes .player-icon[aria-label=Queue]");
  return titles;
}
/** Close the queue panel if it is open. */
const closeQueue = async (b) => { if (await b.evaluate(() => !!document.querySelector(".player-panel"))) await b.click(".player-modes .player-icon[aria-label=Queue]"); await b.waitFor(() => !document.querySelector(".player-panel")); };
const nowTitle = (b) => b.evaluate(() => document.querySelector(".player-title")?.textContent.trim() ?? null);
const audio = (b) => b.evaluate(() => { const a = document.querySelector("audio"); return { paused: a.paused, t: a.currentTime, d: a.duration, src: a.getAttribute("src") }; });
const playingTitle = (b, title, timeout = 15000) => b.waitFor((t) => { const a = document.querySelector("audio"); return !a.paused && a.currentTime > 0.2 && document.querySelector(".player-title")?.textContent.includes(t); }, title, timeout);
/** Jump to just before the end of the playing song (the songs are short, but not that short). */
const nearEnd = (b) => b.evaluate(() => { const a = document.querySelector("audio"); a.currentTime = Math.max(0, a.duration - 0.4); return a.duration; });
const msgs = (b) => b.evaluate(() => [...document.querySelectorAll(".account-msg")].map((m) => m.textContent.trim()));
const waitMsg = (b, re, timeout = 20000) => b.waitFor((src) => [...document.querySelectorAll(".account-msg")].some((m) => new RegExp(src).test(m.textContent)), re.source, timeout);
const setFile = async (b, selector, path) => {
  const { root } = await b.send("DOM.getDocument", { depth: -1 });
  const { nodeId } = await b.send("DOM.querySelector", { nodeId: root.nodeId, selector });
  await b.send("DOM.setFileInputFiles", { nodeId, files: [path] });
};
const profile = async (id) => (await service.from("profiles").select("*").eq("id", id).maybeSingle()).data;
const rowsOf = async (table, column, id) => (await service.from(table).select("*").eq(column, id)).data ?? [];
const avatarFiles = async (id) => ((await service.storage.from("avatars").list(id)).data ?? []).filter((f) => f.id !== null).map((f) => f.name);
/** A listener's own API client (publishable key + their session), as a browser script could use it. */
async function apiAs(email, password) {
  const c = createClient(SB_URL, PUB, opts);
  const { error } = await c.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return c;
}

// ---- catalogue + accounts ----------------------------------------------------------------------
const made = { artists: [], songs: [] };
const users = [];
async function createUser(tag, password, displayName) {
  const email = `profile-test-${run}-${tag}@example.com`;
  const { data, error } = await service.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { display_name: displayName } });
  if (error) throw error;
  users.push(data.user.id);
  return { email, password, id: data.user.id };
}

const profileDirA = mkdtempSync(join(tmpdir(), "profile-a-"));
let A = await launch(profileDirA);
let B = null;
let C = null;
const S = {};
try {
  heading("Setup: real songs and two listeners");
  const mkArtist = async (name) => { const { data, error } = await service.from("artists").insert({ slug: `${name.toLowerCase().replace(/\W+/g, "-")}-${run}`, name: `${name} ${run}` }).select().single(); if (error) throw error; made.artists.push(data.id); return data; };
  const lumen = await mkArtist("Lumen");
  const velvet = await mkArtist("Velvet");
  const specs = [
    { key: "one", title: `Harbour Lights ${run}`, artist: lumen, freq: 262, secs: 7 },
    { key: "two", title: `Static Bloom ${run}`, artist: velvet, freq: 330, secs: 7, explicit: true },
    { key: "three", title: `Quiet Hours ${run}`, artist: lumen, freq: 392, secs: 7 },
    { key: "draft", title: `Unreleased ${run}`, artist: velvet, freq: 440, secs: 4, draft: true },
  ];
  for (const s of specs) {
    const { data: song, error } = await service.from("songs").insert({ slug: `profile-${s.key}-${run}`, title: s.title, artist_id: s.artist.id, explicit: !!s.explicit }).select().single();
    if (error) throw error;
    made.songs.push(song.id);
    const path = `songs/${song.id}/audio-${run}.mp3`;
    const bytes = readFileSync(tone(`${s.key}.mp3`, s.freq, s.secs));
    if ((await service.storage.from("audio").upload(path, bytes, { contentType: "audio/mpeg" })).error) throw new Error("audio upload");
    await service.from("songs").update({ audio_path: path, audio_mime_type: "audio/mpeg", audio_size_bytes: bytes.length, duration_ms: s.secs * 1000 }).eq("id", song.id);
    if (!s.draft) { await service.from("songs").update({ status: "published", published_at: null }).eq("id", song.id); await sleep(1100); }
    S[s.key] = { ...s, id: song.id };
  }
  const { data: genres } = await service.from("genres").select("id, name").order("name");
  const { data: moods } = await service.from("moods").select("id, name").order("name");
  check("catalogue: 3 published songs (1 explicit) with real MP3s, 1 draft; seeded genres and moods", made.songs.length === 4 && genres.length > 1 && moods.length > 1, `${genres.length} genres, ${moods.length} moods`);
  await sleep(3500); // the local clock runs a few seconds ahead of the database

  const alice = await createUser("alice", "alice-Password-41", "Alice Liddell");
  const bob = await createUser("bob", "bob-Password-77", "Bob");
  check("two confirmed listeners (profiles created by the trigger, new columns at their defaults)", (await profile(alice.id))?.pref_autoplay === true && (await profile(bob.id))?.pref_explicit === true && (await profile(alice.id))?.username === null);

  // ===== The profile icon is the way in ======================================================
  heading("Upper-corner profile icon → every profile page");
  for (const path of ["/account/preferences", "/account/library", "/account/settings", `/account/playlists/${S.one.id}`]) {
    const r = await fetch(BASE + path, { redirect: "manual" });
    check(`signed out: ${path} → sign-in`, r.status === 307 && r.headers.get("location").includes(`/login?next=${encodeURIComponent(path)}`), `${r.status} ${r.headers.get("location")}`);
  }
  const me0 = await (await fetch(BASE + "/api/me/library")).json();
  check("signed out: /api/me/library says so, no saved songs, default preferences", me0.signedIn === false && me0.savedIds.length === 0 && me0.prefs.explicit && me0.prefs.autoplay);
  await A.go("/");
  await playerReady(A);
  check("signed out: the player has no save button (the bar is as before)", await A.evaluate(() => !document.querySelector(".player-save")));
  await signIn(A, alice.email, alice.password);
  await A.go("/");
  await playerReady(A);
  await A.evaluate(() => (window.__samePage = true));
  await A.click("[data-profile]");
  await A.waitFor(() => location.pathname === "/account");
  await A.hydrated();
  const nav = await A.evaluate(() => [...document.querySelectorAll("nav[aria-label=Account] a")].map((a) => ({ t: a.textContent, href: a.getAttribute("href"), cur: a.getAttribute("aria-current") })));
  check("profile icon → profile page, with Profile · Preferences · Library · Playlists · Discover · Settings", nav.map((n) => n.t).join("|") === "Profile|Preferences|Library|Playlists|Discover|Settings" && nav[0].cur === "page", nav);
  check("…reached by client navigation (the player stayed mounted)", await A.evaluate(() => window.__samePage === true && !!document.querySelector(".player")));
  for (const [label, path] of [["Preferences", "/account/preferences"], ["Library", "/account/library"], ["Settings", "/account/settings"], ["Profile", "/account"]]) {
    await A.click("nav[aria-label=Account] a", label);
    await A.waitFor((p) => location.pathname === p && document.querySelector("nav[aria-label=Account] a[aria-current=page]")?.getAttribute("href") === p, path);
    check(`account nav: ${label} opens ${path} and is marked current`, (await A.path()) === path);
  }
  const theme = await A.evaluate(() => {
    const cs = getComputedStyle(document.body);
    const t = getComputedStyle(document.querySelector(".account-title"));
    return { bg: cs.backgroundColor, font: t.fontFamily, size: t.fontSize, accent: getComputedStyle(document.querySelector("nav[aria-label=Account] .is-active"), "::before").backgroundColor };
  });
  check("site theme: charcoal ground, site typeface, dusty-pink active dot", theme.bg === "rgb(25, 25, 28)" && /\S/.test(theme.font) && /rgb\(/.test(theme.accent) && theme.accent !== theme.bg, theme);

  // ===== Username, name ======================================================================
  heading("Username and display name");
  await A.go("/account");
  check("starts with the sign-up name and no username", await A.evaluate(() => document.querySelector("input[name=displayName]").value === "Alice Liddell" && document.querySelector("input[name=username]").value === ""));
  for (const [value, re] of [["ab", /at least 3/], ["has space", /letters, numbers and underscores/], ["admin", /isn't available/], ["x".repeat(31), /at most 30/]]) {
    await A.fill({ username: value });
    await A.submitFresh("Save");
    const f = await A.formState();
    check(`username "${value.slice(0, 12)}" refused`, re.test(f.fieldErrors.username ?? ""), f.fieldErrors);
  }
  check("…nothing was saved", (await profile(alice.id)).username === null);
  const aliceName = `alice_${run}`;
  await A.fill({ username: `@Alice_${run.toUpperCase()}`, displayName: "  Alice   L. " });
  await A.submitFresh("Save");
  let p = await profile(alice.id);
  check("username saved lowercase without the @, name tidied", p.username === aliceName && p.display_name === "Alice L.", { u: p.username, n: p.display_name });
  await A.go("/account");
  const shown = await A.evaluate(() => ({ u: document.querySelector("input[name=username]").value, n: document.querySelector("input[name=displayName]").value, at: document.querySelector("[data-username]")?.textContent, hi: document.querySelector("[data-greeting]")?.textContent }));
  check("…and loaded back on the profile page", shown.u === aliceName && shown.n === "Alice L." && shown.at === `@${aliceName}` && shown.hi.startsWith("Hello, Alice L. @"), shown);
  await A.shot("01-profile");

  B = await launch(mkdtempSync(join(tmpdir(), "profile-b-")));
  await signIn(B, bob.email, bob.password);
  await B.go("/account");
  check("bob's profile page shows bob, not alice", await B.evaluate(() => document.querySelector("input[name=displayName]").value === "Bob" && document.querySelector("input[name=username]").value === ""));
  await B.fill({ username: aliceName.toUpperCase() });
  await B.submitFresh("Save");
  check("usernames are unique, case-insensitively: bob can't take alice's", /taken/.test((await B.formState()).fieldErrors.username ?? "") && (await profile(bob.id)).username === null);
  await B.fill({ username: `bob_${run}` });
  await B.submitFresh("Save");
  check("bob picks his own", (await profile(bob.id)).username === `bob_${run}`);

  // ===== Profile picture =====================================================================
  heading("Profile picture");
  await A.go("/account");
  check("no picture yet: initials", await A.evaluate(() => document.querySelector(".avatar")?.dataset.avatar === "initials" && document.querySelector(".avatar").textContent.trim() === "AL"));
  await setFile(A, "input[data-avatar-input]", notImage);
  await A.waitFor(() => [...document.querySelectorAll(".account-msg")].some((m) => /image file/.test(m.textContent)));
  check("a text file is refused before upload", /image file/.test((await msgs(A)).join(" ")));
  await setFile(A, "input[data-avatar-input]", avatarPng);
  await A.waitFor(() => [...document.querySelectorAll("button")].some((b) => b.textContent === "Save picture"));
  const prev = await A.evaluate(() => { const i = document.querySelector(".avatar img"); return { src: i?.src.slice(0, 5), w: i?.naturalWidth, h: i?.naturalHeight }; });
  check("picked picture previewed, cropped square in the browser (1200×800 → 512×512)", prev.src === "blob:" && prev.w === 512 && prev.h === 512, prev);
  await A.click("button", "Save picture");
  await waitMsg(A, /picture is updated/);
  p = await profile(alice.id);
  let files = await avatarFiles(alice.id);
  check("saved: profile points at a file in alice's own folder", new RegExp(`^${alice.id}/avatar-[0-9a-f]{32}\\.(webp|jpg)$`).test(p.avatar_path ?? "") && files.length === 1 && p.avatar_path.endsWith(files[0]), { path: p.avatar_path, files });
  const pub = service.storage.from("avatars").getPublicUrl(p.avatar_path).data.publicUrl;
  const img = await fetch(pub);
  const bytes = Buffer.from(await img.arrayBuffer());
  check("…the stored file is a real small image (WebP/JPEG, under 1 MB)", img.ok && /image\/(webp|jpeg)/.test(img.headers.get("content-type")) && bytes.length < 1024 * 1024 && (bytes.subarray(8, 12).toString() === "WEBP" || bytes[0] === 0xff), `${img.status} ${img.headers.get("content-type")} ${bytes.length} B`);
  await A.go("/account");
  const loaded = await A.waitFor(() => { const i = document.querySelector(".avatar img"); return i?.complete && i.naturalWidth ? { src: i.src.includes("/_next/image?") ? new URL(i.src).searchParams.get("url") : i.src, w: i.naturalWidth } : null; });
  check("…and loaded back on the profile page (served resized by next/image since 5.4)", loaded?.src === pub && loaded.w > 0 && loaded.w <= 512, loaded);
  await setFile(A, "input[data-avatar-input]", avatarJpg);
  await A.waitFor(() => [...document.querySelectorAll("button")].some((b) => b.textContent === "Save picture"));
  await A.click("button", "Save picture");
  await waitMsg(A, /picture is updated/);
  const p2 = await profile(alice.id);
  files = await avatarFiles(alice.id);
  check("replacing it: new file, the old one deleted (one file left)", p2.avatar_path !== p.avatar_path && files.length === 1 && p2.avatar_path.endsWith(files[0]), files);
  await A.shot("02-profile-picture");

  // ===== Favourites + preferences ============================================================
  heading("Favourite artists, genres and moods");
  await A.go("/account/preferences");
  const offered = await A.evaluate(() => Object.fromEntries([...document.querySelectorAll(".chips-group")].map((g) => [g.querySelector("legend").textContent, [...g.querySelectorAll(".chip span")].map((s) => s.textContent)])));
  check("artists offered = those with published songs (lumen, velvet)", offered.Artists?.includes(lumen.name) && offered.Artists?.includes(velvet.name), offered.Artists);
  check("all genres and moods offered", offered.Genres?.length === genres.length && offered.Moods?.length === moods.length);
  const [g1, g2] = genres;
  const [m1, m2, m3] = moods;
  for (const name of [lumen.name, g1.name, g2.name, m1.name, m3.name]) await A.click(".chip", name);
  await A.click("form button[type=submit]", "Save favourites");
  await waitMsg(A, /favourites are saved/);
  const fav = async () => ({
    artists: (await rowsOf("favourite_artists", "user_id", alice.id)).map((r) => r.artist_id).sort(),
    genres: (await rowsOf("favourite_genres", "user_id", alice.id)).map((r) => r.genre_id).sort(),
    moods: (await rowsOf("favourite_moods", "user_id", alice.id)).map((r) => r.mood_id).sort(),
  });
  let f1 = await fav();
  check("saved in the database", f1.artists.join() === lumen.id && f1.genres.join() === [g1.id, g2.id].sort().join() && f1.moods.join() === [m1.id, m3.id].sort().join(), f1);
  await A.go("/account/preferences");
  const ticked = () => A.evaluate(() => [...document.querySelectorAll(".chip input:checked")].map((i) => i.nextElementSibling.textContent).sort());
  check("…and loaded back ticked", (await ticked()).join("|") === [lumen.name, g1.name, g2.name, m1.name, m3.name].sort().join("|"), await ticked());
  for (const name of [g2.name, m3.name, velvet.name, m2.name]) await A.click(".chip", name);
  await A.click("form button[type=submit]", "Save favourites");
  await waitMsg(A, /favourites are saved/);
  f1 = await fav();
  check("changing them: unticked removed, newly ticked added", f1.artists.join() === [lumen.id, velvet.id].sort().join() && f1.genres.join() === String(g1.id) && f1.moods.join() === [m1.id, m2.id].sort().join(), f1);
  await A.shot("03-preferences");

  heading("Music preferences, applied by the player");
  await A.go("/");
  await playerReady(A);
  let q = await queueTitles(A);
  check("defaults: the explicit song is in the queue", q.includes(S.two.title), q);
  await A.evaluate(() => (window.__samePage = true));
  await A.click("[data-profile]");
  await A.waitFor(() => location.pathname === "/account");
  await A.click("nav[aria-label=Account] a", "Preferences");
  await A.waitFor(() => location.pathname === "/account/preferences" && !!document.querySelector("input[name=explicit]"));
  await A.hydrated();
  await A.click(".toggle label", "Include explicit songs");
  await A.click(".toggle label", "Play the next song automatically");
  await A.click("form button[type=submit]", "Save preferences");
  await waitMsg(A, /music preferences are saved/);
  p = await profile(alice.id);
  check("saved: explicit off, autoplay off", p.pref_explicit === false && p.pref_autoplay === false);
  // The player hears about the new preferences from /api/me/library (a few database round trips): wait for it.
  await A.click(".player-modes .player-icon[aria-label=Queue]");
  await A.waitFor((t) => { const titles = [...document.querySelectorAll(".player-queue-title")].map((e) => e.textContent); return titles.length > 0 && !titles.some((x) => x.includes(t)); }, S.two.title, 8000);
  await A.click(".player-modes .player-icon[aria-label=Queue]");
  q = await queueTitles(A);
  check("…the player drops the explicit song at once (no reload)", !q.includes(S.two.title) && q.includes(S.one.title), q);
  check("…still the same page load", await A.evaluate(() => window.__samePage === true));
  await A.go("/account/preferences");
  check("…and loaded back", await A.evaluate(() => !document.querySelector("input[name=explicit]").checked && !document.querySelector("input[name=autoplay]").checked));
  const me1 = await A.evaluate(async () => { const r = await fetch("/api/me/library"); return { body: await r.json(), cc: r.headers.get("cache-control") }; });
  check("/api/me/library: signed in, alice's preferences, never cached", me1.body.signedIn && me1.body.prefs.explicit === false && me1.body.prefs.autoplay === false && /private, no-store/.test(me1.cc), me1);
  await A.go("/");
  await playerReady(A);
  // The preferences come from /api/me/library after the page loads: give them a moment to apply.
  await A.click(".player-modes .player-icon[aria-label=Queue]");
  await A.waitFor((t) => { const titles = [...document.querySelectorAll(".player-queue-title")].map((e) => e.textContent); return titles.length > 0 && !titles.some((x) => x.includes(t)); }, S.two.title, 8000);
  await A.click(".player-modes .player-icon[aria-label=Queue]");
  q = await queueTitles(A);
  check("fresh page load: the explicit song is never queued", q.length === 2 && !q.includes(S.two.title), q);
  await A.click(".player-transport .player-icon[aria-label=Play]");
  const first = await nowTitle(A);
  await playingTitle(A, first.replace(/^\s+/, ""));
  await nearEnd(A);
  const stopped = await A.waitFor((t) => { const a = document.querySelector("audio"); return a.paused && !document.querySelector(".player-title").textContent.includes(t); }, first, 8000);
  await sleep(1200);
  const afterEnd = await audio(A);
  check("autoplay off: at the end of a song the next one is selected, but doesn't start", !!stopped && afterEnd.paused, { first, now: await nowTitle(A), ...afterEnd });
  // Autoplay back on, from the API (as another tab would): the player picks it up after a navigation.
  const aliceApi = await apiAs(alice.email, alice.password);
  await aliceApi.from("profiles").update({ pref_autoplay: true }).eq("id", alice.id);
  await A.click("[data-profile]");
  await A.waitFor(() => location.pathname === "/account");
  await A.waitFor(async () => (await (await fetch("/api/me/library")).json()).prefs.autoplay === true);
  await sleep(500);
  // Repeat all, so the song after this one exists even at the end of the (two-song) queue.
  await A.click(".player-modes .player-icon[aria-label='Repeat: off']");
  await A.click(".player-transport .player-icon[aria-label=Play]");
  const second = await nowTitle(A);
  await playingTitle(A, second);
  await nearEnd(A);
  const moved = await A.waitFor((t) => { const a = document.querySelector("audio"); return !a.paused && a.currentTime > 0.1 && !document.querySelector(".player-title").textContent.includes(t); }, second, 10000);
  check("autoplay on: the next song starts by itself", !!moved, await nowTitle(A));
  await A.click(".player-transport .player-icon[aria-label=Pause]");
  await A.click(".player-modes .player-icon[aria-label='Repeat: all']");
  await A.click(".player-modes .player-icon[aria-label='Repeat: one']");

  // ===== Saved songs =========================================================================
  heading("Saved songs: the player's heart and the library");
  await A.go("/");
  await playerReady(A);
  const heartTitle = await nowTitle(A);
  const song = Object.values(S).find((s) => heartTitle.includes(s.title));
  const heart = () => A.evaluate(() => { const h = document.querySelector(".player-save"); return h ? { pressed: h.getAttribute("aria-pressed"), label: h.getAttribute("aria-label") } : null; });
  check("signed in: a save button next to the song playing", (await heart())?.label === `Save ${song.title}` && (await heart()).pressed === "false", await heart());
  await A.click(".player-save");
  await A.waitFor(() => document.querySelector(".player-save")?.getAttribute("aria-pressed") === "true");
  // The heart is optimistic: give the write itself up to 10 s to reach the database.
  const savedRows10s = async (want) => { let ids = []; for (let i = 0; i < 40; i++) { ids = (await rowsOf("saved_songs", "user_id", alice.id)).map((r) => r.song_id); if (ids.length === want) break; await sleep(250); } return ids; };
  let saved = await savedRows10s(1);
  check("heart → saved in the database", saved.length === 1 && saved[0] === song.id, saved);
  await A.go("/");
  await playerReady(A);
  await A.waitFor(() => document.querySelector(".player-save")?.getAttribute("aria-pressed") === "true", undefined, 8000);
  check("…shown as saved after a reload", (await heart())?.pressed === "true");
  // Save a second song through the queue: jump to it, heart it.
  const other = [S.one, S.three].find((s) => s.id !== song.id);
  await A.click(".player-modes .player-icon[aria-label=Queue]");
  await A.click(".player-queue-item", other.title);
  await A.waitFor((t) => document.querySelector(".player-title")?.textContent.includes(t), other.title);
  await closeQueue(A);
  await A.click(".player-save");
  await A.waitFor(() => document.querySelector(".player-save")?.getAttribute("aria-pressed") === "true");
  await A.click(".player-transport .player-icon[aria-label=Pause]");
  saved = await savedRows10s(2);
  check("second song saved", saved.length === 2 && saved.includes(other.id));
  await A.go("/account/library");
  let lib = await A.evaluate(() => [...document.querySelectorAll("[data-list=saved] .song-row")].map((r) => r.querySelector(".song-title").textContent));
  check("library lists both, most recently saved first", lib.length === 2 && lib[0].includes(other.title) && lib[1].includes(song.title), lib);
  await A.shot("04-library");
  await A.click(`.song-row[data-song-id="${song.id}"] .song-play`);
  const fromLibrary = await playingTitle(A, song.title);
  check("library: pressing a song plays it in the site player", !!fromLibrary);
  q = await queueTitles(A);
  check("…with the saved songs as the queue", q.length === 2 && q.includes(song.title) && q.includes(other.title), q);
  await A.click(".player-transport .player-icon[aria-label=Pause]");
  await A.click(`.song-row[data-song-id="${other.id}"] .row-icon[aria-pressed=true]`);
  await A.waitFor((id) => !document.querySelector(`.song-row[data-song-id="${id}"]`), other.id, 10000);
  saved = (await rowsOf("saved_songs", "user_id", alice.id)).map((r) => r.song_id);
  check("library heart: unsaved, gone from the list and the database", saved.length === 1 && saved[0] === song.id, saved);
  // Re-save `other` from the player for the playlist tests.
  await A.click(".player-modes .player-icon[aria-label=Queue]");
  await A.click(".player-queue-item", other.title);
  await A.waitFor((t) => document.querySelector(".player-title")?.textContent.includes(t), other.title);
  await closeQueue(A);
  await A.click(".player-transport .player-icon[aria-label=Pause]");
  await A.click(".player-save");
  await A.waitFor((id) => !!document.querySelector(`.song-row[data-song-id="${id}"]`), other.id, 10000);
  check("saving from the player while on the library page updates the list", await A.evaluate((id) => !!document.querySelector(`.song-row[data-song-id="${id}"]`), other.id));
  await savedRows10s(2); // don't navigate away from an unfinished save

  heading("Playlists");
  await A.go("/account/playlists");
  await A.fill({ name: "   " });
  await A.submitFresh("Create playlist");
  check("a blank name is refused", /name/.test((await A.formState()).fieldErrors.name ?? ""));
  await A.fill({ name: "Night   drive " });
  await A.submit("Create playlist");
  await A.waitFor(() => location.pathname.startsWith("/account/playlists/"), undefined, 20000);
  await A.hydrated();
  const plId = (await A.path()).split("/").pop();
  const pl = (await service.from("playlists").select("*").eq("id", plId).maybeSingle()).data;
  check("created (name tidied) and opened", pl?.user_id === alice.id && pl.name === "Night drive" && (await A.evaluate(() => document.querySelector("[data-playlist-name]")?.textContent)) === "Night drive", pl);
  check("…empty, pointing to saved songs", /No songs yet/.test(await A.evaluate(() => document.querySelector("main").textContent)));
  await A.go("/account/playlists");
  check("the playlists page lists the playlist", await A.evaluate((id) => !!document.querySelector(`.playlist-list [data-playlist-id="${id}"]`), plId));
  await A.go("/account/library");
  for (const s of [S.one, S.three]) {
    await A.evaluate((id, pid) => { const sel = document.querySelector(`.song-row[data-song-id="${id}"] select`); const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set; set.call(sel, pid); sel.dispatchEvent(new Event("change", { bubbles: true })); }, s.id, plId);
    await A.click(`.song-row[data-song-id="${s.id}"] .row-add button[type=submit]`);
    await A.waitFor((id) => /Added to/.test(document.querySelector(`.song-row[data-song-id="${id}"] .row-note`)?.textContent ?? ""), s.id, 15000);
  }
  let ps = (await service.from("playlist_songs").select("song_id, position").eq("playlist_id", plId).order("position")).data;
  check("songs added to the playlist, in order", ps.map((r) => r.song_id).join() === [S.one.id, S.three.id].join(), ps);
  await A.evaluate((id, pid) => { const sel = document.querySelector(`.song-row[data-song-id="${id}"] select`); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(sel, pid); sel.dispatchEvent(new Event("change", { bubbles: true })); }, S.one.id, plId);
  await A.click(`.song-row[data-song-id="${S.one.id}"] .row-add button[type=submit]`);
  await A.waitFor((id) => /Already in/.test(document.querySelector(`.song-row[data-song-id="${id}"] .row-note`)?.textContent ?? ""), S.one.id, 15000);
  check("adding it twice: 'Already in', no duplicate", ((await service.from("playlist_songs").select("song_id").eq("playlist_id", plId)).data ?? []).length === 2);
  await A.go(`/account/playlists/${plId}`);
  const order = () => A.evaluate(() => [...document.querySelectorAll("[data-list=playlist] .song-row")].map((r) => r.dataset.songId));
  check("playlist page shows them in order", (await order()).join() === [S.one.id, S.three.id].join());
  await A.click(`button[aria-label="Move ${S.three.title} up"]`);
  await A.waitFor((want) => [...document.querySelectorAll("[data-list=playlist] .song-row")].map((r) => r.dataset.songId).join() === want, [S.three.id, S.one.id].join(), 15000);
  await A.click(".playlist-order-bar .account-btn", "Save order");
  await A.waitFor(() => /Order saved/.test(document.querySelector(".playlist-editor .account-msg")?.textContent ?? ""), undefined, 15000);
  ps = (await service.from("playlist_songs").select("song_id, position").eq("playlist_id", plId).order("position")).data;
  check("reorder: moved up on the page and in the database", (await order()).join() === [S.three.id, S.one.id].join() && ps.map((r) => r.song_id).join() === [S.three.id, S.one.id].join(), ps);
  await A.click(".playlist-play .account-btn", "Play");
  check("Play: plays the playlist from its first song", !!(await playingTitle(A, S.three.title)));
  q = await queueTitles(A);
  check("…the queue is the playlist, in its order", q.join("|") === [S.three.title, S.one.title].join("|"), q);
  await A.click(".player-transport .player-icon[aria-label=Pause]");
  await A.shot("05-playlist");
  await A.fill({ name: "Late night drive" });
  await A.submitFresh("Rename");
  check("rename saved", (await service.from("playlists").select("name").eq("id", plId).single()).data.name === "Late night drive");
  await A.go(`/account/playlists/${plId}`);
  check("…and loaded back", (await A.evaluate(() => document.querySelector("[data-playlist-name]").textContent)) === "Late night drive");
  await A.click(`button[aria-label="Remove ${S.one.title} from this playlist"]`);
  await A.waitFor(() => document.querySelectorAll("[data-list=playlist] .song-row").length === 1, undefined, 15000);
  check("remove a song from the playlist", ((await service.from("playlist_songs").select("song_id").eq("playlist_id", plId)).data ?? []).map((r) => r.song_id).join() === S.three.id);

  heading("Unpublished songs in a library");
  await service.from("songs").update({ status: "draft", published_at: null }).eq("id", S.three.id);
  await A.go(`/account/playlists/${plId}`);
  const gone = await A.evaluate(() => { const r = document.querySelector("[data-list=playlist] .song-row"); return { un: r?.hasAttribute("data-unavailable"), t: r?.textContent, dis: r?.querySelector(".song-play").disabled }; });
  check("an unpublished song shows as no longer available (no title leaks), can't be played", gone.un && /No longer available/.test(gone.t) && !gone.t.includes(S.three.title) && gone.dis, gone);
  await service.from("songs").update({ status: "published", published_at: null }).eq("id", S.three.id);
  await sleep(3500);

  // ===== Isolation ===========================================================================
  heading("Each listener sees and changes only their own data");
  const bobApi = await apiAs(bob.email, bob.password);
  const peek = async (table) => ((await bobApi.from(table).select("*")).data ?? []).length;
  check("bob reads none of alice's favourites, saved songs, playlists or playlist songs", (await peek("favourite_artists")) + (await peek("favourite_genres")) + (await peek("favourite_moods")) + (await peek("saved_songs")) + (await peek("playlists")) + (await peek("playlist_songs")) === 0);
  check("bob reads only his own profile row", ((await bobApi.from("profiles").select("id")).data ?? []).map((r) => r.id).join() === bob.id);
  const tries = {
    saveForAlice: (await bobApi.from("saved_songs").insert({ user_id: alice.id, song_id: S.one.id })).error?.code,
    favForAlice: (await bobApi.from("favourite_genres").insert({ user_id: alice.id, genre_id: g1.id })).error?.code,
    intoAlicesPlaylist: (await bobApi.from("playlist_songs").insert({ playlist_id: plId, song_id: S.one.id, position: 9 })).error?.code,
    playlistAsAlice: (await bobApi.from("playlists").insert({ name: "x", user_id: alice.id })).error?.code,
    saveDraft: (await bobApi.from("saved_songs").insert({ user_id: bob.id, song_id: S.draft.id })).error?.code,
    avatarIntoAlicesFolder: (await bobApi.storage.from("avatars").upload(`${alice.id}/avatar-${"b".repeat(32)}.png`, readFileSync(avatarPng), { contentType: "image/png" })).error?.message,
    pointAtAlicesAvatar: (await bobApi.from("profiles").update({ avatar_path: p2.avatar_path }).eq("id", bob.id)).error?.code,
    textAsAvatar: (await bobApi.storage.from("avatars").upload(`${bob.id}/avatar-${"c".repeat(32)}.png`, readFileSync(notImage), { contentType: "text/plain" })).error?.message,
  };
  const renamed = await bobApi.from("profiles").update({ display_name: "hacked" }).eq("id", alice.id).select();
  const deleted = await bobApi.from("playlists").delete().eq("id", plId).select();
  check("bob can't save, favourite or add to a playlist for alice, or create one as her", tries.saveForAlice && tries.favForAlice && tries.intoAlicesPlaylist && tries.playlistAsAlice, tries);
  check("…can't save an unpublished song", tries.saveDraft === "42501", tries.saveDraft);
  check("…can't upload into alice's picture folder, point his profile at her picture, or upload a non-image", !!tries.avatarIntoAlicesFolder && tries.pointAtAlicesAvatar === "23514" && !!tries.textAsAvatar, tries);
  check("…can't rename alice or delete her playlist (no rows touched)", (renamed.data ?? []).length === 0 && (deleted.data ?? []).length === 0 && (await profile(alice.id)).display_name === "Alice L." && !!(await service.from("playlists").select("id").eq("id", plId).maybeSingle()).data);
  await B.go(`/account/playlists/${plId}`);
  check("bob opening alice's playlist URL: not found", /Nothing here yet/.test(await B.evaluate(() => document.querySelector("main")?.textContent ?? "")));
  await B.go("/account/library");
  const bobLibrary = await B.evaluate(() => /Nothing saved yet/.test(document.querySelector("main").textContent));
  await B.go("/account/playlists");
  check("bob's library and playlists are his own (empty)", bobLibrary && (await B.evaluate(() => /No playlists yet/.test(document.querySelector("main").textContent))));
  await B.go("/account/preferences");
  check("bob's preferences are his own (nothing ticked, defaults on)", await B.evaluate(() => document.querySelectorAll(".chip input:checked").length === 0 && document.querySelector("input[name=explicit]").checked && document.querySelector("input[name=autoplay]").checked));

  // ===== Loaded again after the browser restarts =============================================
  heading("Everything loads again after closing the browser");
  await A.close();
  A = await launch(profileDirA);
  // Whose session is in the reopened browser's own cookie jar? Tells a harness mix-up from a server one.
  const jarOwner = async (b) => { try { return JSON.parse(Buffer.from((await b.cookies()).sort((x, y) => (x.name < y.name ? -1 : 1)).map((c) => c.value).join("").replace(/^base64-/, ""), "base64url").toString()).user?.email ?? null; } catch { return null; } };
  console.log(`INFO  reopened: ports A ${A.port} / B ${B.port}, jar owner ${await jarOwner(A)}, at ${await A.path()}`);
  check("the reopened browser still holds alice's session cookie", (await jarOwner(A)) === alice.email, await jarOwner(A));
  await A.go("/account");
  const back = await A.waitFor(() => location.pathname === "/account" && document.querySelector(".avatar img")?.complete ? {
    u: document.querySelector("input[name=username]").value, img: ((s) => (s.includes("/_next/image?") ? new URL(s).searchParams.get("url") : s))(document.querySelector(".avatar img").src),
    saved: document.querySelector("[data-count=saved]")?.textContent, playlists: document.querySelector("[data-count=playlists]")?.textContent, fav: document.querySelector("[data-count=favourites]")?.textContent,
  } : null);
  check("profile: username, picture, counts", back?.u === aliceName && back.img.endsWith(p2.avatar_path) && back.saved === "2 songs" && back.playlists === "1 playlist" && /2 artists, 1 genre, 2 moods/.test(back.fav), back);
  await A.go("/account/preferences");
  check("preferences: favourites ticked, explicit still off, autoplay on", (await ticked()).length === 5 && (await A.evaluate(() => !document.querySelector("input[name=explicit]").checked && document.querySelector("input[name=autoplay]").checked)));
  await A.go("/account/library");
  const savedRows = await A.evaluate(() => document.querySelectorAll("[data-list=saved] .song-row").length);
  await A.go("/account/playlists");
  check("library: saved songs; playlists page: the playlist", savedRows === 2 && (await A.evaluate(() => document.querySelectorAll(".playlist-list li").length)) === 1);

  // ===== Settings ============================================================================
  heading("Settings");
  await A.go("/account/settings");
  const set = await A.evaluate(() => ({ email: document.querySelector("[data-email]")?.textContent, user: document.querySelector("[data-settings-username]")?.textContent, links: [...document.querySelectorAll("main a")].map((a) => a.textContent), buttons: [...document.querySelectorAll("main button")].map((b) => b.textContent) }));
  check("account details, password, sessions, delete", set.email === alice.email && set.user === `@${aliceName}` && set.links.includes("Change password") && ["Sign out", "Sign out on all devices", "Delete account…"].every((t) => set.buttons.includes(t)), set);
  await A.shot("06-settings");

  // ===== Mobile ==============================================================================
  heading("Mobile");
  await A.viewport(390, 844, true);
  await A.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  for (const [path, name] of [["/account", "07-mobile-profile"], ["/account/preferences", "08-mobile-preferences"], ["/account/library", "09-mobile-library"], [`/account/playlists/${plId}`, "10-mobile-playlist"], ["/account/settings", "11-mobile-settings"]]) {
    await A.go(path);
    const m = await A.evaluate(() => ({
      overflow: document.documentElement.scrollWidth > innerWidth,
      clear: document.querySelector("nav[aria-label=Account]").getBoundingClientRect().top > document.querySelector("nav[aria-label=Main]").getBoundingClientRect().bottom,
      small: [...document.querySelectorAll("main button:not(:disabled), main select, .chip span, nav[aria-label=Account] a")].filter((e) => e.getClientRects().length && e.getBoundingClientRect().height < 24).map((e) => e.textContent.slice(0, 20)),
    }));
    check(`mobile ${path}: no sideways scroll, clear of the header, targets ≥ 24 px`, !m.overflow && m.clear && m.small.length === 0, m);
    await A.shot(name);
  }
  await A.viewport(1440, 900);
  await A.send("Emulation.setTouchEmulationEnabled", { enabled: false });

  // ===== Delete account ======================================================================
  heading("Delete account");
  await A.go("/account/settings");
  await A.click("button", "Delete account…");
  await A.waitFor(() => !!document.querySelector("input[name=password]"));
  await A.fill({ password: "wrong-password-1" });
  await A.submitFresh("Delete my account");
  let fs = await A.formState();
  check("needs the tick, and the right password", /Tick/.test(await A.evaluate(() => document.querySelector(".field-error")?.textContent ?? "")), fs);
  await A.click(".check");
  await A.fill({ password: "wrong-password-1" });
  await A.submitFresh("Delete my account");
  fs = await A.formState();
  check("wrong password refused; nothing deleted", /isn't your password/.test(fs.fieldErrors.password ?? "") && !!(await profile(alice.id)), fs);
  await A.evaluate(() => { const c = document.querySelector(".check input"); if (!c.checked) c.click(); });
  await A.fill({ password: alice.password });
  await A.submit("Delete my account");
  await A.waitFor(() => location.pathname === "/login", undefined, 20000);
  await A.hydrated();
  check("deleted → sign-in page says so, signed out", (await A.path()) === "/login?notice=account-deleted" && /deleted/.test((await A.formState()).message ?? "") && (await A.cookies()).length === 0);
  const { data: gu } = await service.auth.admin.getUserById(alice.id);
  const leftovers = {
    user: !!gu?.user, profile: !!(await profile(alice.id)),
    favourites: (await rowsOf("favourite_artists", "user_id", alice.id)).length + (await rowsOf("favourite_genres", "user_id", alice.id)).length + (await rowsOf("favourite_moods", "user_id", alice.id)).length,
    saved: (await rowsOf("saved_songs", "user_id", alice.id)).length, playlists: (await rowsOf("playlists", "user_id", alice.id)).length,
    playlistSongs: (await rowsOf("playlist_songs", "playlist_id", plId)).length, files: (await avatarFiles(alice.id)).length,
  };
  check("…account, profile, picture, favourites, saved songs and playlists all gone", Object.values(leftovers).every((v) => !v), leftovers);
  check("…bob's account untouched", (await profile(bob.id))?.username === `bob_${run}`);
  await A.go("/");
  await playerReady(A);
  check("after deleting: the player has no save button again", await A.evaluate(() => !document.querySelector(".player-save")));

  heading("Overall");
  check("no page errors", A.pageErrors.length + (B?.pageErrors.length ?? 0) === 0, [...A.pageErrors, ...(B?.pageErrors ?? [])]);
  const unexpected = [...A.consoleErrors, ...(B?.consoleErrors ?? [])].filter((e) => !/Failed to load resource/.test(e));
  check("no unexpected console errors", unexpected.length === 0, unexpected);
} catch (e) {
  check("test ran to completion", false, String(e?.stack ?? e));
} finally {
  heading("Cleanup");
  for (const id of users) {
    const files = await avatarFiles(id);
    if (files.length) await service.storage.from("avatars").remove(files.map((f) => `${id}/${f}`));
    await service.auth.admin.deleteUser(id);
  }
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
    profiles: users.length ? ((await service.from("profiles").select("id").in("id", users)).data ?? []).length : 0,
    songs: ((await service.from("songs").select("id").like("slug", `%-${run}`)).data ?? []).length,
    artists: ((await service.from("artists").select("id").like("slug", `%-${run}`)).data ?? []).length,
    files: (await Promise.all(users.map(avatarFiles))).flat().length,
  };
  check("test users, songs, artists and files removed", Object.values(left).every((v) => v === 0), left);
  writeFileSync(join(out, "profile-results.json"), JSON.stringify({ base: BASE, ranAt: new Date().toISOString(), failures, results }, null, 2));
  console.log(`\n${results.length - failures}/${results.length} passed`);
  await A?.close();
  await B?.close();
  rmSync(tmp, { recursive: true, force: true });
  process.exit(failures ? 1 : 0);
}
