// Phase 5.5: the landing page's motion, as pass/fail checks (about 40 s). Needs a running server.
//   node docs/screens/phase-5.5/motion-test.mjs [baseUrl]
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const BASE = (process.argv[2] ?? "http://localhost:3123").replace(/\/$/, ""), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0; const check = (n, ok, d = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"}  ${n}  (${JSON.stringify(d).slice(0, 220)})`); };
const port = 9900 + Math.floor(Math.random() * 90);
const edge = spawn("C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), "m55-"))}`, "--no-first-run", "--hide-scrollbars", "about:blank"], { stdio: "ignore" });
let t; for (let i = 0; i < 80 && !t; i++) { await sleep(200); try { t = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((x) => x.type === "page"); } catch {} }
const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise((r) => ws.addEventListener("open", r));
let id = 0; const wait = new Map(), errors = [];
ws.addEventListener("message", (e) => { const m = JSON.parse(e.data); if (m.id) { const w = wait.get(m.id); wait.delete(m.id); m.error ? w.rej(new Error(m.error.message)) : w.res(m.result); } else if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails.text); });
const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; wait.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (fn, ...a) => { const r = await send("Runtime.evaluate", { expression: `(${fn})(...${JSON.stringify(a)})`, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description); return r.result.value; };
const mouse = (type, x, y, o = {}) => send("Input.dispatchMouseEvent", { type, x, y, ...o });
// Every frame from the first paint: tile centres and whether each is visibly there.
await send("Page.enable"); await send("Runtime.enable");
await send("Page.addScriptToEvaluateOnNewDocument", { source: `
window.__f = []; const op = (e) => { let o = 1; for (; e && e !== document.body; e = e.parentElement) { const s = getComputedStyle(e); if (s.visibility === "hidden") return 0; o *= +s.opacity; } return o; };
window.__tiles = () => [...document.querySelectorAll(".collage-tile")].map((e) => { const r = e.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2, r.width]; });
(function tick(){ if (performance.now() < 6500) { const t = document.querySelectorAll(".collage-tile"); if (t.length) window.__f.push([performance.now(), [...t].filter((e) => op(e) > 0.5).length]); requestAnimationFrame(tick); } })();
window.__sample = (ms) => new Promise((done) => { const out = [], t0 = performance.now(); (function s(){ const t = performance.now() - t0; out.push([t, window.__tiles()]); t < ms ? requestAnimationFrame(s) : done(out); })(); });` });
const move = (f, i, from = 0, to = f.length - 1) => Math.hypot(f[to][1][i][0] - f[from][1][i][0], f[to][1][i][1] - f[from][1][i][1]);
const span = (f) => f[0][1].map((_, i) => Math.max(...f.map((x) => Math.hypot(x[1][i][0] - f[0][1][i][0], x[1][i][1] - f[0][1][i][1]))));
const title = () => ev(() => document.querySelector("[data-title]")?.textContent.trim());
const open = async (w, h, touch, reduce = false) => {
  await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: touch });
  await send("Emulation.setTouchEmulationEnabled", touch ? { enabled: true, maxTouchPoints: 5 } : { enabled: false });
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: reduce ? "reduce" : "no-preference" }, { name: "hover", value: touch ? "none" : "hover" }, { name: "pointer", value: touch ? "coarse" : "fine" }] });
  await send("Page.navigate", { url: BASE + "/" }); await sleep(7000);
};
try {
  await open(1440, 900, false);
  const f = await ev(() => window.__f), n = await ev(() => document.querySelectorAll(".collage-tile").length), full = f.at(-1)[1], firstFull = f.find((x) => x[1] >= full)?.[0];
  const steps = new Set(f.map((x) => x[1])).size;
  check("entrance: artworks start hidden and arrive one after another", n === 28 && f[0][1] < full && full >= 20 && steps >= 5, { tiles: n, first: f[0][1], end: full, steps, doneMs: Math.round(firstFull) });
  await mouse("mouseMoved", 5, 5); await sleep(1500);
  let s = await ev((ms) => window.__sample(ms), 3000), sp = span(s);
  const fps = s.length / 3; check("floating: every artwork drifts a little, none jumps", sp.filter((x) => x > 0.2).length >= 24 && Math.max(...sp) < 25, { moving: sp.filter((x) => x > 0.2).length, maxPx: +Math.max(...sp).toFixed(1), fps: Math.round(fps) });
  check("floating runs smoothly (≥ 50 fps)", fps >= 50, Math.round(fps));
  const at = async (x, y) => { for (let i = 0; i < 6; i++) { await mouse("mouseMoved", x, y + i); await sleep(30); } await sleep(1800); const a = await ev((ms) => window.__sample(ms), 1500); return a[0][1].map((_, i) => a.reduce((q, x2) => q + x2[1][i][0], 0) / a.length); };
  const L = await at(20, 880), R = await at(1420, 880), d = L.map((x, i) => R[i] - x), vis = d.map(Math.abs);
  check("parallax: artworks shift with the mouse, by different amounts (depth)", Math.max(...vis) > 4 && Math.max(...vis) - Math.min(...vis) > 3, { max: +Math.max(...vis).toFixed(1), min: +Math.min(...vis).toFixed(1) });
  const pick = await ev(() => { for (const e of document.querySelectorAll(".collage-tile:not([data-current])")) { const r = e.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2; if (r.width > 50 && x > 50 && y > 150 && x < 1390 && y < 700 && document.elementFromPoint(x, y)?.closest(".collage-tile") === e) return { x, y, i: e.dataset.index }; } });
  const look = (i) => ev((k) => { const e = document.querySelector(`.collage-tile[data-index="${k}"]`); return { filter: getComputedStyle(e.firstElementChild).filter, attrs: [...e.attributes].map((a) => a.name).join() + e.className, w: e.getBoundingClientRect().width }; }, i);
  const b0 = await look(pick.i); for (let i = 0; i < 4; i++) { await mouse("mouseMoved", pick.x + i, pick.y); await sleep(30); } await sleep(900); const b1 = await look(pick.i);
  check("hover: the artwork under the mouse responds", b1.w > b0.w * 1.005 || b1.filter !== b0.filter || b1.attrs !== b0.attrs, { before: b0, after: b1 });
  await mouse("mouseMoved", 720, 450); await sleep(1200);
  let before = await title(); let p = ev((ms) => window.__sample(ms), 2500); await sleep(100); for (let i = 0; i < 6; i++) { await mouse("mouseWheel", 720, 450, { deltaX: 0, deltaY: 120 }); await sleep(30); } s = await p; sp = span(s); await sleep(1500);
  const after = await title(); check("scroll: the wheel turns the collage and brings another work forward", Math.max(...sp) > 100 && after !== before, { px: Math.round(Math.max(...sp)), before, after, scrollY: await ev(() => scrollY) });
  before = await title(); p = ev((ms) => window.__sample(ms), 2200); await sleep(100); await mouse("mouseMoved", 900, 450); await mouse("mousePressed", 900, 450, { button: "left", clickCount: 1 }); for (let i = 1; i <= 15; i++) { await mouse("mouseMoved", 900 - i * 25, 450, { button: "left", buttons: 1 }); await sleep(16); } await mouse("mouseReleased", 525, 450, { button: "left", clickCount: 1 }); sp = span(await p);
  check("drag turns the collage", Math.max(...sp) > 100, { px: Math.round(Math.max(...sp)) });
  await open(390, 844, true); before = await title(); p = ev((ms) => window.__sample(ms), 2200); await sleep(100);
  await send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 300, y: 420 }] }); for (let i = 1; i <= 12; i++) { await send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: 300 - i * 18, y: 420 }] }); await sleep(16); } await send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); sp = span(await p);
  check("mobile: a swipe turns the collage, no sideways overflow", Math.max(...sp) > 60 && (await ev(() => document.documentElement.scrollWidth <= innerWidth)), { px: Math.round(Math.max(...sp)) });
  await open(1440, 900, false, true); const rf = await ev(() => window.__f); s = await ev((ms) => window.__sample(ms), 1500);
  const counts = [...new Set(rf.map((x) => x[1]))], ready = Math.round(rf.find((x) => x[1] === n)?.[0] ?? -1);
  check("reduced motion: all artworks at once instead of a staged entrance, then still", counts.length <= 2 && ready > 0 && ready < 2500 && Math.max(...span(s)) < 0.05, { counts, readyMs: ready, maxPx: Math.max(...span(s)) });
  check("no page errors", errors.length === 0, errors);
} catch (e) { check("ran to completion", false, e.message); } finally { try { await send("Browser.close"); } catch {} edge.kill(); }
console.log(`\n${pass}/${pass + fail} passed`); process.exit(fail ? 1 : 0);
