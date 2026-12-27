import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const port = 9337, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const args = ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), "pf-"))}`, "about:blank"];
if (process.argv[2] === "gpu") args.push("--enable-gpu", "--use-angle=d3d11", "--enable-unsafe-swiftshader");
const b = spawn("C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", args);
let t; for (let i = 0; i < 50 && !t; i++) { await sleep(200); try { t = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((x) => x.type === "page"); } catch {} }
const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise((r) => ws.addEventListener("open", r));
let id = 0; const P = new Map();
const send = (method, params = {}) => new Promise((res) => { const m = ++id; P.set(m, res); ws.send(JSON.stringify({ id: m, method, params })); });
ws.addEventListener("message", (e) => { const m = JSON.parse(e.data); if (m.id) P.get(m.id)?.(m.result); });
const ev = async (x) => (await send("Runtime.evaluate", { expression: x, returnByValue: true, awaitPromise: true })).result.value;
await send("Page.enable");
const fps = `new Promise(r=>{let n=0,t0=performance.now(),worst=0,last=t0;const f=()=>{const t=performance.now();worst=Math.max(worst,t-last);last=t;n++;if(t-t0<4000)requestAnimationFrame(f);else r(JSON.stringify({fps:+(n/((t-t0)/1000)).toFixed(1),worst:+worst.toFixed(1)}))};requestAnimationFrame(f)})`;
const VARIANTS = {
  allLayers: "",
  hybrid: ".collage-tile[data-current],.collage-tile[data-current]>*{will-change:auto!important}.hero-fog{will-change:transform}",
  hybridNoFogLayer: ".collage-tile[data-current],.collage-tile[data-current]>*{will-change:auto!important}",
  noLayers: ".collage-tile,.collage-tile>*{will-change:auto!important}",
};
for (const [w, h, mob] of [[1440, 900, false], [390, 844, true]]) {
  await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: mob });
  for (const [name, css] of Object.entries(VARIANTS)) {
    await send("Page.navigate", { url: "http://localhost:3000/" }); await sleep(7500);
    await ev(`(()=>{const s=document.createElement('style');s.textContent=${JSON.stringify(css)};document.head.append(s);document.querySelectorAll('nextjs-portal').forEach(n=>n.remove());return 1})()`);
    await sleep(500);
    console.log(`${w}x${h}`, name.padEnd(20), await ev(fps));
  }
}
ws.close(); b.kill(); process.exit(0);
