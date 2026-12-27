// Usage: node scroll.mjs <outDir> [url]
// Verifies Phase 2.4 wheel / drag driven sphere motion.
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const outDir = resolve(process.argv[2]);
const url = process.argv[3] ?? "http://localhost:3000/";
mkdirSync(outDir, { recursive: true });
const port = 9341;
const browser = spawn("C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", ["--headless=new", `--remote-debugging-port=${port}`,
  `--user-data-dir=${mkdtempSync(join(tmpdir(), "scroll-edge-"))}`, "--no-first-run", "--hide-scrollbars", "--force-color-profile=srgb", "about:blank"]);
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
const shot = async (name) => writeFileSync(join(outDir, name), Buffer.from((await send("Page.captureScreenshot", { format: "jpeg", quality: 75 })).data, "base64"));
await send("Page.enable"); await send("Runtime.enable");
await send("Page.addScriptToEvaluateOnNewDocument", { source: `
  window.__wheelT = 0; addEventListener("wheel", (e) => { if (!window.__wheelT) window.__wheelT = e.timeStamp; }, { capture: true, passive: true });
  window.__px = null; const trackPx = (x) => { window.__px = x; };
  addEventListener("pointermove", (e) => trackPx(e.clientX), { capture: true, passive: true });
  addEventListener("touchmove", (e) => trackPx(e.touches[0]?.clientX ?? window.__px), { capture: true, passive: true });
  window.__cls = 0; new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__cls += e.value; }).observe({ type: "layout-shift", buffered: true });
` });

async function load(vp, { reduced = false } = {}) {
  await send("Emulation.setDeviceMetricsOverride", { width: vp.w, height: vp.h, deviceScaleFactor: 1, mobile: !!vp.touch });
  await send("Emulation.setTouchEmulationEnabled", { enabled: !!vp.touch, maxTouchPoints: vp.touch ? 5 : 1 });
  await send("Emulation.setEmulatedMedia", { features: [
    { name: "prefers-reduced-motion", value: reduced ? "reduce" : "no-preference" },
    { name: "hover", value: vp.touch ? "none" : "hover" }, { name: "pointer", value: vp.touch ? "coarse" : "fine" }] });
  const l = once("Page.loadEventFired"); await send("Page.navigate", { url }); await l;
  await evaluate(() => { document.querySelectorAll("nextjs-portal").forEach((n) => n.remove()); return true; });
}

// Per-frame sampler: each tile's rect centre + height, the dominant, the title, scroll position.
const SAMPLE = (ms) => new Promise((done) => {
  const tiles = [...document.querySelectorAll(".collage-tile")].sort((a, b) => a.dataset.index - b.dataset.index);
  const frames = []; const t0 = performance.now();
  const step = () => {
    const t = performance.now() - t0;
    frames.push({ t, title: document.querySelector("[data-title]").textContent, current: tiles.findIndex((el) => el.hasAttribute("data-current")), scrollY,
      tiles: tiles.map((el) => { const b = el.getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2, b.height, +el.style.zIndex]; }),
      firstChar: +getComputedStyle(document.querySelector("[data-title] [data-char]")).opacity });
    frames.at(-1).abs = performance.now();
    frames.at(-1).px = window.__px;
    if (t < ms) requestAnimationFrame(step); else done({ wheelT: window.__wheelT, frames, vw: innerWidth, vh: innerHeight, docH: document.documentElement.scrollHeight });
  };
  requestAnimationFrame(step);
});
const maxStep = (s) => { let m = 0; for (let k = 1; k < s.frames.length; k++) for (let i = 0; i < s.frames[k].tiles.length; i++) { const a = s.frames[k].tiles[i], b = s.frames[k - 1].tiles[i]; if (a[3] > 60 || b[3] > 60) m = Math.max(m, Math.hypot(a[0] - b[0], a[1] - b[1])); } return +m.toFixed(1); };
const titles = (s) => s.frames.map((f) => f.title).filter((t, k, a) => k === 0 || t !== a[k - 1]);
const centred = (s) => { const f = s.frames.at(-1); const d = f.tiles[f.current]; return { dominantOffsetFromCentre: [+(d[0] - s.vw / 2).toFixed(1), +(d[1] - s.vh / 2).toFixed(1)], dominantIsNearest: f.tiles.every((t, i) => i === f.current || t[3] <= d[3]) }; };
const fps = (s) => +(s.frames.length / (s.frames.at(-1).t / 1000)).toFixed(0);

const R = {};
const VPS = [{ name: "desktop-1440x900", w: 1440, h: 900 }, { name: "tablet-768x1024", w: 768, h: 1024, touch: true }, { name: "mobile-390x844", w: 390, h: 844, touch: true }];
await load(VPS[0]); await sleep(3000);

