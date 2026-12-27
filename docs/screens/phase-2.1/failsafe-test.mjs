import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const port = 9335, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const b = spawn("C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), "fs-"))}`, "about:blank"]);
let t; for (let i = 0; i < 50 && !t; i++) { await sleep(200); try { t = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((x) => x.type === "page"); } catch {} }
const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise((r) => ws.addEventListener("open", r));
let id = 0; const P = new Map(); let blocked = 0;
const send = (method, params = {}) => new Promise((res) => { const m = ++id; P.set(m, res); ws.send(JSON.stringify({ id: m, method, params })); });
ws.addEventListener("message", (e) => { const m = JSON.parse(e.data); if (m.id) { P.get(m.id)?.(m.result); return; }
  if (m.method === "Fetch.requestPaused") { blocked++; send("Fetch.failRequest", { requestId: m.params.requestId, errorReason: "BlockedByClient" }); } });
const ev = async (x) => (await send("Runtime.evaluate", { expression: x, returnByValue: true })).result.value;
await send("Fetch.enable", { patterns: [{ urlPattern: "*/_next/static/chunks/*.js" }] });
await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
await send("Page.enable"); await send("Page.navigate", { url: "http://localhost:3000/" });
const probe = `JSON.stringify({ intro: document.querySelector("section[aria-label]")?.dataset.intro ?? null, tile: +getComputedStyle(document.querySelector(".collage-tile")).opacity, char: +getComputedStyle(document.querySelector("[data-char]")).opacity, nav: +getComputedStyle(document.querySelector("nav li")).opacity })`;
await sleep(1000); const at1 = await ev(probe);
await sleep(2200); const at32 = await ev(probe);
await sleep(1500); const at47 = await ev(probe);
const s = await send("Page.captureScreenshot", { format: "jpeg", quality: 80 }); writeFileSync(process.argv[2] ?? "failsafe-no-js-4.7s.jpg", Buffer.from(s.data, "base64"));
console.log({ blockedScripts: blocked, at1s: at1, at3_2s: at32, at4_7s: at47 });
ws.close(); b.kill(); process.exit(0);
