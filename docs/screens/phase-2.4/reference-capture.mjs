// Observe the reference site's scroll / wheel behaviour in headless Edge.
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
const outDir = resolve(process.argv[2]); mkdirSync(outDir, { recursive: true });
const W = +(process.argv[3] ?? 1440), H = +(process.argv[4] ?? 900), touch = process.argv[5] === "touch";
const port = 9340, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const b = spawn("C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), "ref-"))}`,
  "--hide-scrollbars", "about:blank"]);
let t; for (let i = 0; i < 50 && !t; i++) { await sleep(200); try { t = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((x) => x.type === "page"); } catch {} }
const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise((r) => ws.addEventListener("open", r));
let id = 0; const P = new Map();
const send = (method, params = {}) => new Promise((res) => { const m = ++id; P.set(m, res); ws.send(JSON.stringify({ id: m, method, params })); });
ws.addEventListener("message", (e) => { const m = JSON.parse(e.data); if (m.id) P.get(m.id)?.(m.result); });
const ev = async (x) => (await send("Runtime.evaluate", { expression: x, returnByValue: true, awaitPromise: true })).result?.value;
const shot = async (n) => writeFileSync(join(outDir, n), Buffer.from((await send("Page.captureScreenshot", { format: "jpeg", quality: 70 })).data, "base64"));
await send("Page.enable");
await send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: touch });
if (touch) await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
await send("Page.navigate", { url: "https://alessandroressia.com/" });
await sleep(30000);
// A "Tap to enter" gate may appear: click the centre once.
const state = `JSON.stringify({ scrollH: document.scrollingElement.scrollHeight, innerH: innerHeight, scrollY, overflow: getComputedStyle(document.body).overflow + '/' + getComputedStyle(document.documentElement).overflow,
  bottomLeft: [...document.querySelectorAll('body *')].filter(e => e.children.length === 0 && e.textContent.trim() && (() => { const r = e.getBoundingClientRect(); return r.left < innerWidth * 0.5 && r.bottom > innerHeight - 60 && r.width > 0; })()).map(e => e.textContent.trim()).join(' ').slice(0, 80),
  canvas: !!document.querySelector('canvas') })`;
console.log("initial", await ev(state));
await shot("00-initial.jpg");
await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: W / 2, y: H / 2 });
// Wheel: one burst of 6 notches down, frames during and after.
for (let k = 0; k < 6; k++) { await send("Input.dispatchMouseEvent", { type: "mouseWheel", x: W / 2, y: H / 2, deltaX: 0, deltaY: 100 }); await sleep(30); }
for (const ms of [100, 300, 600, 1000, 1600, 2600, 4000]) { await sleep(ms - (ms > 100 ? [100, 300, 600, 1000, 1600, 2600][[300, 600, 1000, 1600, 2600, 4000].indexOf(ms)] : 0)); console.log(`wheel+${ms}`, await ev(state)); await shot(`10-wheel-down-${String(ms).padStart(4, "0")}.jpg`); }
// Horizontal wheel.
for (let k = 0; k < 6; k++) { await send("Input.dispatchMouseEvent", { type: "mouseWheel", x: W / 2, y: H / 2, deltaX: 100, deltaY: 0 }); await sleep(30); }
await sleep(600); console.log("wheelX+600", await ev(state)); await shot("20-wheel-x-0600.jpg");
await sleep(3000); console.log("wheelX+3600", await ev(state)); await shot("21-wheel-x-3600.jpg");
// Drag.
await send("Input.dispatchMouseEvent", { type: "mousePressed", x: W / 2, y: H / 2, button: "left", clickCount: 1 });
for (let k = 1; k <= 20; k++) { await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: W / 2 - k * 15, y: H / 2, buttons: 1 }); await sleep(16); }
await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: W / 2 - 300, y: H / 2, button: "left", clickCount: 1 });
await sleep(400); console.log("drag+400", await ev(state)); await shot("30-drag-0400.jpg");
await sleep(3500); console.log("drag+3900", await ev(state)); await shot("31-drag-3900.jpg");
ws.close(); b.kill(); process.exit(0);
