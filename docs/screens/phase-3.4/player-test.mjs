// Phase 3.4: drive the custom music player with real uploaded audio and verify every control.
//
//   node docs/screens/phase-3.4/player-test.mjs [baseUrl]     (default http://localhost:3123)
//
// Needs: the app running (`next start -p 3123`), ffmpeg/ffprobe on PATH, and SUPABASE_URL /
// SUPABASE_SECRET_KEY in .env.local. Creates a temporary artist and three published songs whose
// real MP3s (and one JPEG cover) are uploaded to Storage, plays them through the public site in
// headless Edge with real mouse and keyboard input, then deletes the records and their files.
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
const out = resolve("docs/screens/phase-3.4");
mkdirSync(out, { recursive: true });
const run = Date.now().toString(36);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let failures = 0;
const results = [];
const check = (name, ok, detail = "") => {
  if (!ok) failures++;
  const d = typeof detail === "string" ? detail : JSON.stringify(detail);
  results.push({ name, ok: !!ok, detail: d });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${d ? `  (${d.slice(0, 180)})` : ""}`);
};

// ---- real media -------------------------------------------------------------------------------
const tmp = mkdtempSync(join(tmpdir(), "aqsh-player-"));
const ff = (...a) => execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...a]);
const probe = (f) => Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f]).toString().trim());
// Three songs of different lengths and pitch, so each is recognisable. Uploaded oldest first:
// the player lists newest first, so the queue order is C, B, A.
const specs = [
  { key: "A", title: `Player Test A ${run}`, freq: 220, secs: 9 },
  { key: "B", title: `Player Test B ${run}`, freq: 330, secs: 7 },
  { key: "C", title: `Player Test C ${run}`, freq: 440, secs: 11, cover: true },
];
for (const s of specs) {
  s.file = join(tmp, `tone-${s.key}.mp3`);
  ff("-f", "lavfi", "-i", `sine=frequency=${s.freq}:duration=${s.secs}`, "-ar", "44100", "-ac", "2", "-b:a", "128k", s.file);
  s.duration = probe(s.file);
}
const coverFile = join(tmp, "cover.jpg");
ff("-f", "lavfi", "-i", "gradients=s=800x800:c0=0xd9a9bd:c1=0x19191c", "-frames:v", "1", "-q:v", "3", coverFile);

// ---- browser (CDP) ----------------------------------------------------------------------------
const port = 9400 + Math.floor(Math.random() * 500); // a fresh port: a just-closed Edge can hold the last one briefly
const edge = spawn("C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", ["--headless=new", `--remote-debugging-port=${port}`,
  `--user-data-dir=${mkdtempSync(join(tmpdir(), "player-edge-"))}`, "--no-first-run", "--hide-scrollbars", "--force-color-profile=srgb", "--mute-audio", "about:blank"]);
let target;
for (let i = 0; i < 50 && !target; i++) { await sleep(200); try { target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === "page"); } catch {} }
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r));
let mid = 0; const pending = new Map(); const pageErrors = []; const consoleErrors = []; const requests = [];
ws.addEventListener("message", (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); if (m.error) rej(new Error(JSON.stringify(m.error))); else res(m.result); return; }
  if (m.method === "Runtime.exceptionThrown") pageErrors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
  if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") consoleErrors.push(m.params.args.map((a) => a.value ?? a.description).join(" "));
  if (m.method === "Network.requestWillBeSent") requests.push(m.params.request.url);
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
const touch = (on) => send("Emulation.setTouchEmulationEnabled", { enabled: on, maxTouchPoints: on ? 5 : 1 });
async function go(path) {
  await send("Page.navigate", { url: BASE + path });
  await waitFor(() => document.readyState === "complete");
  await sleep(300);
}
const shot = async (name) => writeFileSync(join(out, `${name}.png`), Buffer.from((await send("Page.captureScreenshot", { format: "png" })).data, "base64"));

// Page-side helpers: the audio element and the player's visible state.
const S = () => {
  const a = document.querySelector("audio");
  const p = document.querySelector(".player");
  const vis = (el) => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden";
  const btn = (label) => [...document.querySelectorAll(".player .player-icon")].find((b) => vis(b) && (b.getAttribute("aria-label") === label || b.getAttribute("aria-label")?.startsWith(label + ":")));
  const seek = [...document.querySelectorAll(".player-seek")].find(vis);
  return {
    exists: !!p,
    title: p?.querySelector(".player-title")?.textContent.trim(),
    artist: p?.querySelector(".player-artist")?.textContent.trim(),
    state: p?.dataset.state,
    paused: a?.paused, time: a?.currentTime ?? 0, duration: a?.duration, src: a?.getAttribute("src") ?? "", currentSrc: a?.currentSrc ?? "",
    volume: a?.volume, muted: a?.muted, loop: a?.loop, readyState: a?.readyState,
    elapsedText: seek?.previousElementSibling?.textContent, durationText: seek?.nextElementSibling?.textContent, seekValue: seek ? Number(seek.value) : null,
    playLabel: (btn("Play") ?? btn("Pause"))?.getAttribute("aria-label"),
    nextDisabled: btn("Next")?.disabled,
    shuffle: btn("Shuffle")?.getAttribute("aria-pressed"),
    repeat: btn("Repeat")?.getAttribute("aria-label"),
    mute: (btn("Mute") ?? btn("Unmute"))?.getAttribute("aria-label"),
    volumeSlider: [...document.querySelectorAll(".player-volume-range")].find(vis)?.value,
    queue: [...document.querySelectorAll(".player-queue-item")].map((li) => ({ title: li.querySelector(".player-queue-title")?.textContent, current: li.hasAttribute("aria-current") })),
    panelOpen: !!document.querySelector(".player-panel"),
    error: p?.querySelector(".player-error")?.textContent ?? null,
    media: navigator.mediaSession?.metadata?.title ?? null,
    mediaState: navigator.mediaSession?.playbackState,
  };
};
const state = () => evaluate(S);

/** Real mouse click at the centre of the first visible element matching `selector` (or a label). */
async function click(selector, { label, at } = {}) {
  const box = await evaluate((sel, lab) => {
    const vis = (el) => el.getClientRects().length > 0;
    const el = [...document.querySelectorAll(sel)].find((e) => vis(e) && (!lab || e.getAttribute("aria-label") === lab || e.getAttribute("aria-label")?.startsWith(lab + ":") || (!e.classList.contains("player-icon") && e.textContent.includes(lab))));
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: r.left, y: r.top, w: r.width, h: r.height };
  }, selector, label ?? null);
  if (!box) throw new Error(`nothing to click: ${selector} ${label ?? ""}`);
  const x = box.x + (at ?? 0.5) * box.w, y = box.y + box.h / 2;
  const hit = await evaluate((x, y, sel) => !!document.elementFromPoint(x, y)?.closest(sel), x, y, selector);
  if (!hit) throw new Error(`${selector} ${label ?? ""} is covered at ${x},${y}`);
  for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) {
    await send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: type === "mouseMoved" ? 0 : 1 });
  }
  await sleep(150);
}
async function tap(selector, label) {
  const box = await evaluate((sel, lab) => {
    const el = [...document.querySelectorAll(sel)].find((e) => e.getClientRects().length > 0 && (!lab || e.getAttribute("aria-label") === lab || e.getAttribute("aria-label")?.startsWith(lab + ":")));
    const r = el?.getBoundingClientRect();
    return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;
  }, selector, label ?? null);
  if (!box) throw new Error(`nothing to tap: ${selector} ${label ?? ""}`);
  await send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [box] });
  await send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await sleep(250);
}
const key = async (k, code, keyCode) => {
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: keyCode });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: keyCode });
  await sleep(150);
};
const focus = (sel) => evaluate((s) => { const el = [...document.querySelectorAll(s)].find((e) => e.getClientRects().length > 0); el?.focus(); return !!el; }, sel);
const playing = (title) => waitFor((t) => { const a = document.querySelector("audio"); return !a.paused && a.currentTime > 0.3 && document.querySelector(".player-title")?.textContent.includes(t); }, title, 15000);
const near = (a, b, tol) => Math.abs(a - b) <= tol;
const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

const created = { artist: null, songs: [] };
try {
  // ===== Real songs in Supabase ===========================================================
  const { data: artist, error: ae } = await service.from("artists").insert({ slug: `player-test-${run}`, name: `Player Test Artist ${run}` }).select().single();
  if (ae) throw ae;
  created.artist = artist.id;
  for (const s of specs) {
    const { data: song, error } = await service.from("songs").insert({ slug: `player-test-${s.key.toLowerCase()}-${run}`, title: s.title, artist_id: artist.id }).select().single();
    if (error) throw error;
    created.songs.push(song.id);
    s.id = song.id;
    const path = `songs/${song.id}/audio-${run}.mp3`;
    const bytes = readFileSync(s.file);
    const up = await service.storage.from("audio").upload(path, bytes, { contentType: "audio/mpeg" });
    if (up.error) throw up.error;
    const patch = { audio_path: path, audio_mime_type: "audio/mpeg", audio_size_bytes: bytes.length, duration_ms: Math.round(s.duration * 1000) };
    if (s.cover) {
      const cpath = `songs/${song.id}/cover-${run}.jpg`;
      const cu = await service.storage.from("artwork").upload(cpath, readFileSync(coverFile), { contentType: "image/jpeg" });
      if (cu.error) throw cu.error;
      Object.assign(patch, { artwork_path: cpath, artwork_width: 800, artwork_height: 800 });
      s.coverUrl = service.storage.from("artwork").getPublicUrl(cpath).data.publicUrl;
    }
    const { error: pe } = await service.from("songs").update(patch).eq("id", song.id);
    if (pe) throw pe;
    // Publish with the database's own now() (null → trigger), one after another so the order is fixed.
    const { error: pub } = await service.from("songs").update({ status: "published", published_at: null }).eq("id", song.id);
    if (pub) throw pub;
    await sleep(1100);
  }
  const [A, B, C] = specs;
  check("3 real songs uploaded to Storage and published", created.songs.length === 3, specs.map((s) => `${s.key} ${s.duration.toFixed(2)}s`).join(", "));
  await sleep(3500); // the local clock runs a few seconds ahead of the database

  // ===== Desktop 1440 ======================================================================
  await viewport(1440, 900);
  await go("/");
  await waitFor(() => !!document.querySelector(".player"));
  let s = await state();
  check("player appears with the newest song first, paused", s.exists && s.title === C.title && s.state === "paused" && s.playLabel === "Play", s);
  check("title and artist shown", s.artist === `Player Test Artist ${run}`, s.artist);
  const art = await waitFor(() => { const i = document.querySelector(".player-now .player-art img"); return i?.complete && i.naturalWidth > 0 ? { src: i.src, w: i.naturalWidth } : null; });
  // Since Phase 5.4 storage artwork goes through next/image, resized to the thumbnail size.
  const artSrc = art ? (art.src.includes("/_next/image?") ? new URL(art.src).searchParams.get("url") : art.src) : null;
  check("album artwork shown (the uploaded JPEG, resized for the thumbnail)", artSrc === C.coverUrl && art.w > 0 && art.w <= 800, art);
  check("duration known before loading (from the database)", s.durationText === fmt(C.duration) && s.elapsedText === "0:00", `${s.elapsedText} / ${s.durationText}`);
  check("no audio is fetched before play", s.src === "" && !requests.some((u) => u.includes("/playback")));
  check("media session metadata", s.media === C.title, s.media);
  await shot("01-desktop-paused");

  // Play / pause
  await click(".player-icon", { label: "Play" });
  check("Play: the uploaded audio plays (time advances)", !!(await playing(C.title)));
  s = await state();
  const signed = requests.find((u) => u.includes(`/storage/v1/object/sign/audio/songs/${C.id}/`));
  check("…streamed through the playback route, redirected to a signed Storage URL", s.src.includes(`/api/songs/${C.id}/playback?redirect`) && !!signed, (signed ?? "no signed request").replace(/token=.*/, "token=…"));
  check("…button becomes Pause, player shows the playing state", s.playLabel === "Pause" && s.state === "playing" && s.mediaState === "playing");
  check("…audio duration matches the file", near(s.duration, C.duration, 0.1), `${s.duration} vs ${C.duration}`);
  await sleep(1200);
  s = await state();
  check("current time display follows the audio", s.elapsedText === fmt(s.time) || s.elapsedText === fmt(s.time - 0.05), `${s.elapsedText} at ${s.time.toFixed(2)}`);
  check("progress bar follows the audio", near(s.seekValue / 1000, s.time / s.duration, 0.03), `${s.seekValue} at ${(s.time / s.duration).toFixed(3)}`);
  await shot("02-desktop-playing");
  await click(".player-icon", { label: "Pause" });
  s = await state();
  const pausedAt = s.time;
  await sleep(800);
  s = await state();
  check("Pause: playback stops and time holds", s.paused && s.time === pausedAt && s.playLabel === "Play" && s.state === "paused", s.time);
  await click(".player-icon", { label: "Play" });
  check("Play again resumes from the same point", !!(await waitFor((t) => { const a = document.querySelector("audio"); return !a.paused && a.currentTime > t; }, pausedAt)));

  // Seek: click the progress line, then the keyboard
  await click(".player-seek", { at: 0.3 });
  await sleep(300);
  s = await state();
  check("Seek by clicking the progress bar (to ~30%)", near(s.time, C.duration * 0.3, 0.8), `${s.time.toFixed(2)} of ${C.duration}`);
  await focus(".player-seek");
  const before = (await state()).time;
  await key("ArrowRight", "ArrowRight", 39);
  await sleep(250);
  s = await state();
  check("Seek by keyboard (→ = +5 s)", near(s.time - before, 5, 0.8), `${before.toFixed(2)} → ${s.time.toFixed(2)}`);
  await key("Home", "Home", 36);
  s = await state();
  check("Home seeks to the start", s.time < 0.8, s.time);

  // Next / previous
  await click(".player-icon", { label: "Next" });
  check("Next: the second song plays", !!(await playing(B.title)));
  s = await state();
  check("…from its own audio, with its own duration", s.src.includes(B.id) && near(s.duration, B.duration, 0.1) && s.durationText === fmt(B.duration));
  check("…no artwork: the placeholder shows instead", await evaluate(() => !document.querySelector(".player-now .player-art img") && !!document.querySelector(".player-now .player-art")));
  await sleep(3600);
  await click(".player-icon", { label: "Previous" });
  await sleep(300);
  s = await state();
  check("Previous after 3 s restarts the current song", s.title === B.title && s.time < 1.2, `${s.title} ${s.time.toFixed(2)}`);
  await click(".player-icon", { label: "Previous" });
  check("Previous within 3 s goes back to the previous song", !!(await playing(C.title)));
  await click(".player-icon", { label: "Previous" });
  await sleep(300);
  s = await state();
  check("Previous on the first song (repeat off) restarts it", s.title === C.title && s.time < 1, s.time);

  // Volume and mute
  await click(".player-volume-range", { at: 0.4 });
  s = await state();
  check("Volume slider sets the audio volume", near(s.volume, 0.4, 0.06) && near(Number(s.volumeSlider), 40, 6), `${s.volume} / ${s.volumeSlider}`);
  await focus(".player-volume-range");
  await key("ArrowRight", "ArrowRight", 39);
  s = await state();
  check("Volume by keyboard (+5%)", near(s.volume, 0.45, 0.06), s.volume);
  const vol = s.volume;
  await click(".player-icon", { label: "Mute" });
  s = await state();
  check("Mute: audio muted, icon says Unmute, slider shows 0", s.muted && s.mute === "Unmute" && s.volumeSlider === "0" && !s.paused);
  await click(".player-icon", { label: "Unmute" });
  s = await state();
  check("Unmute restores the previous volume", !s.muted && near(s.volume, vol, 0.001) && s.mute === "Mute", s.volume);

  // Shuffle
  await click(".player-icon", { label: "Queue" });
  s = await state();
  check("Queue panel opens with three songs in order", s.panelOpen && s.queue.map((q) => q.title).join("|") === [C, B, A].map((x) => x.title).join("|") && s.queue[0].current, s.queue);
  await shot("03-desktop-queue");
  // Shuffle is random: toggle until the order differs (1 in 2 chance each time for 3 songs with the current one pinned).
  let shuffled = false;
  for (let i = 0; i < 8 && !shuffled; i++) {
    await click(".player-modes .player-icon", { label: "Shuffle" });
    s = await state();
    if (s.shuffle === "true") {
      shuffled = s.queue[0].title === C.title && s.queue[0].current && s.queue.map((q) => q.title).join("|") !== [C, B, A].map((x) => x.title).join("|");
      if (!shuffled) await click(".player-modes .player-icon", { label: "Shuffle" });
    }
  }
  check("Shuffle: the current song stays first and keeps playing, the rest is reordered", shuffled && !s.paused, s.queue);
  check("…all three songs still in the queue", new Set(s.queue.map((q) => q.title)).size === 3);
  await click(".player-modes .player-icon", { label: "Shuffle" });
  s = await state();
  check("Shuffle off: original order back, current song unchanged", s.shuffle === "false" && s.queue.map((q) => q.title).join("|") === [C, B, A].map((x) => x.title).join("|") && s.queue[0].current && s.title === C.title);

  // Queue: jump, remove
  await click(".player-queue-play", { label: A.title });
  check("Queue: clicking a song plays it", !!(await playing(A.title)));
  s = await state();
  check("…and marks it as current", s.queue[2].current && !s.queue[0].current);
  check("Next is disabled on the last song with repeat off", s.nextDisabled === true);

  // Repeat all / one / off
  await click(".player-modes .player-icon", { label: "Repeat" });
  s = await state();
  check("Repeat cycles to all", s.repeat === "Repeat: all" && s.nextDisabled === false);
  await click(".player-icon", { label: "Next" });
  check("Repeat all: Next on the last song wraps to the first", !!(await playing(C.title)));
  await click(".player-modes .player-icon", { label: "Repeat" });
  s = await state();
  check("Repeat cycles to one (the element loops)", s.repeat === "Repeat: one" && s.loop === true);
  await evaluate(() => { const a = document.querySelector("audio"); a.currentTime = a.duration - 1.2; });
  const looped = await waitFor(() => { const a = document.querySelector("audio"); return !a.paused && a.currentTime > 0.2 && a.currentTime < 3 ? a.currentTime : null; }, undefined, 8000);
  s = await state();
  check("Repeat one: the song restarts by itself at the end", !!looped && s.title === C.title, looped);
  await click(".player-modes .player-icon", { label: "Repeat" });
  s = await state();
  check("Repeat cycles back to off", s.repeat === "Repeat: off" && s.loop === false);

  // Automatic advance at the end of a song
  await evaluate(() => { const a = document.querySelector("audio"); a.currentTime = a.duration - 1; });
  check("At the end of a song the next one starts automatically", !!(await playing(B.title)));

  // Remove from the queue
  await click(".player-queue-remove", { label: `Remove ${A.title} from the queue` });
  s = await state();
  check("Queue: removing a song takes it out", s.queue.length === 2 && !s.queue.some((q) => q.title === A.title) && s.title === B.title && !s.paused, s.queue);
  check("…the playing song has no remove button", await evaluate(() => !document.querySelector(".player-queue-item[aria-current] .player-queue-remove")));
  check("…and Next is now disabled (B is last)", s.nextDisabled === true);
  // The end of the queue with repeat off: back to the first song, paused.
  await evaluate(() => { const a = document.querySelector("audio"); a.currentTime = a.duration - 0.8; });
  const stopped = await waitFor((t) => { const a = document.querySelector("audio"); return a.paused && document.querySelector(".player-title")?.textContent.includes(t); }, C.title, 8000);
  s = await state();
  check("End of the queue (repeat off): returns to the first song, paused", !!stopped && s.state === "paused" && s.playLabel === "Play", s.title);

  // Escape closes the panel
  await key("Escape", "Escape", 27);
  s = await state();
  check("Escape closes the queue panel", !s.panelOpen);

  // Volume persists across visits
  await go("/");
  await waitFor(() => !!document.querySelector(".player"));
  s = await state();
  check("Volume is remembered on the next visit", near(s.volume, vol, 0.001) && near(Number(s.volumeSlider), Math.round(vol * 100), 1), s.volume);

  // Layout: player on the edge grid, hero bar above it
  const layout = await evaluate(() => {
    // Content edges: first to last child, so a section's padding (the gutter) doesn't count.
    const r = (sel) => { const e = document.querySelector(sel); const kids = [...(e?.children ?? [])].filter((k) => k.getClientRects().length); const f = kids[0]?.getBoundingClientRect(), z = kids.at(-1)?.getBoundingClientRect(); const b = f && z ? { left: f.left, right: z.right, top: e.getBoundingClientRect().top, bottom: e.getBoundingClientRect().bottom, height: e.getBoundingClientRect().height } : e?.getBoundingClientRect(); return b ? { l: Math.round(b.left), r: Math.round(b.right), t: Math.round(b.top), b: Math.round(b.bottom), h: Math.round(b.height) } : null; };
    const heroBar = document.querySelector("[aria-label='Selected work'] .edge-grid");
    return {
      player: r(".player"), now: r(".player-now"), progress: r(".player-bar > .player-progress"), volume: r(".player-bar > .player-volume"),
      transport: r(".player-transport"), modes: r(".player-modes"), heroBarBottom: Math.round(heroBar.getBoundingClientRect().bottom),
      // Column 7's text edge (where "Prev" and the nav start): 6/8 of the width plus the gutter.
      navLeft: Math.round(innerWidth * 6 / 8 + parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--gutter"))),
      // The prev glyph's bar is drawn at x = 4 of its 16 px box.
      firstIcon: (() => { const b = document.querySelector(".player-transport .player-icon svg").getBoundingClientRect(); return { l: Math.round(b.left + b.width * 4 / 16) }; })(),
      overflow: document.documentElement.scrollWidth > innerWidth || document.documentElement.scrollHeight > innerHeight,
    };
  });
  const cols = [layout.now, layout.progress, layout.volume, layout.transport, layout.modes];
  check("desktop: slim bar (48 px + hairline)", layout.player.h <= 50, layout.player);
  check("desktop: sections sit side by side without overlap", cols.every((c, i) => i === 0 || c.l >= cols[i - 1].r - 1), cols);
  check("desktop: transport lines up with the Prev / nav column", Math.abs(layout.firstIcon.l - layout.navLeft) <= 4, `${layout.firstIcon.l} vs ${layout.navLeft}`);
  check("desktop: the hero bar sits above the player", layout.heroBarBottom <= layout.player.t, `${layout.heroBarBottom} ≤ ${layout.player.t}`);
  check("desktop: no page scroll introduced", !layout.overflow);

  // ===== Laptop 1024 =======================================================================
  await viewport(1024, 768);
  await sleep(300);
  const lap = await evaluate(() => {
    const els = [".player-now", ".player-bar > .player-progress", ".player-bar > .player-volume", ".player-transport", ".player-modes"].map((s) => document.querySelector(s));
    const over = els.some((e) => e.scrollWidth > e.clientWidth + 1 && !e.classList.contains("player-now"));
    const boxes = els.map((e) => { const k = [...e.children].filter((c) => c.getClientRects().length); return { left: k[0].getBoundingClientRect().left, right: k.at(-1).getBoundingClientRect().right }; });
    return { over, sideBySide: boxes.every((b, i) => i === 0 || b.left >= boxes[i - 1].right - 1), modesRight: Math.round(boxes[4].right), w: innerWidth };
  });
  check("1024: all controls fit their columns", !lap.over && lap.sideBySide && lap.modesRight <= lap.w, lap);
  await shot("04-laptop-1024");

  // ===== Mobile 390 (touch) ================================================================
  await viewport(390, 844, true);
  await touch(true);
  await go("/");
  await waitFor(() => !!document.querySelector(".player"));
  const mob = await evaluate(() => {
    const vis = (sel) => [...document.querySelectorAll(sel)].filter((e) => e.getClientRects().length > 0).length;
    const p = document.querySelector(".player").getBoundingClientRect();
    const heroBar = document.querySelector("[aria-label='Selected work'] .edge-grid").getBoundingClientRect();
    const icons = [...document.querySelectorAll(".player-transport .player-icon")].map((b) => b.getBoundingClientRect());
    return {
      h: Math.round(p.height), transport: vis(".player-transport .player-icon"), hiddenSeek: vis(".player-bar .player-seek"), hiddenModes: vis(".player-modes"),
      line: vis(".player-line"), targets: icons.every((r) => r.width >= 44 && r.height >= 44), heroAbove: heroBar.bottom <= p.top + 1,
      overflow: document.documentElement.scrollWidth > innerWidth,
    };
  });
  check("mobile: compact bar with prev / play / next only", mob.transport === 3 && mob.hiddenSeek === 0 && mob.hiddenModes === 0 && mob.h <= 58, mob);
  check("mobile: hairline progress on the top edge", mob.line === 1);
  check("mobile: 44 px touch targets", mob.targets);
  check("mobile: hero bar above the player, no sideways scroll", mob.heroAbove && !mob.overflow, mob);
  await shot("05-mobile-bar");
  await tap(".player-icon", "Play");
  check("mobile: tap Play plays", !!(await playing(C.title)));
  await sleep(1500);
  const lineP = await evaluate(() => Number(getComputedStyle(document.querySelector(".player-line")).getPropertyValue("--p")));
  check("mobile: hairline shows progress", lineP > 0.05 && lineP < 0.6, lineP);
  await tap(".player-now");
  s = await state();
  const panel = await evaluate(() => {
    const vis = (sel) => [...document.querySelectorAll(sel)].filter((e) => e.getClientRects().length > 0).length;
    const r = document.querySelector(".player-panel").getBoundingClientRect();
    return { seek: vis(".player-panel .player-seek"), volume: vis(".player-panel .player-volume .player-icon"), modes: vis(".player-panel-modes .player-icon"), l: r.left, r: r.right, w: innerWidth };
  });
  check("mobile: tapping the song opens the panel with seek, volume, shuffle, repeat and the queue", s.panelOpen && panel.seek === 1 && panel.volume === 1 && panel.modes === 2 && s.queue.length === 3, panel);
  check("mobile: panel spans the screen width", panel.l === 0 && panel.r === panel.w);
  await tap(".player-panel-modes .player-icon", "Shuffle");
  s = await state();
  check("mobile: shuffle from the panel", s.shuffle === "true");
  await tap(".player-panel-modes .player-icon", "Shuffle");
  await tap(".player-panel-modes .player-icon", "Repeat");
  s = await state();
  check("mobile: repeat from the panel", s.repeat === "Repeat: all");
  await tap(".player-panel-modes .player-icon", "Repeat");
  await tap(".player-panel-modes .player-icon", "Repeat");
  await tap(".player-icon", "Next");
  check("mobile: Next", !!(await playing(B.title)));
  await shot("06-mobile-panel");
  await tap(".player-panel .player-icon", "Mute");
  s = await state();
  check("mobile: mute from the panel", s.muted === true);
  await tap(".player-panel .player-icon", "Unmute");
  await tap(".player-icon", "Pause");
  s = await state();
  check("mobile: Pause", s.paused && s.playLabel === "Play");
  await touch(false);

  // ===== A song that stops being playable ===================================================
  await viewport(1440, 900);
  await go("/");
  await waitFor(() => !!document.querySelector(".player"));
  await service.from("songs").update({ status: "draft", published_at: null }).eq("id", B.id);
  await click(".player-icon", { label: "Queue" });
  await click(".player-queue-play", { label: B.title });
  const err = await waitFor(() => document.querySelector(".player-error")?.textContent, undefined, 15000);
  s = await state();
  // Phase 3.5 words this case (deleted / unpublished) as "no longer available", distinct from loading errors.
  check("an unpublished song in the queue shows a clear message instead of failing silently", /no longer available/.test(err ?? "") && s.paused && s.playLabel === "Play", err);
  await click(".player-queue-play", { label: C.title });
  check("…and the next selection plays normally again", !!(await playing(C.title)) && !(await state()).error);
  await click(".player-icon", { label: "Pause" });

  check("no page errors", pageErrors.length === 0, pageErrors);
  check("no console errors", consoleErrors.length === 0, consoleErrors);
} catch (e) {
  check("test ran to completion", false, String(e?.stack ?? e));
} finally {
  // Remove the test songs, their files, and the artist: test records, not part of the library.
  for (const id of created.songs) {
    await service.from("songs").delete().eq("id", id);
    for (const bucket of ["audio", "artwork"]) {
      const { data } = await service.storage.from(bucket).list(`songs/${id}`);
      const files = (data ?? []).filter((o) => o.id !== null).map((o) => `songs/${id}/${o.name}`);
      if (files.length) await service.storage.from(bucket).remove(files);
    }
  }
  if (created.artist) await service.from("artists").delete().eq("id", created.artist);
  const left = (await service.from("songs").select("id").in("id", created.songs.length ? created.songs : ["00000000-0000-0000-0000-000000000000"])).data ?? [];
  let files = 0;
  for (const id of created.songs) for (const b of ["audio", "artwork"]) files += ((await service.storage.from(b).list(`songs/${id}`)).data ?? []).filter((o) => o.id !== null).length;
  check("cleanup: test songs, files and artist removed", left.length === 0 && files === 0, `${left.length} rows, ${files} files`);
  writeFileSync(join(out, "player-results.json"), JSON.stringify({ base: BASE, ranAt: new Date().toISOString(), failures, results }, null, 2));
  console.log(`\n${results.length - failures}/${results.length} passed`);
  ws.close();
  edge.kill();
  process.exit(failures ? 1 : 0);
}
