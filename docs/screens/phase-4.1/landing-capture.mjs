// Phase 4.1: capture the landing page so it can be compared before and after the account work.
//
//   node docs/screens/phase-4.1/landing-capture.mjs <label> [baseUrl]
//
// Writes landing-<label>-{desktop,mobile}.png and landing-<label>.json (header markup, visible
// text, layout boxes and response headers). Motion is frozen (prefers-reduced-motion and the
// intro skipped) so the screenshots are comparable pixel for pixel.
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const label = process.argv[2] ?? "capture";
const BASE = (process.argv[3] ?? "http://localhost:3123").replace(/\/$/, "");
const out = resolve("docs/screens/phase-4.1");
mkdirSync(out, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const port = 9400 + Math.floor(Math.random() * 500);
const edge = spawn("C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", ["--headless=new", `--remote-debugging-port=${port}`,
  `--user-data-dir=${mkdtempSync(join(tmpdir(), "landing-edge-"))}`, "--no-first-run", "--hide-scrollbars", "--force-color-profile=srgb", "about:blank"]);
let target;
for (let i = 0; i < 80 && !target; i++) { await sleep(200); try { target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === "page"); } catch {} }
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r));
let mid = 0; const pending = new Map();
ws.addEventListener("message", (ev) => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); if (m.error) rej(new Error(JSON.stringify(m.error))); else res(m.result); } });
const send = (method, params = {}) => new Promise((res, rej) => { const i = ++mid; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
const evaluate = async (fn) => (await send("Runtime.evaluate", { expression: `(${fn})()`, returnByValue: true, awaitPromise: true })).result.value;

await send("Page.enable"); await send("Runtime.enable");
await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
const report = {};
for (const [name, w, h, mobile] of [["desktop", 1440, 900, false], ["mobile", 390, 844, true]]) {
  await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: mobile ? 2 : 1, mobile });
  await send("Page.navigate", { url: BASE + "/" });
  for (let i = 0; i < 50; i++) { await sleep(100); if (await evaluate(() => document.readyState === "complete")) break; }
  await sleep(4500); // entrance + failsafe settled
  writeFileSync(join(out, `landing-${label}-${name}.png`), Buffer.from((await send("Page.captureScreenshot", { format: "png" })).data, "base64"));
  report[name] = await evaluate(() => {
    const box = (el) => { const r = el.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)]; };
    const profile = document.querySelector("[data-profile]");
    return {
      title: document.title,
      text: document.body.innerText.split("\n").map((s) => s.trim()).filter(Boolean),
      header: [...document.querySelectorAll("[data-site-header] a, [data-site-header] button")].map((e) => ({ text: e.textContent.trim(), box: box(e) })),
      profile: profile ? { box: box(profile), svg: box(profile.querySelector("svg")), color: getComputedStyle(profile).color } : null,
      tiles: document.querySelectorAll(".collage-tile").length,
      heroBar: box(document.querySelector("[aria-label='Selected work'] .edge-grid")),
      player: !!document.querySelector(".player"),
    };
  });
}
const res = await fetch(BASE + "/");
report.headers = { status: res.status, cacheControl: res.headers.get("cache-control"), setCookie: res.headers.get("set-cookie") };
writeFileSync(join(out, `landing-${label}.json`), JSON.stringify(report, null, 2));
console.log(`captured "${label}"`, JSON.stringify(report.headers));
ws.close();
edge.kill();
process.exit(0);
