// Usage: node intro.mjs <outDir> [url]
// Tests the hero entrance on desktop and mobile: timed frames, CLS, first-paint
// hold, settled geometry, cleanup, reduced motion, skip-on-input, fail-safe.
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const outDir = process.argv[2];
const url = process.argv[3] ?? "http://localhost:3000/";
mkdirSync(outDir, { recursive: true });

const EDGE = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const port = 9334;
const browser = spawn(EDGE, ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), "intro-edge-"))}`,
  "--no-first-run", "--hide-scrollbars", "--force-color-profile=srgb", "about:blank"]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let target;
for (let i = 0; i < 50 && !target; i++) {
  await sleep(200);
  try { target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === "page"); } catch {}
}
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r));
let id = 0;
const pending = new Map();
const listeners = new Set();
const errors = [];
ws.addEventListener("message", (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) {
    const { res, rej } = pending.get(m.id);
    pending.delete(m.id);
    if (m.error) rej(new Error(JSON.stringify(m.error)));
    else res(m.result);
    return;
  }
  if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
  if (m.method === "Runtime.consoleAPICalled" && (m.params.type === "error" || m.params.type === "warning"))
    errors.push(`${m.params.type}: ` + m.params.args.map((a) => a.value ?? a.description).join(" ").slice(0, 300));
  for (const l of listeners) l(m);
});
const send = (method, params = {}) => new Promise((res, rej) => { const mid = ++id; pending.set(mid, { res, rej }); ws.send(JSON.stringify({ id: mid, method, params })); });
const evaluate = async (fn, arg) => {
  const r = await send("Runtime.evaluate", { expression: `(${fn})(${JSON.stringify(arg ?? null)})`, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
  return r.result.value;
};
const once = (method) => new Promise((res) => { const l = (m) => { if (m.method === method) { listeners.delete(l); res(m.params); } }; listeners.add(l); });
const shot = async (file) => {
  const s = await send("Page.captureScreenshot", { format: "jpeg", quality: 82 });
  writeFileSync(join(outDir, file), Buffer.from(s.data, "base64"));
};

await send("Page.enable");
await send("Runtime.enable");

// Injected before any page script: CLS observer, intro start time, and a
// per-frame log of whether any artwork was visible while the hold was on.
await send("Page.addScriptToEvaluateOnNewDocument", { source: `
  window.__cls = 0; window.__shifts = [];
  new PerformanceObserver((l) => { for (const e of l.getEntries()) { if (!e.hadRecentInput) { window.__cls += e.value; window.__shifts.push({ t: Math.round(e.startTime), v: +e.value.toFixed(4), src: e.sources?.map((s) => s.node?.nodeName + "." + (s.node?.className?.baseVal ?? s.node?.className ?? "")).slice(0, 3) }); } } }).observe({ type: "layout-shift", buffered: true });
  window.__flash = [];
  (function poll() {
    const hero = document.querySelector("section[aria-label]");
    if (hero) {
      const st = hero.dataset.intro;
      if (!window.__introStart && st === "playing") window.__introStart = performance.now();
      if (st === "pending") {
        const t = document.querySelector(".collage-tile"), c = document.querySelector("[data-char]");
        const o = (el) => el ? +getComputedStyle(el).opacity : null;
        window.__flash.push({ t: Math.round(performance.now()), tile: o(t), char: o(c) });
      }
      if (!window.__introEnd && window.__introStart && st === undefined) window.__introEnd = performance.now();
    }
    if (performance.now() < 15000) requestAnimationFrame(poll);
  })();
