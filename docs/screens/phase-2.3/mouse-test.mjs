// Usage: node mouse.mjs <outDir> [url]
// Verifies Phase 2.3 mouse parallax, hover, caption, light and play.
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const outDir = resolve(process.argv[2]);
const url = process.argv[3] ?? "http://localhost:3000/";
mkdirSync(outDir, { recursive: true });
const EDGE = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const port = 9339;
const browser = spawn(EDGE, ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), "mouse-edge-"))}`,
  "--no-first-run", "--hide-scrollbars", "--force-color-profile=srgb", "about:blank"]);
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
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 500));
  return r.result.value;
};
const once = (method) => new Promise((res) => { const l = (m) => { if (m.method === method) { listeners.delete(l); res(m.params); } }; listeners.add(l); });
const move = (x, y) => send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, pointerType: "mouse" });
const click = async (x, y) => {
  await send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
};
const shot = async (name) => writeFileSync(join(outDir, name), Buffer.from((await send("Page.captureScreenshot", { format: "jpeg", quality: 85 })).data, "base64"));

await send("Page.enable"); await send("Runtime.enable");
// Count React commits: a minimal DevTools hook that React reports every commit to.
await send("Page.addScriptToEvaluateOnNewDocument", { source: `
  window.__commits = 0;
  window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = { supportsFiber: true, renderers: new Map(), inject() { return 1; },
    onCommitFiberRoot() { window.__commits++; }, onCommitFiberUnmount() {}, onPostCommitFiberRoot() {}, checkDCE() {}, onScheduleFiberRoot() {} };
