// Usage: node float.mjs <outDir> [url]
// Verifies the floating artwork motion on desktop and mobile.
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const outDir = resolve(process.argv[2]);
const url = process.argv[3] ?? "http://localhost:3000/";
mkdirSync(outDir, { recursive: true });
const EDGE = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const port = 9336;
const browser = spawn(EDGE, ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), "float-edge-"))}`,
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
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
  return r.result.value;
};
const once = (method) => new Promise((res) => { const l = (m) => { if (m.method === method) { listeners.delete(l); res(m.params); } }; listeners.add(l); });
await send("Page.enable"); await send("Runtime.enable");

async function load(vp, reduced = false) {
  await send("Emulation.setDeviceMetricsOverride", { width: vp.w, height: vp.h, deviceScaleFactor: 1, mobile: vp.mobile });
  await send("Emulation.setTouchEmulationEnabled", { enabled: vp.mobile });
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: reduced ? "reduce" : "no-preference" }] });
  const l = once("Page.loadEventFired"); await send("Page.navigate", { url }); await l;
  await evaluate(() => { document.querySelectorAll("nextjs-portal").forEach((n) => n.remove()); return true; });
}

// In-page sampler: every animation frame for `ms`, record each tile's translate,
// artwork scale and (every 10th frame) its real on-screen centre.
const SAMPLE = (ms) => new Promise((done) => {
  const tiles = [...document.querySelectorAll(".collage-tile")];
  const parse = (v) => { if (!v || v === "none") return [0, 0]; const [x, y = "0px"] = v.split(" "); return [parseFloat(x), parseFloat(y)]; };
  const frames = []; const t0 = performance.now(); let n = 0;
  const step = () => {
    const t = performance.now() - t0;
    const row = { t, tiles: tiles.map((el) => { const [x, y] = parse(el.style.translate); return [x, y, +(el.firstElementChild?.style.scale || 1)]; }) };
    if (n++ % 10 === 0) row.rects = tiles.map((el) => { const b = el.getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2, b.width, b.height]; });
    frames.push(row);
    if (t < ms) requestAnimationFrame(step); else done({ frames, current: tiles.findIndex((el) => el.hasAttribute("data-current")), z: tiles.map((el) => +el.style.zIndex), vw: innerWidth, vh: innerHeight, scrollW: document.documentElement.scrollWidth });
  };
  requestAnimationFrame(step);
});

function analyse(s) {
  const { frames, current, z } = s;
  const n = frames[0].tiles.length;
  const per = [];
  for (let i = 0; i < n; i++) {
    const xs = frames.map((f) => f.tiles[i][0]), ys = frames.map((f) => f.tiles[i][1]), ss = frames.map((f) => f.tiles[i][2]);
    let vmax = 0;
    for (let k = 1; k < frames.length; k++) {
      const dt = (frames[k].t - frames[k - 1].t) / 1000;
      if (dt > 0) vmax = Math.max(vmax, Math.hypot(xs[k] - xs[k - 1], ys[k] - ys[k - 1]) / dt);
    }
    // Real centre drift vs translate: the float must move tiles only by its translate.
    const rf = frames.filter((f) => f.rects);
    const drift = Math.max(...rf.map((f) => Math.hypot(f.rects[i][0] - rf[0].rects[i][0] - (f.tiles[i][0] - rf[0].tiles[i][0]), f.rects[i][1] - rf[0].rects[i][1] - (f.tiles[i][1] - rf[0].tiles[i][1]))));
    per.push({ i, z: z[i], dominant: i === current,
      maxX: +Math.max(...xs.map(Math.abs)).toFixed(2), maxY: +Math.max(...ys.map(Math.abs)).toFixed(2),
      rangeX: +(Math.max(...xs) - Math.min(...xs)).toFixed(2), rangeY: +(Math.max(...ys) - Math.min(...ys)).toFixed(2),
      maxSpeed: +vmax.toFixed(2), scaleRange: [+Math.min(...ss).toFixed(4), +Math.max(...ss).toFixed(4)], extraDrift: +drift.toFixed(2) });
  }
  // Pairwise signed correlation of 2D position: identical motion would be +1 for every pair.
  const vel = (i) => frames.map((f) => f.tiles[i][0]).concat(frames.map((f) => f.tiles[i][1]));
  const corr = (a, b) => { const ma = a.reduce((p, c) => p + c, 0) / a.length, mb = b.reduce((p, c) => p + c, 0) / b.length; let num = 0, da = 0, db = 0; for (let k = 0; k < a.length; k++) { num += (a[k] - ma) * (b[k] - mb); da += (a[k] - ma) ** 2; db += (b[k] - mb) ** 2; } return num / Math.sqrt(da * db || 1); };
  const cs = [];
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) cs.push(corr(vel(i), vel(j)));
  cs.sort((a, b) => a - b);
  const dts = frames.slice(1).map((f, k) => f.t - frames[k].t);
  const others = per.filter((p) => !p.dominant);
  return {
    frames: frames.length, fps: +(frames.length / (frames.at(-1).t / 1000)).toFixed(1), longestFrameMs: +Math.max(...dts).toFixed(1),
    dominant: per[current],
    others: { maxOffset: +Math.max(...others.map((p) => Math.max(p.maxX, p.maxY))).toFixed(2), maxSpeed: +Math.max(...others.map((p) => p.maxSpeed)).toFixed(2),
      medianSpeed: +others.map((p) => p.maxSpeed).sort((a, b) => a - b)[others.length >> 1].toFixed(2),
      breathing: others.filter((p) => p.scaleRange[1] > 1.0005).length, maxScale: Math.max(...others.map((p) => p.scaleRange[1])) },
    maxExtraDrift: Math.max(...per.map((p) => p.extraDrift)),
    positionCorrelation: { min: +cs[0].toFixed(2), median: +cs[cs.length >> 1].toFixed(2), max: +cs.at(-1).toFixed(2), pairsAbove095: cs.filter((c) => c > 0.95).length, pairs: cs.length },
    horizontalOverflow: s.scrollW > s.vw,
    per,
  };
}

// Motion-trail map: tile paths magnified ×10 around each tile's centre, over a screenshot.
async function trails(name, s) {
  const img = (await send("Page.captureScreenshot", { format: "jpeg", quality: 80 })).data;
  const rf = s.frames.filter((f) => f.rects);
  const base = rf[0].rects;
  const paths = base.map(([cx, cy], i) => {
    const pts = s.frames.map((f) => `${(cx + (f.tiles[i][0] - s.frames[0].tiles[i][0]) * 10).toFixed(1)},${(cy + (f.tiles[i][1] - s.frames[0].tiles[i][1]) * 10).toFixed(1)}`);
    const dom = i === s.current;
    return `<polyline points="${pts.join(" ")}" fill="none" stroke="${dom ? "#7cf" : "#ffd76a"}" stroke-width="${dom ? 2 : 1.4}" stroke-opacity=".9"/><circle cx="${cx}" cy="${cy}" r="2.5" fill="#fff"/>`;
  }).join("");
  const html = `<!doctype html><style>body{margin:0}</style><div style="position:relative;width:${s.vw}px;height:${s.vh}px"><img src="data:image/jpeg;base64,${img}" style="position:absolute;inset:0;filter:brightness(.55)"><svg width="${s.vw}" height="${s.vh}" style="position:absolute;inset:0">${paths}<text x="12" y="${s.vh - 12}" fill="#fff" font: font-family="system-ui" font-size="13">${name}: 14s of motion, paths magnified ×10 · blue = dominant</text></svg></div>`;
  writeFileSync(join(outDir, `${name}-trails.html`), html);
}

