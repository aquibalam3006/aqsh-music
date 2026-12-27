// Usage: node motion-test.mjs <outDir> [url]
// Phase 2.5: integrated motion system test (instances, cleanup, conflicts,
// performance / layout thrashing, reduced motion, mouse, touch, keyboard).
// Needs the dev server running (Strict Mode double-mounts every effect there).
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const outDir = resolve(process.argv[2]);
const url = process.argv[3] ?? "http://localhost:3000/";
// A route without the hero, reached by client-side navigation so the hero really unmounts.
// The site has no other page yet. Before a run, create src/app/motion-unmount-test/page.tsx
// (any page without the hero), restart the server, and delete it afterwards.
const AWAY = "motion-unmount-test";
mkdirSync(outDir, { recursive: true });
const port = 9342;
const browser = spawn("C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", ["--headless=new", `--remote-debugging-port=${port}`,
  `--user-data-dir=${mkdtempSync(join(tmpdir(), "motion-edge-"))}`, "--no-first-run", "--hide-scrollbars", "--force-color-profile=srgb", "about:blank"]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let target;
for (let i = 0; i < 50 && !target; i++) { await sleep(200); try { target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === "page"); } catch {} }
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r));
let id = 0; const pending = new Map(); const listeners = new Set(); const errors = [];
ws.addEventListener("message", (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); if (m.error) rej(new Error(JSON.stringify(m.error))); else res(m.result); return; }
  if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
  if (m.method === "Runtime.consoleAPICalled" && (m.params.type === "error" || m.params.type === "warning")) errors.push(m.params.args.map((a) => a.value ?? a.description).join(" ").slice(0, 300));
  for (const l of listeners) l(m);
});
const send = (method, params = {}) => new Promise((res, rej) => { const mid = ++id; pending.set(mid, { res, rej }); ws.send(JSON.stringify({ id: mid, method, params })); });
const evaluate = async (fn, arg) => {
  const r = await send("Runtime.evaluate", { expression: `(${fn})(${JSON.stringify(arg ?? null)})`, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 600));
  return r.result.value;
};
const once = (method) => new Promise((res) => { const l = (m) => { if (m.method === method) { listeners.delete(l); res(m.params); } }; listeners.add(l); });
const wheel = (x, y, dx, dy) => send("Input.dispatchMouseEvent", { type: "mouseWheel", x, y, deltaX: dx, deltaY: dy });
const key = async (k, code, vk, modifiers = 0) => {
  await send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: k, code, windowsVirtualKeyCode: vk, modifiers, ...(k === "Enter" ? { text: "\r" } : k === " " ? { text: " " } : {}) });
  if (k === "Enter" || k === " ") await send("Input.dispatchKeyEvent", { type: "char", key: k, code, windowsVirtualKeyCode: vk, text: k === "Enter" ? "\r" : " ", modifiers });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk, modifiers });
};
const mouse = (type, x, y, extra = {}) => send("Input.dispatchMouseEvent", { type, x, y, ...extra });
const touch = (type, pts) => send("Input.dispatchTouchEvent", { type, touchPoints: pts });
const metrics = async () => Object.fromEntries((await send("Performance.getMetrics")).metrics.map((m) => [m.name, m.value]));
await send("Page.enable"); await send("Runtime.enable"); await send("Performance.enable"); await send("DOM.enable");
await send("Page.addScriptToEvaluateOnNewDocument", { source: `
  window.__cls = 0; new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__cls += e.value; }).observe({ type: "layout-shift", buffered: true });
  window.__loadId = Math.random();
` });

async function setMedia(touchDev, reduced) {
  await send("Emulation.setEmulatedMedia", { features: [
    { name: "prefers-reduced-motion", value: reduced ? "reduce" : "no-preference" },
    { name: "hover", value: touchDev ? "none" : "hover" }, { name: "pointer", value: touchDev ? "coarse" : "fine" }] });
}
async function load(vp, { reduced = false, path = "" } = {}) {
  await send("Emulation.setDeviceMetricsOverride", { width: vp.w, height: vp.h, deviceScaleFactor: 1, mobile: !!vp.touch });
  await send("Emulation.setTouchEmulationEnabled", { enabled: !!vp.touch, maxTouchPoints: vp.touch ? 5 : 1 });
  await setMedia(vp.touch, reduced);
  const l = once("Page.loadEventFired"); await send("Page.navigate", { url: url + path }); await l;
  await evaluate(() => { document.querySelectorAll("nextjs-portal").forEach((n) => n.remove()); return true; });
}