` });

async function load(vp, { reduced = false } = {}) {
  await send("Emulation.setDeviceMetricsOverride", { width: vp.w, height: vp.h, deviceScaleFactor: 1, mobile: !!vp.touch });
  await send("Emulation.setTouchEmulationEnabled", { enabled: !!vp.touch, maxTouchPoints: vp.touch ? 5 : 1 });
  await send("Emulation.setEmitTouchEventsForMouse", { enabled: !!vp.touch, configuration: "mobile" });
  await send("Emulation.setEmulatedMedia", { features: [
    { name: "prefers-reduced-motion", value: reduced ? "reduce" : "no-preference" },
    { name: "hover", value: vp.touch ? "none" : "hover" }, { name: "pointer", value: vp.touch ? "coarse" : "fine" },
    { name: "any-hover", value: vp.touch ? "none" : "hover" }, { name: "any-pointer", value: vp.touch ? "coarse" : "fine" }] });
  const l = once("Page.loadEventFired"); await send("Page.navigate", { url }); await l;
  await evaluate(() => { document.querySelectorAll("nextjs-portal").forEach((n) => n.remove()); return true; });
}

// Per-frame sampler of tile translate / scale and rect centres.
const SAMPLE = (ms) => new Promise((done) => {
  const tiles = [...document.querySelectorAll(".collage-tile")];
  const parse = (v) => { if (!v || v === "none") return [0, 0]; const [x, y = "0px"] = v.split(" "); return [parseFloat(x), parseFloat(y)]; };
  const frames = []; const t0 = performance.now();
  const step = () => {
    const t = performance.now() - t0;
    frames.push({ t, tiles: tiles.map((el) => { const [x, y] = parse(el.style.translate); const b = el.getBoundingClientRect(); const m = new DOMMatrixReadOnly(getComputedStyle(el).transform); return [x, y, +(el.style.scale || 1), b.x + b.width / 2, b.y + b.height / 2, b.width, m.e, m.f]; }) });
    if (t < ms) requestAnimationFrame(step); else done({ frames, z: tiles.map((el) => +el.style.zIndex), current: tiles.findIndex((el) => el.hasAttribute("data-current")) });
  };
  requestAnimationFrame(step);
});
const tileInfo = (i) => evaluate((i) => {
  const el = document.querySelector(`.collage-tile[data-index="${i}"]`); const b = el.getBoundingClientRect();
  return { cx: b.x + b.width / 2, cy: b.y + b.height / 2, w: b.width, h: b.height, z: +el.style.zIndex, current: el.hasAttribute("data-current") };
}, i);
const hoverState = () => evaluate(() => {
  const c = document.querySelector(".cursor-caption"); const hov = document.querySelector(".collage-tile[data-hover]");
  const cb = c.getBoundingClientRect();
  return { hovered: hov ? +hov.dataset.index : null, scale: hov ? +(hov.style.scale || 1) : null,
    light: hov ? { lx: hov.style.getPropertyValue("--lx"), ly: hov.style.getPropertyValue("--ly"), opacity: +getComputedStyle(hov, "::after").opacity } : null,
    rim: hov ? getComputedStyle(hov).boxShadow.slice(0, 60) : null,
    caption: { visible: c.hasAttribute("data-visible"), opacity: +getComputedStyle(c).opacity, text: c.innerText.replace(/\n/g, " | "), verb: c.dataset.verb ?? null,
      box: [Math.round(cb.x), Math.round(cb.y), Math.round(cb.width), Math.round(cb.height)], inView: cb.left >= 0 && cb.top >= 0 && cb.right <= innerWidth && cb.bottom <= innerHeight },
    playing: { hero: document.querySelector("section[aria-label]").hasAttribute("data-playing"), tiles: [...document.querySelectorAll(".collage-tile[data-playing]")].map((t) => +t.dataset.index),
      heroBarEq: getComputedStyle(document.querySelector(".hero-eq")).display, captionEq: getComputedStyle(document.querySelector(".cursor-caption .eq")).display },
    lit: [...document.querySelectorAll(".collage-tile[data-lit]")].map((t) => +t.dataset.index),
    commits: window.__commits, title: document.querySelector("[data-title]").textContent };
});

const R = {};
const DESK = { w: 1440, h: 900 };
await load(DESK); await sleep(3000); // warm-up
await load(DESK);
await sleep(8000); // entrance + float fade-in

// 1. Parallax by depth: sweep the mouse left↔right (2s period) and lock-in on that frequency.
{
  const samp = evaluate(SAMPLE, 12000);
  const t0 = Date.now();
  while (Date.now() - t0 < 12000) {
    const t = (Date.now() - t0) / 1000;
    await move(720 + 640 * Math.sin((2 * Math.PI * t) / 2), 450);
    await sleep(16);
  }
  const s = await samp;
  const per = s.z.map((z, i) => {
    let c = 0, sn = 0; const f = s.frames.filter((fr) => fr.t > 2000);
    for (const fr of f) { const w = (2 * Math.PI * fr.t) / 1000 / 2; c += fr.tiles[i][0] * Math.cos(w); sn += fr.tiles[i][0] * Math.sin(w); }
    return { i, z, dominant: i === s.current, amp: +((2 * Math.hypot(c, sn)) / f.length).toFixed(2) };
  });
  const sorted = [...per].filter((p) => !p.dominant).sort((a, b) => a.z - b.z);
  // Rank correlation between depth and parallax amplitude.
  const rank = (arr) => arr.map((v) => arr.filter((w) => w < v).length);
  const rz = rank(sorted.map((p) => p.z)), ra = rank(sorted.map((p) => p.amp)); const n = rz.length;
  const spearman = 1 - (6 * rz.reduce((acc, r, k) => acc + (r - ra[k]) ** 2, 0)) / (n * (n * n - 1));
  R.parallaxByDepth = { backTiles: sorted.slice(0, 4).map((p) => `z${p.z}:${p.amp}px`), frontTiles: sorted.slice(-4).map((p) => `z${p.z}:${p.amp}px`),
    dominant: per.find((p) => p.dominant).amp, depthAmplitudeSpearman: +spearman.toFixed(3) };
}

// 2. Sudden mouse jump (centre → corner): no sudden movement.
{
  await move(720, 450); await sleep(2500);
  const samp = evaluate(SAMPLE, 2500);
  await sleep(50);
  await move(1430, 890);
  const s = await samp;
  let maxStep = 0, front = s.z.indexOf(Math.max(...s.z.filter((z, i) => i !== s.current)));
  const xs = s.frames.map((f) => f.tiles[front][0]);
  for (let k = 1; k < s.frames.length; k++) for (const tl of s.frames[k].tiles.keys()) maxStep = Math.max(maxStep, Math.hypot(s.frames[k].tiles[tl][0] - s.frames[k - 1].tiles[tl][0], s.frames[k].tiles[tl][1] - s.frames[k - 1].tiles[tl][1]));
  const total = xs.at(-1) - xs[0];
  const t90 = s.frames.find((f) => Math.abs(f.tiles[front][0] - xs[0]) >= Math.abs(total) * 0.9)?.t;
  const dts = s.frames.slice(1).map((f, k) => f.t - s.frames[k].t);
  R.suddenJump = { frontTileTravelPx: +total.toFixed(2), maxStepPerFramePx: +maxStep.toFixed(2), timeTo90pctMs: Math.round(t90 ?? -1), avgFrameMs: +(dts.reduce((a, b) => a + b, 0) / dts.length).toFixed(1) };
}

// 3. Hover a secondary tile: lift in place, caption, light, rim.
{
  await move(720, 450); await sleep(1500);
  const before = await hoverState();
  // A large, unobstructed secondary tile: the front-most non-dominant.
  const pick = await evaluate(() => { const t = [...document.querySelectorAll(".collage-tile:not([data-current])")].sort((a, b) => b.style.zIndex - a.style.zIndex);
    for (const el of t) { const b = el.getBoundingClientRect(); const x = b.x + b.width * 0.62, y = b.y + b.height * 0.4; if (document.elementFromPoint(x, y)?.closest(".collage-tile") === el && y > 120 && y < innerHeight - 120) return { i: +el.dataset.index, x, y }; } return null; });
  const info0 = await tileInfo(pick.i);
  await move(pick.x - 30, pick.y); await sleep(40); await move(pick.x, pick.y);
  const samp = evaluate(SAMPLE, 1200); const s = await samp;
  const st = await hoverState();
  const scales = s.frames.map((f) => f.tiles[pick.i][2]);
  let maxScaleStep = 0; for (let k = 1; k < scales.length; k++) maxScaleStep = Math.max(maxScaleStep, Math.abs(scales[k] - scales[k - 1]));
  // Centre drift caused by the lift: centre movement minus the translate change (float/parallax).
  const f1 = s.frames.at(-1).tiles[pick.i];
  // Centre minus (float + parallax) must stay constant while the lift grows; float + parallax = translate + lift·(e,f).
  const resid = s.frames.map((f) => { const t = f.tiles[pick.i]; const k = t[2] - 1; return [t[3] - t[0] - k * t[6], t[4] - t[1] - k * t[7]]; });
  const liftShift = Math.max(...resid.map((r) => Math.hypot(r[0] - resid[0][0], r[1] - resid[0][1])));
  const uncompensated = 0.04 * Math.hypot(f1[6], f1[7]);
  await shot("desktop-hover-secondary.jpg");
  R.hoverSecondary = { tile: pick.i, depth: info0.z, scaleSettled: +scales.at(-1).toFixed(4), widthGrowthPct: +((f1[5] / info0.w - 1) * 100).toFixed(2),
    maxScaleStepPerFrame: +maxScaleStep.toFixed(4), centreShiftFromLiftPx: +liftShift.toFixed(2), withoutCompensationWouldBePx: +uncompensated.toFixed(1), state: st, commitsBefore: before.commits };
  // Light follows the mouse inside the frame.
  await move(pick.x - 40, pick.y + 10); await sleep(400);
  R.hoverSecondary.lightAfterMove = (await hoverState()).light;
}

// 4. Leave to empty space: restore smoothly; light layer released after the fade.
{
  const empty = await evaluate(() => { for (let y = 140; y < innerHeight - 140; y += 20) for (let x = 40; x < innerWidth - 40; x += 20) { const e = document.elementFromPoint(x, y); if (!e?.closest(".collage-tile") && !e?.closest("header") && !e?.closest("button")) return { x, y }; } return null; });
  const hovered = R.hoverSecondary.tile;
  const samp = evaluate(SAMPLE, 1300);
  await move(empty.x, empty.y);
  const s = await samp;
  const scales = s.frames.map((f) => f.tiles[hovered][2]);
  let maxScaleStep = 0; for (let k = 1; k < scales.length; k++) maxScaleStep = Math.max(maxScaleStep, Math.abs(scales[k] - scales[k - 1]));
  const atLeave = await hoverState();
  await sleep(800);
  const later = await hoverState();
  R.leave = { scaleAfter1_3s: scales.at(-1), maxScaleStepPerFrame: +maxScaleStep.toFixed(4), captionVisible: atLeave.caption.visible, captionOpacityLater: later.caption.opacity, litAfterFade: later.lit };
}

// 5. Hover the dominant, then play / pause (no React commit for play).
{
  const d = await evaluate(() => { const el = document.querySelector(".collage-tile[data-current]"); const b = el.getBoundingClientRect(); return { x: b.x + b.width * 0.3, y: b.y + b.height * 0.35 }; });
  await move(d.x, d.y); await sleep(1200);
  const hov = await hoverState();
  const c0 = hov.commits;
  await click(d.x, d.y); await sleep(500);
  const playing = await hoverState();
  await shot("desktop-playing-dominant.jpg");
  await click(d.x, d.y); await sleep(300);
  const paused = await hoverState();
  R.dominant = { scaleSettled: hov.scale, verb: hov.caption.text, playing: playing.playing, playingCaption: playing.caption.text, paused: paused.playing,
    commitsForPlayAndPause: paused.commits - c0 };
  // Play then select another artwork: play stops.
  await click(d.x, d.y); await sleep(200);
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 });
  await sleep(300);
  R.dominant.afterSelectionChange = (await hoverState()).playing;
}

// 6. No React renders from mouse movement: 3s of moving over tiles.
{
  await sleep(1500);
  const c0 = (await hoverState()).commits;
  const t0 = Date.now();
  while (Date.now() - t0 < 3000) { const t = (Date.now() - t0) / 1000; await move(720 + 500 * Math.sin(t * 2.1), 450 + 280 * Math.sin(t * 3.3)); await sleep(16); }
  R.rerenders = { commitsDuring3sOfMouseMoves: (await hoverState()).commits - c0 };
}

// 7. Caption stays on screen at the right / bottom edges.
{
  const edge = await evaluate(() => { const t = [...document.querySelectorAll(".collage-tile")].map((el) => ({ el, b: el.getBoundingClientRect() })).filter(({ b }) => b.right > innerWidth - 260 && b.right < innerWidth + 20 && b.top > 140 && b.bottom < innerHeight - 60);
    for (const { el, b } of t) { const x = Math.min(innerWidth - 8, b.right - 6), y = b.y + b.height / 2; if (document.elementFromPoint(x, y)?.closest(".collage-tile") === el) return { x, y }; } return null; });
  if (edge) { await move(edge.x, edge.y); await sleep(700); const st = await hoverState(); R.captionAtRightEdge = { mouse: [Math.round(edge.x), Math.round(edge.y)], box: st.caption.box, inView: st.caption.inView }; await shot("desktop-caption-right-edge.jpg"); }
  else R.captionAtRightEdge = "no tile near the right edge to test";
}

// 8. Mouse leaves the window: parallax returns to centre smoothly.
{
  await move(1430, 450); await sleep(2000);
  const samp = evaluate(SAMPLE, 2500);
  await evaluate(() => { document.documentElement.dispatchEvent(new MouseEvent("mouseleave")); return 1; });
  const s = await samp;
  let maxStep = 0; for (let k = 1; k < s.frames.length; k++) for (const tl of s.frames[k].tiles.keys()) maxStep = Math.max(maxStep, Math.abs(s.frames[k].tiles[tl][0] - s.frames[k - 1].tiles[tl][0]));
  R.windowLeave = { maxStepPerFramePx: +maxStep.toFixed(2), hover: (await hoverState()).hovered };
}

// 9. Reduced motion: glow and caption still help; no lift, no parallax.
{
  await load(DESK, { reduced: true }); await sleep(2000);
  const d = await evaluate(() => { const el = document.querySelector(".collage-tile[data-current]"); const b = el.getBoundingClientRect(); return { x: b.x + b.width * 0.3, y: b.y + b.height * 0.35 }; });
  await move(d.x, d.y); await sleep(300); await move(d.x + 5, d.y); await sleep(800);
  const st = await hoverState();
  const tr = await evaluate(() => [...document.querySelectorAll(".collage-tile")].filter((t) => t.style.translate || t.style.scale).length);
  R.reducedMotion = { caption: st.caption.text, rim: !!st.rim && !st.rim.includes("0)"), tilesWithTranslateOrScale: tr };
}

// 10. Touch (mobile 390×844): no hover, no caption, no parallax; tap the dominant plays.
{
  await load({ w: 390, h: 844, touch: true }); await sleep(8000);
  const d = await evaluate(() => { const el = document.querySelector(".collage-tile[data-current]"); const b = el.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; });
  await send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: d.x, y: d.y }] });
  await send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await sleep(600);
  const st = await hoverState();
  R.touch = { hovered: st.hovered, captionDisplay: await evaluate(() => getComputedStyle(document.querySelector(".cursor-caption")).display), playing: st.playing };
  await shot("mobile-playing.jpg");
}

R.consoleErrors = errors;
writeFileSync(join(outDir, "mouse-report.json"), JSON.stringify(R, null, 2));
console.log(JSON.stringify(R, null, 1));
ws.close(); browser.kill(); process.exit(0);