for (const vp of VPS) {
  const r = (R[vp.name] = {});
  await load(vp);
  await sleep(7500);
  r.cls = await evaluate(() => +window.__cls.toFixed(4));
  const cx = vp.w / 2, cy = vp.h / 2;

  // Wheel burst: 6 notches down (as on the reference test).
  {
    await evaluate(() => { window.__wheelT = 0; return 1; });
    const samp = evaluate(SAMPLE, 3200);
    await sleep(100);
    const tIn = Date.now();
    for (let k = 0; k < 6; k++) { await wheel(cx, cy, 0, 100); await sleep(30); }
    const s = await samp;
    const firstMove = s.frames.findIndex((f, k) => k > 0 && f.tiles.some((t, i) => Math.hypot(t[0] - s.frames[k - 1].tiles[i][0], t[1] - s.frames[k - 1].tiles[i][1]) > 0.5 && t[3] > 60));
    // Direction: mean vertical motion of the front half in the first 300ms after input.
    const k0 = Math.max(0, firstMove - 1), k1 = s.frames.findIndex((f) => f.t > s.frames[k0].t + 300);
    const front = s.frames[k0].tiles.map((t, i) => [t, i]).filter(([t]) => t[3] > 55).map(([, i]) => i);
    const dy = front.reduce((a, i) => a + (s.frames[k1].tiles[i][1] - s.frames[k0].tiles[i][1]), 0) / front.length;
    const lastMove = (() => { for (let k = s.frames.length - 1; k > 0; k--) if (s.frames[k].tiles.some((t, i) => Math.hypot(t[0] - s.frames[k - 1].tiles[i][0], t[1] - s.frames[k - 1].tiles[i][1]) > 2)) return s.frames[k].t; return 0; })();
    r.wheelDown = { inputToMotionMs: Math.round(s.frames[firstMove].abs - s.wheelT), firstMovementFrame: firstMove, frontTilesMoveYpx: +dy.toFixed(1), titleSequence: titles(s), maxFrontTileStepPerFramePx: maxStep(s), settledAfterMs: Math.round(lastMove - s.frames[k0].t),
      ...centred(s), scrollY: Math.max(...s.frames.map((f) => f.scrollY)), documentHeight: s.docH, viewportH: s.vh, fps: fps(s),
      titleRevealSeen: s.frames.some((f) => f.firstChar < 0.9) };
    void tIn;
  }
  // Frames for comparison with the reference (desktop only).
  if (vp.name.startsWith("desktop")) {
    await sleep(1500);
    await shot("ours-00-initial.jpg");
    const marks = [100, 300, 600, 1000, 1600, 2600];
    const t0 = Date.now();
    for (let k = 0; k < 6; k++) { await wheel(cx, cy, 0, 100); await sleep(30); }
    for (const m of marks) { const w = m - (Date.now() - t0); if (w > 0) await sleep(w); await shot(`ours-10-wheel-down-${String(m).padStart(4, "0")}.jpg`); }
  }
  // Horizontal wheel.
  {
    await sleep(1500);
    const samp = evaluate(SAMPLE, 2600);
    await sleep(60);
    for (let k = 0; k < 4; k++) { await wheel(cx, cy, 100, 0); await sleep(30); }
    const s = await samp;
    const front = s.frames[0].tiles.map((t, i) => [t, i]).filter(([t]) => t[3] > 55).map(([, i]) => i);
    const k1 = s.frames.findIndex((f) => f.t > 360);
    const dx = front.reduce((a, i) => a + (s.frames[k1].tiles[i][0] - s.frames[0].tiles[i][0]), 0) / front.length;
    r.wheelRight = { frontTilesMoveXpx: +dx.toFixed(1), titleSequence: titles(s), ...centred(s) };
  }
  // Drag (mouse on desktop, touch on touch devices): follows the pointer, then settles centred.
  {
    await sleep(1500);
    const before = await evaluate(() => document.querySelector("[data-title]").textContent);
    const samp = evaluate(SAMPLE, 2800);
    await sleep(60);
    const x0 = cx + vp.w * 0.15, y0 = cy;
    const dist = Math.round(vp.w * 0.25);
    if (vp.touch) {
      await send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: x0, y: y0 }] });
      for (let k = 1; k <= 15; k++) { await send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x0 - (dist * k) / 15, y: y0 }] }); await sleep(16); }
      await send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    } else {
      await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: x0, y: y0 });
      await send("Input.dispatchMouseEvent", { type: "mousePressed", x: x0, y: y0, button: "left", clickCount: 1 });
      for (let k = 1; k <= 15; k++) { await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: x0 - (dist * k) / 15, y: y0, button: "left", buttons: 1 }); await sleep(16); }
      await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: x0 - dist, y: y0, button: "left", clickCount: 1 });
    }
    const s = await samp;
    // How far the front tile travelled while the pointer moved `dist` px.
    // Compare at the frame the pointer reaches its final position; follow is measured on the front tile.
    const f0 = s.frames[0];
    const kEnd = s.frames.findIndex((f) => f.px !== null && Math.abs(f.px - (x0 - dist)) < 1);
    const kStart = s.frames.findIndex((f) => f.px !== null);
    const fi = f0.tiles.reduce((b, t, i) => (t[3] > f0.tiles[b][3] ? i : b), 0);
    // Expected 1:1 screen motion of the front tile for this drag (accounts for the sphere's curvature).
    r.drag = { pointerPx: +((s.frames[kEnd]?.px ?? 0) - (s.frames[kStart]?.px ?? 0)).toFixed(0), frontTileFollowPx: +(s.frames[kEnd].tiles[fi][0] - f0.tiles[fi][0]).toFixed(1), titleBefore: before, titleSequence: titles(s), ...centred(s), maxFrontTileStepPerFramePx: maxStep(s) };
  }
  // Prev / Next: the new artwork travels along an arc, the title doesn't flicker through others.
  {
    await sleep(1500);
    const samp = evaluate(SAMPLE, 2600);
    await sleep(60);
    await send("Input.dispatchKeyEvent", { type: "keyDown", key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 });
    await send("Input.dispatchKeyEvent", { type: "keyUp", key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 });
    const s = await samp;
    const next = s.frames.at(-1).current;
    const path = s.frames.map((f) => f.tiles[next]);
    const [a, b] = [path[0], path.at(-1)];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const deviation = Math.max(...path.map((p) => Math.abs((b[0] - a[0]) * (a[1] - p[1]) - (a[0] - p[0]) * (b[1] - a[1])) / len));
    const heights = path.map((p) => p[2]);
    let drops = 0; for (let k = 1; k < heights.length; k++) if (heights[k] < heights[k - 1] - 0.5) drops++;
    const lastMove = (() => { for (let k = path.length - 1; k > 0; k--) if (Math.hypot(path[k][0] - path[k - 1][0], path[k][1] - path[k - 1][1]) > 0.5) return s.frames[k].t; return 0; })();
    r.next = { titleSequence: titles(s), arcDeviationFromStraightPx: +deviation.toFixed(1), travelPx: +len.toFixed(0), heightGrowth: [+heights[0].toFixed(0), +heights.at(-1).toFixed(0)], heightDecreasingFrames: drops, durationMs: Math.round(lastMove), ...centred(s) };
  }
  // A plain click / tap on a secondary artwork still selects it (drag suppression doesn't eat taps).
  {
    await sleep(1800);
    const t = await evaluate(() => { const els = [...document.querySelectorAll(".collage-tile:not([data-current])")].sort((a, b) => b.style.zIndex - a.style.zIndex);
      for (const el of els) { const b = el.getBoundingClientRect(); const x = b.x + b.width / 2, y = b.y + b.height / 2; if (y > 120 && y < innerHeight - 120 && x > 20 && x < innerWidth - 20 && document.elementFromPoint(x, y)?.closest(".collage-tile") === el) return { i: +el.dataset.index, x, y }; } return null; });
    if (vp.touch) { await send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: t.x, y: t.y }] }); await send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); }
    else { await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: t.x, y: t.y }); await send("Input.dispatchMouseEvent", { type: "mousePressed", x: t.x, y: t.y, button: "left", clickCount: 1 }); await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: t.x, y: t.y, button: "left", clickCount: 1 }); }
    await sleep(2300);
    r.tapSelects = { tapped: t.i, current: await evaluate(() => +document.querySelector(".collage-tile[data-current]").dataset.index) };
  }
  // Reduced motion: one wheel gesture = one step, placed without animation.
  {
    await load(vp, { reduced: true }); await sleep(1500);
    const before = await evaluate(() => document.querySelector("[data-title]").textContent);
    const samp = evaluate(SAMPLE, 1500);
    await sleep(60);
    for (let k = 0; k < 6; k++) { await wheel(cx, cy, 0, 100); await sleep(30); }
    const s = await samp;
    const moving = s.frames.filter((f, k) => k > 0 && f.tiles.some((t, i) => Math.hypot(t[0] - s.frames[k - 1].tiles[i][0], t[1] - s.frames[k - 1].tiles[i][1]) > 0.5)).length;
    r.reducedMotion = { titleBefore: before, titleSequence: titles(s), framesWithMovement: moving, ...centred(s) };
  }
}
R.consoleErrors = errors;
writeFileSync(join(outDir, "scroll-report.json"), JSON.stringify(R, null, 2));
console.log(JSON.stringify(R, null, 1));
ws.close(); browser.kill(); process.exit(0);