// Event listeners on window and <html>, by type.
async function listenerCounts() {
  const out = {};
  for (const expr of ["window", "document", "document.documentElement"]) {
    const { result } = await send("Runtime.evaluate", { expression: expr });
    const { listeners: ls } = await send("DOMDebugger.getEventListeners", { objectId: result.objectId });
    for (const l of ls) out[`${expr.split(".").at(-1)}:${l.type}`] = (out[`${expr.split(".").at(-1)}:${l.type}`] ?? 0) + 1;
  }
  return out;
}

// Snapshot of the hero's motion state.
const STATE = () => {
  const tiles = [...document.querySelectorAll(".collage-tile")];
  const cur = document.querySelector(".collage-tile[data-current]");
  if (!cur) return { hero: false };
  // Centre from the sphere's transform alone (layout box at the stage centre + matrix offset),
  // so float, parallax and hover lift (separate translate / scale properties) don't count.
  const m = new DOMMatrixReadOnly(getComputedStyle(cur).transform);
  return {
    hero: true,
    heroVisible: document.querySelector("section[aria-label]").getClientRects().length > 0,
    current: +cur.dataset.index,
    title: document.querySelector("[data-title]")?.textContent,
    offCentre: +Math.hypot(m.e + cur.offsetWidth / 2, m.f + cur.offsetHeight / 2).toFixed(1),
    dominantIsNearest: tiles.every((t) => t === cur || +t.style.zIndex <= +cur.style.zIndex),
    transforms: tiles.map((t) => t.style.transform).join("|"),
    translated: tiles.filter((t) => t.style.translate).length,
    intro: document.querySelector("section[data-intro]")?.dataset.intro ?? null,
    playing: document.querySelector("section")?.hasAttribute("data-playing") ?? false,
    hover: tiles.filter((t) => t.hasAttribute("data-hover")).map((t) => +t.dataset.index),
    captionVisible: document.querySelector(".cursor-caption")?.hasAttribute("data-visible") ?? false,
    leftovers: tiles.filter((t) => t.style.opacity || t.style.clipPath || t.style.getPropertyValue("--is") || t.style.getPropertyValue("--ir")).length,
    titleCharsHidden: [...document.querySelectorAll("[data-title] [data-char]")].filter((c) => +getComputedStyle(c).opacity < 0.999 || c.style.opacity).length,
    count: tiles.length,
  };
};
const state = () => evaluate(STATE);
// Waits until the sphere stops writing transforms (or timeout), then returns the state.
async function settled(timeout = 5000) {
  const t0 = Date.now(); let prev = await state();
  while (Date.now() - t0 < timeout) { await sleep(250); const s = await state(); if (s.transforms === prev.transforms) return { ...s, settleMs: Date.now() - t0 }; prev = s; }
  return { ...prev, settleMs: null };
}
const okCentred = (s) => s.offCentre <= 2 && s.dominantIsNearest;