` });

const FINAL = () => {
  const hero = document.querySelector("section[aria-label]");
  const tiles = [...document.querySelectorAll(".collage-tile")];
  const cur = document.querySelector(".collage-tile[data-current]").getBoundingClientRect();
  const leftovers = tiles.filter((t) => ["opacity", "clip-path", "--is", "--ir"].some((p) => t.style.getPropertyValue(p))).length;
  const reveal = [...document.querySelectorAll("[data-reveal]")];
  const hidden = reveal.filter((el) => +getComputedStyle(el).opacity < 1).length;
  const inlineOnReveal = reveal.filter((el) => !el.classList.contains("collage-tile") && el.getAttribute("style")).length;
  const strokes = [...document.querySelectorAll("[data-profile] svg > *")].filter((s) => s.getAttribute("style")).length;
  const tileRects = tiles.map((t) => { const b = t.getBoundingClientRect(); return [Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)]; });
  return {
    introAttr: hero.dataset.intro ?? null,
    introMs: window.__introEnd && window.__introStart ? Math.round(window.__introEnd - window.__introStart) : null,
    holdStartedAt: window.__flash[0]?.t ?? null,
    pendingFrames: window.__flash.length,
    visibleWhilePending: window.__flash.filter((f) => f.tile > 0 || f.char > 0).length,
    cls: +window.__cls.toFixed(4), shifts: window.__shifts,
    dominant: [Math.round(cur.x), Math.round(cur.y), Math.round(cur.width), Math.round(cur.height)],
    tileTransitionsRestored: getComputedStyle(tiles[0]).transitionDuration,
    leftoverTileStyles: leftovers, hiddenRevealEls: hidden, inlineStylesLeft: inlineOnReveal, strokeStylesLeft: strokes,
    tileRects,
  };
};

const VIEWPORTS = [
  { name: "desktop-1440x900", w: 1440, h: 900, mobile: false },
  { name: "mobile-390x844", w: 390, h: 844, mobile: true },
];
const FRAMES = [0, 150, 400, 700, 1000, 1400, 1900, 2600, 4200];
const results = {};

async function load(vp, { reduced = false, block = false } = {}) {
  await send("Emulation.setDeviceMetricsOverride", { width: vp.w, height: vp.h, deviceScaleFactor: 1, mobile: vp.mobile });
  await send("Emulation.setTouchEmulationEnabled", { enabled: vp.mobile });
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: reduced ? "reduce" : "no-preference" }] });
  await send("Network.enable");
  await send("Network.setBlockedURLs", { urls: block ? ["*/_next/static/chunks/*"] : [] });
  await send("Network.setCacheDisabled", { cacheDisabled: false });
  const loaded = once("Page.loadEventFired");
  await send("Page.navigate", { url });
  return loaded;
}
const waitStart = async () => {
  for (let i = 0; i < 200; i++) { if (await evaluate(() => window.__introStart ?? null)) return; await sleep(20); }
  throw new Error("intro never started");
};
const removeDevBadge = () => evaluate(() => { document.querySelectorAll("nextjs-portal").forEach((n) => n.remove()); return true; });

// Warm up compilation.
await load(VIEWPORTS[0]); await sleep(4000);

for (const vp of VIEWPORTS) {
  // 1. Full intro, timed frames.
  await load(vp);
  await waitStart();
  const t0 = Date.now();
  for (const f of FRAMES) {
    const wait = f - (Date.now() - t0);
    if (wait > 0) await sleep(wait);
    await removeDevBadge();
    await shot(`${vp.name}-t${String(f).padStart(4, "0")}.jpg`);
  }
  const full = await evaluate(FINAL);

  // 2. Reference geometry with no animation (reduced motion), to prove the intro settles exactly there.
  await load(vp, { reduced: true });
  await sleep(1500);
  const reduced = await evaluate(FINAL);
  const sameGeometry = JSON.stringify(full.tileRects) === JSON.stringify(reduced.tileRects);

  // 3. Skip: browsing at 0.5s finishes the intro, then the collage travels normally.
  await load(vp);
  await waitStart();
  await sleep(500);
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 });
  await sleep(100);
  const afterSkip = await evaluate(() => ({ introAttr: document.querySelector("section[aria-label]").dataset.intro ?? null,
    title: document.querySelector("[data-title]").textContent,
    hidden: [...document.querySelectorAll("[data-reveal]")].filter((el) => +getComputedStyle(el).opacity < 1).length,
    transition: getComputedStyle(document.querySelector(".collage-tile")).transitionDuration }));
  await sleep(1400);
  await removeDevBadge();
  await shot(`${vp.name}-skip-then-next.jpg`);

  // 4. Fail-safe: block the JS chunks so hydration never happens.
  await load(vp, { block: true });
  await sleep(1000);
  const failsafeEarly = await evaluate(() => +getComputedStyle(document.querySelector(".collage-tile")).opacity);
  await sleep(4000);
  const failsafeLate = await evaluate(() => +getComputedStyle(document.querySelector(".collage-tile")).opacity);
  await shot(`${vp.name}-failsafe-no-js.jpg`);

  delete full.tileRects; delete reduced.tileRects;
  results[vp.name] = { full, reduced, sameGeometry, afterSkip, failsafe: { at1s: failsafeEarly, at5s: failsafeLate } };
}
results.consoleErrors = errors;
writeFileSync(join(outDir, "intro-report.json"), JSON.stringify(results, null, 2));
console.log(JSON.stringify(results, null, 1));
ws.close();
browser.kill();
process.exit(0);
