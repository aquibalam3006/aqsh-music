// Phase 1.5 visual QA. Usage (dev server on :3000): node docs/screens/phase-1.5/qa-capture.mjs <outDir> [url]
// Env: STEPS=n presses ArrowRight n times before capture; ONLY=name,name limits viewports.
// Launches headless Edge, emulates each viewport exactly via CDP, saves a
// screenshot and a JSON report of layout checks.
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const outDir = process.argv[2];
const url = process.argv[3] ?? "http://localhost:3000/";
mkdirSync(outDir, { recursive: true });

const VIEWPORTS = [
  { name: "desktop-1920x1080", w: 1920, h: 1080, dpr: 1, mobile: false },
  { name: "desktop-1440x900", w: 1440, h: 900, dpr: 1, mobile: false },
  { name: "laptop-1280x720", w: 1280, h: 720, dpr: 1, mobile: false },
  { name: "laptop-1024x768", w: 1024, h: 768, dpr: 1, mobile: false },
  { name: "tablet-834x1194", w: 834, h: 1194, dpr: 1, mobile: true },
  { name: "tablet-768x1024", w: 768, h: 1024, dpr: 1, mobile: true },
  { name: "tablet-land-1180x820", w: 1180, h: 820, dpr: 1, mobile: true },
  { name: "mobile-430x932", w: 430, h: 932, dpr: 1, mobile: true },
  { name: "mobile-390x844", w: 390, h: 844, dpr: 1, mobile: true },
  { name: "mobile-360x640", w: 360, h: 640, dpr: 1, mobile: true },
  { name: "mobile-320x568", w: 320, h: 568, dpr: 1, mobile: true },
  { name: "mobile-land-844x390", w: 844, h: 390, dpr: 1, mobile: true },
];

const EDGE = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const profile = mkdtempSync(join(tmpdir(), "qa-edge-"));
const port = 9333;
const browser = spawn(EDGE, [
  "--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
  "--no-first-run", "--hide-scrollbars", "--force-color-profile=srgb", "about:blank",
]);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let target;
for (let i = 0; i < 50 && !target; i++) {
  await sleep(200);
  try {
    const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    target = list.find((t) => t.type === "page");
  } catch {}
}
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r));
let id = 0;
const pending = new Map();
const waiters = [];
ws.addEventListener("message", (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    const { res, rej } = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) rej(new Error(JSON.stringify(msg.error)));
    else res(msg.result);
  } else if (msg.method) {
    for (const w of waiters.splice(0)) w(msg);
  }
});
const send = (method, params = {}) =>
  new Promise((res, rej) => {
    const mid = ++id;
    pending.set(mid, { res, rej });
    ws.send(JSON.stringify({ id: mid, method, params }));
  });