// Per-frame stats over `ms`: frame intervals, and style mutations per element per frame (duplicate writers show as > 1).
const FRAMES = (ms) => new Promise((done) => {
  const els = new Map(); document.querySelectorAll(".collage-tile").forEach((t, i) => { els.set(t, "t" + i); if (t.firstElementChild) els.set(t.firstElementChild, "a" + i); });
  let total = 0;
  const mo = new MutationObserver((recs) => { total += recs.length; });
  for (const el of els.keys()) mo.observe(el, { attributes: true, attributeFilter: ["style"] });
  const iv = []; let last = performance.now(); const t0 = last;
  const step = (now) => { iv.push(now - last); last = now; if (now - t0 < ms) requestAnimationFrame(step); else {
    mo.disconnect(); iv.shift(); const sorted = [...iv].sort((a, b) => a - b);
    done({ frames: iv.length, fps: +(1000 / (iv.reduce((a, b) => a + b, 0) / iv.length)).toFixed(0), p95: +sorted[Math.floor(sorted.length * 0.95)].toFixed(1), longFrames: iv.filter((v) => v > 50).length, styleWritesPerElementPerFrame: +(total / els.size / iv.length).toFixed(3) });
  } };
  requestAnimationFrame((n) => { last = n; requestAnimationFrame(step); });
});
// Each window runs 3×; the run with the median fps is reported, with all three fps values.
async function measure(ms, during, between) {
  const runs = [];
  for (let k = 0; k < 3; k++) { if (k && between) await between(); runs.push(await measureOnce(ms, during)); }
  const sorted = [...runs].sort((a, b) => a.fps - b.fps);
  return { ...sorted[1], fpsRuns: runs.map((r) => r.fps) };
}
async function measureOnce(ms, during) {
  const m0 = await metrics();
  const p = evaluate(FRAMES, ms);
  if (during) await during();
  const f = await p;
  const m1 = await metrics();
  const per = (k) => +((m1[k] - m0[k]) / f.frames).toFixed(3);
  const perMs = (k) => +(((m1[k] - m0[k]) * 1000) / f.frames).toFixed(3);
  return { ...f, layoutsPerFrame: per("LayoutCount"), styleRecalcsPerFrame: per("RecalcStyleCount"), layoutMsPerFrame: perMs("LayoutDuration"), styleMsPerFrame: perMs("RecalcStyleDuration"), scriptMsPerFrame: perMs("ScriptDuration") };
}
// A secondary tile fully visible at its centre.
const pickTile = () => evaluate(() => { const els = [...document.querySelectorAll(".collage-tile:not([data-current])")].sort((a, b) => b.style.zIndex - a.style.zIndex);
  for (const el of els) { const b = el.getBoundingClientRect(); const x = b.x + b.width / 2, y = b.y + b.height / 2; if (y > 140 && y < innerHeight - 140 && x > 30 && x < innerWidth - 30 && document.elementFromPoint(x, y)?.closest(".collage-tile") === el) return { i: +el.dataset.index, x, y }; } return null; });
const centreOf = () => evaluate(() => { const b = document.querySelector(".collage-tile[data-current]").getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; });

async function dragPath(vp, x0, y0, dx, steps, midway) {
  if (vp.touch) await touch("touchStart", [{ x: x0, y: y0 }]);
  else { await mouse("mouseMoved", x0, y0); await mouse("mousePressed", x0, y0, { button: "left", clickCount: 1 }); }
  for (let k = 1; k <= steps; k++) {
    const x = x0 + (dx * k) / steps;
    if (vp.touch) await touch("touchMove", [{ x, y: y0 }]); else await mouse("mouseMoved", x, y0, { button: "left", buttons: 1 });
    if (k === Math.floor(steps / 2) && midway) await midway();
    await sleep(16);
  }
  if (vp.touch) await touch("touchEnd", []); else await mouse("mouseReleased", x0 + dx, y0, { button: "left", clickCount: 1 });
}

const R = { url, date: new Date().toISOString() };
const VPS = [
  { name: "desktop-1440x900", w: 1440, h: 900 },
  { name: "tablet-768x1024", w: 768, h: 1024, touch: true },
  { name: "mobile-390x844", w: 390, h: 844, touch: true, cpu: 4 },
];
await load(VPS[0]); await sleep(3000); // warm the dev server