const results = {};
const VPS = [
  { name: "desktop-1440x900", w: 1440, h: 900, mobile: false },
  { name: "mobile-390x844", w: 390, h: 844, mobile: true },
];
await load(VPS[0]); await sleep(3000); // warm-up

for (const vp of VPS) {
  await load(vp);
  await sleep(7500); // entrance (≈4.1s) + float fade-in (starts 1.8s, lasts 3s)
  const s = await evaluate(SAMPLE, 14000);
  results[vp.name] = analyse(s);
  await trails(vp.name, s);

  // Selection change mid-float: no tile may jump (per-frame translate step stays tiny).
  const sel = evaluate(SAMPLE, 3000);
  await sleep(300);
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 });
  const s2 = await sel;
  let maxStep = 0;
  for (let k = 1; k < s2.frames.length; k++) for (let i = 0; i < s2.frames[k].tiles.length; i++)
    maxStep = Math.max(maxStep, Math.hypot(s2.frames[k].tiles[i][0] - s2.frames[k - 1].tiles[i][0], s2.frames[k].tiles[i][1] - s2.frames[k - 1].tiles[i][1]));
  results[vp.name].selectionChange = { maxTranslateStepPerFramePx: +maxStep.toFixed(2) };
  await sleep(2500);
  const s3 = await evaluate(SAMPLE, 6000);
  const a3 = analyse(s3);
  results[vp.name].afterSelectionChange = { newDominant: a3.dominant, othersMaxOffset: a3.others.maxOffset };

  // Reduced motion: nothing floats.
  await load(vp, true);
  await sleep(2500);
  const r = await evaluate(SAMPLE, 2000);
  const rdts = r.frames.slice(1).map((f, k) => f.t - r.frames[k].t);
  results[vp.name].reducedMotion = { baselineFps: +(r.frames.length / (r.frames.at(-1).t / 1000)).toFixed(1), baselineLongestFrameMs: +Math.max(...rdts).toFixed(1), maxOffset: Math.max(...r.frames.flatMap((f) => f.tiles.map((t) => Math.max(Math.abs(t[0]), Math.abs(t[1]))))),
    maxScale: Math.max(...r.frames.flatMap((f) => f.tiles.map((t) => t[2]))), inlineTranslate: await evaluate(() => [...document.querySelectorAll(".collage-tile")].filter((t) => t.style.translate).length) };
}
results.consoleErrors = errors;
const slim = JSON.parse(JSON.stringify(results));
for (const k of Object.keys(slim)) if (slim[k]?.per) slim[k].per = slim[k].per.map((p) => `${p.i}${p.dominant ? "*" : ""} z${p.z} ±${p.maxX}/${p.maxY}px v${p.maxSpeed} s${p.scaleRange[1]}`);
writeFileSync(join(outDir, "float-report.json"), JSON.stringify(slim, null, 2));
console.log(JSON.stringify(slim, null, 1));
ws.close(); browser.kill(); process.exit(0);