const evaluate = async (fn) => {
  const r = await send("Runtime.evaluate", { expression: `(${fn})()`, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
  return r.result.value;
};

await send("Page.enable");
await send("Runtime.enable");
const consoleErrors = [];
ws.addEventListener("message", (ev) => {
  const m = JSON.parse(ev.data);
  if (m.method === "Runtime.exceptionThrown") consoleErrors.push(m.params.exceptionDetails.text);
  if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error")
    consoleErrors.push(m.params.args.map((a) => a.value ?? a.description).join(" "));
});

// Runs inside the page: layout checks.
const CHECKS = () => {
  const vw = window.innerWidth, vh = window.innerHeight;
  const r = (el) => el.getBoundingClientRect();
  const box = (b) => ({ x: Math.round(b.left), y: Math.round(b.top), w: Math.round(b.width), h: Math.round(b.height) });
  const overlap = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
  const doc = document.documentElement;

  // UI elements that must stay readable/clickable.
  const ui = [...document.querySelectorAll("header a, header button, section[aria-label] p, section[aria-label] button:not(.collage-tile)")]
    .filter((el) => r(el).width > 0)
    .map((el) => { let b = r(el); if (el.tagName === "P") { const rg = document.createRange(); rg.selectNodeContents(el); const rr = [...rg.getClientRects()].filter((x) => x.width > 0); b = rr.reduce((a, x) => ({ left: Math.min(a.left, x.left), top: Math.min(a.top, x.top), right: Math.max(a.right, x.right), bottom: Math.max(a.bottom, x.bottom), width: 0, height: 0 }), { left: 1e9, top: 1e9, right: -1e9, bottom: -1e9 }); b.width = b.right - b.left; b.height = b.bottom - b.top; } return { el, label: (el.getAttribute("aria-label") || el.textContent).trim().slice(0, 30), b }; });

  // UI vs UI overlaps (true collisions between controls).
  const uiCollisions = [];
  for (let i = 0; i < ui.length; i++)
    for (let j = i + 1; j < ui.length; j++)
      if (!ui[i].el.contains(ui[j].el) && !ui[j].el.contains(ui[i].el) && overlap(ui[i].b, ui[j].b))
        uiCollisions.push(`${ui[i].label} × ${ui[j].label}`);

  const offscreenUI = ui.filter(({ b }) => b.left < 0 || b.right > vw + 0.5 || b.top < 0 || b.bottom > vh + 0.5).map((u) => u.label);

  // Is each UI element actually hit-testable at its centre (not covered)?
  const notClickable = ui
    .filter(({ el, b }) => {
      const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
      return !(hit && (el === hit || el.contains(hit)));
    })
    .map((u) => u.label);

  const tiles = [...document.querySelectorAll(".collage-tile")];
  const cur = document.querySelector(".collage-tile[data-current]");
  const curB = cur ? r(cur) : null;
  const visibleTiles = tiles.filter((t) => { const b = r(t); return b.right > 0 && b.left < vw && b.bottom > 0 && b.top < vh; });
  const areas = visibleTiles.map((t) => { const b = r(t); return { t, a: b.width * b.height }; }).sort((x, y) => y.a - x.a);

  // Dominant image overlapping header/bottom UI text (the visual collision we care about).
  const dominantUnderUI = curB ? ui.filter(({ b }) => overlap(b, curB)).map((u) => u.label) : [];
  // Large tiles (>= 35% of dominant area) whose box sits under UI text.
  const bigUnderUI = [];
  if (curB) for (const { t, a } of areas) {
    if (t === cur || a < 0.35 * curB.width * curB.height) continue;
    const tb = r(t);
    for (const u of ui) if (overlap(u.b, tb)) bigUnderUI.push(u.label);
  }

  // Generated artwork / images: count anything not rendered.
  const imgs = [...document.querySelectorAll(".collage img")];
  const brokenImgs = imgs.filter((i) => !i.complete || i.naturalWidth === 0).length;
  const generated = [...document.querySelectorAll(".collage .artwork-generated")];
  const emptyGenerated = generated.filter((g) => !getComputedStyle(g).backgroundImage.includes("gradient")).length;

  return {
    viewport: `${vw}x${vh}`,
    scrollWidth: doc.scrollWidth, scrollHeight: doc.scrollHeight,
    horizontalOverflow: doc.scrollWidth > vw || document.body.scrollWidth > vw,
    verticalOverflow: doc.scrollHeight > vh,
    tiles: tiles.length, visibleTiles: visibleTiles.length,
    dominant: curB && { ...box(curB), pctOfViewportH: Math.round((curB.height / vh) * 100), pctOfViewportW: Math.round((curB.width / vw) * 100),
      fullyInView: curB.left >= 0 && curB.right <= vw && curB.top >= 0 && curB.bottom <= vh },
    dominantIsLargest: areas[0]?.t === cur,
    secondToDominantArea: areas[1] && curB ? +(areas[1].a / (curB.width * curB.height)).toFixed(2) : null,
    uiCollisions, offscreenUI, notClickable, dominantUnderUI, bigUnderUI: [...new Set(bigUnderUI)],
    profile: (() => { const p = document.querySelector('button[aria-label^="Profile"]'); return p && { ...box(r(p)), hit: notClickable.every((l) => !l.startsWith("Profile")) }; })(),
    artwork: { images: imgs.length, brokenImgs, generated: generated.length, emptyGenerated },
  };
};

const STEPS = +(process.env.STEPS ?? 0);
const ONLY = process.env.ONLY?.split(",");
const report = [];
for (const vp of VIEWPORTS.filter((v) => !ONLY || ONLY.includes(v.name))) {
  await send("Emulation.setDeviceMetricsOverride", { width: vp.w, height: vp.h, deviceScaleFactor: vp.dpr, mobile: vp.mobile });
  await send("Emulation.setTouchEmulationEnabled", { enabled: vp.mobile });
  const loaded = new Promise((res) => { const w = (m) => (m.method === "Page.loadEventFired" ? res() : waiters.push(w)); waiters.push(w); });
  await send("Page.navigate", { url });
  await loaded;
  await evaluate(() => document.fonts.ready.then(() => true));
  await sleep(900);
  await evaluate(() => { document.querySelectorAll("nextjs-portal").forEach((n) => n.remove()); return true; });
  for (let k = 0; k < STEPS; k++) {
    await send("Input.dispatchKeyEvent", { type: "keyDown", key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 });
    await send("Input.dispatchKeyEvent", { type: "keyUp", key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 });
  }
  if (STEPS) await sleep(1500);
  const checks = await evaluate(CHECKS);
  const shot = await send("Page.captureScreenshot", { format: "png", clip: { x: 0, y: 0, width: vp.w, height: vp.h, scale: 1 } });
  writeFileSync(join(outDir, `${vp.name}.png`), Buffer.from(shot.data, "base64"));
  report.push({ name: vp.name, ...checks });
}
report.push({ consoleErrors });
writeFileSync(join(outDir, "report.json"), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 1));
ws.close();
browser.kill();
process.exit(0);