for (const vp of VPS) {
  const r = (R[vp.name] = {});
  const cx = vp.w / 2, cy = vp.h / 2;
  await send("Emulation.setCPUThrottlingRate", { rate: 1 });

  // --- 1. Entrance, instances (Strict Mode double mount), CLS ---
  await load(vp);
  await sleep(7500);
  let s = await state();
  r.afterIntro = { intro: s.intro, leftoverIntroStyles: s.leftovers, tilesFloating: s.translated, of: s.count, cls: await evaluate(() => +window.__cls.toFixed(4)) };
  const firstMount = await listenerCounts();
  r.listenersOnHome = firstMount;

  // --- 2. Performance and layout thrashing (CPU-throttled on the phone profile) ---
  if (vp.cpu) await send("Emulation.setCPUThrottlingRate", { rate: vp.cpu });
  r.perf = { cpuThrottle: vp.cpu ?? 1 };
  r.perf.idleFloat = await measure(2000);
  if (!vp.touch) {
    const t = await pickTile();
    r.perf.hoverMove = await measure(2000, async () => { for (let k = 0; k < 100; k++) { await mouse("mouseMoved", t.x + Math.sin(k / 6) * 30, t.y + Math.cos(k / 6) * 20); await sleep(16); } });
    await mouse("mouseMoved", t.x, t.y); await sleep(600);
    r.perf.hoverWhileSpinning = await measure(2000, async () => { for (let k = 0; k < 6; k++) { await wheel(t.x, t.y, 0, 100); await sleep(30); } }, async () => { await settled(); const t2 = await pickTile(); await mouse("mouseMoved", t2.x, t2.y); await sleep(600); });
    await mouse("mouseMoved", cx, 40);
    await settled();
    r.perf.wheelSpin = await measure(2000, async () => { for (let k = 0; k < 6; k++) { await wheel(cx, cy, 0, 100); await sleep(30); } }, () => settled());
  } else {
    r.perf.touchDrag = await measure(2000, () => dragPath(vp, cx + vp.w * 0.2, cy, -vp.w * 0.4, 20), () => settled());
  }
  await send("Emulation.setCPUThrottlingRate", { rate: 1 });
  await settled();

  // --- 3. Conflicts between motion sources ---
  r.conflicts = {};
  // Arrow key pressed mid-drag: the drag must win and the sphere must still settle centred.
  let keyTarget = null;
  const startCur = (await state()).current;
  await dragPath(vp, cx + vp.w * 0.3, cy, -vp.w * 0.6, 24, async () => { await key("ArrowRight", "ArrowRight", 39); keyTarget = (startCur + 1) % (await state()).count; });
  if (!vp.touch) await mouse("mouseMoved", cx, 40);
  s = await settled(); r.conflicts.keyDuringDrag = { settled: s.settleMs !== null, offCentrePx: s.offCentre, centred: okCentred(s), keyTarget, endedOn: s.current, dragKeptControl: s.current !== keyTarget };
  // Wheel during a Prev/Next travel.
  await key("ArrowRight", "ArrowRight", 39); await sleep(250);
  for (let k = 0; k < 4; k++) { await wheel(cx, cy, 0, 80); await sleep(30); }
  s = await settled(); r.conflicts.wheelDuringTravel = { settled: s.settleMs !== null, offCentrePx: s.offCentre, centred: okCentred(s) };
  // Key repeat burst: every step lands, the last selection wins, titles end fully revealed.
  const before = (await state()).current;
  for (let k = 0; k < 8; k++) { await key("ArrowRight", "ArrowRight", 39); await sleep(45); }
  s = await settled(); r.conflicts.keyRepeatBurst = { expected: (before + 8) % s.count, current: s.current, centred: okCentred(s), titleCharsStillHidden: s.titleCharsHidden };
  // Next pressed while the sphere is spinning freely.
  for (let k = 0; k < 4; k++) { await wheel(cx, cy, 0, 100); await sleep(30); }
  await sleep(120);
  await evaluate(() => { [...document.querySelectorAll("[data-control]")].find((b) => b.textContent.trim() === "Next").click(); return 1; });
  s = await settled(); r.conflicts.nextDuringSpin = { centred: okCentred(s), offCentrePx: s.offCentre };
  // Browsing during the entrance: the intro finishes at once and leaves nothing behind.
  await load(vp); await sleep(500);
  for (let k = 0; k < 3; k++) { await wheel(cx, cy, 0, 100); await sleep(30); }
  await sleep(200);
  const mid = await state();
  s = await settled(); await sleep(400); s = await state();
  r.conflicts.inputDuringIntro = { introAfterInput: mid.intro, introLater: s.intro, leftoverIntroStyles: s.leftovers, titleCharsHidden: s.titleCharsHidden, centred: okCentred(s) };

  // --- 4. Input-specific checks ---
  await sleep(4000);
  if (!vp.touch) {
    const t = await pickTile();
    await mouse("mouseMoved", t.x, t.y); await sleep(1300);
    const scale = await evaluate((i) => document.querySelector(`.collage-tile[data-index="${i}"]`).style.scale, t.i);
    s = await state();
    const tr0 = await evaluate(() => document.querySelector(".collage-tile[data-current]").style.translate);
    r.mouse = { hovered: s.hover, expected: t.i, captionVisible: s.captionVisible, liftScale: +scale };
    await mouse("mouseMoved", vp.w - 5, cy); await sleep(1500);
    const tr1 = await evaluate(() => document.querySelector(".collage-tile[data-current]").style.translate);
    r.mouse.parallaxShiftsScene = tr0 !== tr1;
    s = await state(); r.mouse.hoverClearedOffTile = s.hover.length === 0;
    // Click the dominant: play; click again: pause.
    const c = await centreOf();
    for (const _ of [0, 1]) { await mouse("mouseMoved", c.x, c.y); await mouse("mousePressed", c.x, c.y, { button: "left", clickCount: 1 }); await mouse("mouseReleased", c.x, c.y, { button: "left", clickCount: 1 }); await sleep(200); r.mouse[_ ? "pauseClick" : "playClick"] = (await state()).playing; }
    // A drag ending over a tile must not also click it.
    const cur0 = (await state()).current;
    await dragPath(vp, c.x, c.y, -60, 8);
    await mouse("mouseMoved", cx, 40);
    s = await settled(); r.mouse.shortDragDoesNotPlay = !s.playing; r.mouse.shortDragSettles = okCentred(s); void cur0;
    await mouse("mouseMoved", cx, 40);
  } else {
    const c = await centreOf();
    await touch("touchStart", [{ x: c.x, y: c.y }]); await touch("touchEnd", []); await sleep(300);
    s = await state();
    r.touch = { tapDominantPlays: s.playing, noHoverState: s.hover.length === 0, noCaption: !s.captionVisible };
    await touch("touchStart", [{ x: c.x, y: c.y }]); await touch("touchEnd", []); await sleep(300);
    r.touch.secondTapPauses = !(await state()).playing;
    const t = await pickTile();
    await touch("touchStart", [{ x: t.x, y: t.y }]); await touch("touchEnd", []);
    s = await settled(); r.touch.tapSecondarySelects = s.current === t.i && okCentred(s);
    await dragPath(vp, cx + vp.w * 0.25, cy, -vp.w * 0.5, 15);
    s = await settled(); r.touch.swipeRotatesAndSettles = s.settleMs !== null && okCentred(s);
    r.touch.pageNeverScrolls = await evaluate(() => scrollY === 0 && document.documentElement.scrollHeight === innerHeight);
  }
  // Keyboard: Tab reaches Prev / Next with a visible focus ring; Enter / Space activate them; arrows browse; modified arrows don't.
  {
    await evaluate(() => { document.activeElement?.blur(); return 1; });
    const stops = [];
    for (let k = 0; k < 10; k++) { await key("Tab", "Tab", 9); stops.push(await evaluate(() => { const a = document.activeElement; return (a?.getAttribute("aria-label") || a?.textContent || a?.tagName || "").trim().slice(0, 24); })); }
    r.keyboard = { tabStops: stops, collageTilesNotInTabOrder: !stops.some((x) => x === "BUTTON" || x === "") };
    // Focus Next by tabbing until it is focused.
    for (let k = 0; k < 12 && (await evaluate(() => document.activeElement?.textContent?.trim())) !== "Next"; k++) await key("Tab", "Tab", 9);
    r.keyboard.nextFocusRing = await evaluate(() => { const a = document.activeElement; return a.matches(":focus-visible") && getComputedStyle(a).outlineStyle !== "none"; });
    let t0 = (await state()).current;
    await key("Enter", "Enter", 13); s = await settled();
    r.keyboard.enterOnNext = s.current === (t0 + 1) % s.count && okCentred(s);
    await key("Tab", "Tab", 9, 8); // Shift+Tab to Prev
    t0 = s.current;
    await key(" ", "Space", 32); s = await settled();
    r.keyboard.spaceOnPrev = s.current === (t0 - 1 + s.count) % s.count;
    t0 = s.current;
    await key("ArrowLeft", "ArrowLeft", 37); s = await settled();
    r.keyboard.arrowLeft = s.current === (t0 - 1 + s.count) % s.count && okCentred(s);
    t0 = s.current;
    await key("ArrowRight", "ArrowRight", 39, 2); await sleep(300); // Ctrl+Arrow
    r.keyboard.ctrlArrowIgnored = (await state()).current === t0;
  }

  // --- 5. Reduced motion: static load, and a live switch mid-spin ---
  {
    await load(vp, { reduced: true }); await sleep(1500);
    s = await state();
    r.reducedMotion = { tilesFloating: s.translated, intro: s.intro };
    const t0 = s.current;
    const f = evaluate(FRAMES, 1200);
    for (let k = 0; k < 6; k++) { await wheel(cx, cy, 0, 100); await sleep(30); }
    await f; s = await state();
    r.reducedMotion.oneGestureOneStep = (s.current - t0 + s.count) % s.count === 1 || (t0 - s.current + s.count) % s.count === 1;
    r.reducedMotion.centredInstantly = okCentred(s);

    await load(vp); await sleep(7000);
    for (let k = 0; k < 6; k++) { await wheel(cx, cy, 0, 120); await sleep(30); }
    await sleep(150);
    await setMedia(vp.touch, true);
    await sleep(300);
    const a = await state(); await sleep(500); const b = await state();
    r.reducedMotion.liveSwitch = { stoppedWithin300ms: a.transforms === b.transforms, centred: okCentred(b), offCentrePx: b.offCentre, tilesFloating: b.translated };
    await setMedia(vp.touch, false); await sleep(1500);
    r.reducedMotion.liveSwitch.floatResumesAfterSwitchBack = (await state()).translated === b.count;
  }

  // --- 6. Unmount / remount: navigate away client-side, then back ---
  {
    await load(vp, { path: AWAY }); await sleep(1500);
    const baseline = await listenerCounts();
    await sleep(500); const idle0 = await metrics(); await sleep(2000); const idle1 = await metrics();
    const baselineScript = +((idle1.ScriptDuration - idle0.ScriptDuration) * 1000).toFixed(1);

    await load(vp); await sleep(7000);
    const loadId = await evaluate(() => window.__loadId);
    // Mouse over a tile on desktop first, so hover / light / caption state exists when the hero goes away.
    if (!vp.touch) { const t = await pickTile(); await mouse("mouseMoved", t.x, t.y); await sleep(600); }
    for (let k = 0; k < 3; k++) { await wheel(cx, cy, 0, 100); await sleep(30); }
    await evaluate((p) => { window.next.router.push("/" + p); return 1; }, AWAY);
    await sleep(2500);
    const away = await listenerCounts();
    const softNav = (await evaluate(() => window.__loadId)) === loadId;
    const m0 = await metrics(); await sleep(2000); const m1 = await metrics();
    const diff = (a, b) => Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => (a[k] ?? 0) !== (b[k] ?? 0)).map((k) => [k, `${b[k] ?? 0} → ${a[k] ?? 0}`]));
    r.unmount = {
      softNavigation: softNav,
      // With cacheComponents, Next keeps the route in a hidden <Activity>: DOM kept, effects cleaned up.
      heroHiddenOrRemoved: await evaluate(() => { const h = document.querySelector("section[aria-label]"); return !h || h.getClientRects().length === 0; }),
      tilesStillFloating: await evaluate(() => document.querySelectorAll('.collage-tile[style*="translate:"]').length),
      captionHiddenOrRemoved: await evaluate(() => { const c = document.querySelector(".cursor-caption"); return !c || c.getClientRects().length === 0; }),
      listenersVsFreshPageWithoutHero: diff(away, baseline),
      scriptMsOver2sAfterLeaving: +((m1.ScriptDuration - m0.ScriptDuration) * 1000).toFixed(1),
      scriptMsOver2sOnFreshPageWithoutHero: baselineScript,
    };
    const leftOn = (await evaluate(() => +document.querySelector(".collage-tile[data-current]").dataset.index));
    await evaluate(() => { history.back(); return 1; });
    let early = null; for (let k = 0; k < 40 && !(early?.heroVisible); k++) { await sleep(25); early = await state(); }
    await sleep(600);
    s = await state();
    const back = await listenerCounts();
    r.remount = { softNavigation: (await evaluate(() => window.__loadId)) === loadId, introReplayed: s.intro !== null, listenersVsFirstMount: diff(back, firstMount),
      selectionKept: s.current === leftOn, leftOn, offCentreOnFirstVisibleFramePx: early?.offCentre };
    await sleep(1500);
    s = await state(); r.remount.floating = s.translated === s.count;
    for (let k = 0; k < 6; k++) { await wheel(cx, cy, 0, 100); await sleep(30); }
    const s2 = await settled(); r.remount.wheelStillTurnsAndSettles = s2.current !== s.current || s2.transforms !== s.transforms; r.remount.centred = okCentred(s2);
  }
}
R.consoleErrors = [...new Set(errors)];
writeFileSync(join(outDir, "motion-report.json"), JSON.stringify(R, null, 2));
console.log(JSON.stringify(R, null, 1));
ws.close(); browser.kill(); process.exit(0);
