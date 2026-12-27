// Shared by the tests in this folder: throwaway accounts (example.com, no email is sent) and a headless Edge.
import { createClient } from "@supabase/supabase-js"; import { createServerClient } from "@supabase/ssr";
import { spawn } from "node:child_process"; import { mkdtempSync, writeFileSync } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path";
process.loadEnvFile(".env.local"); export const E = process.env, B = "http://localhost:3123", sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const o = { auth: { persistSession: false, autoRefreshToken: false } };
export const admin = createClient(E.SUPABASE_URL, E.SUPABASE_SECRET_KEY, o);
export const retry = async (f) => { let r; for (let i = 0; i < 5; i++) { r = await f(); if (!r.error || r.error.code || (r.error.status >= 400 && r.error.status < 500)) return r; await sleep(700); } throw r.error; };
const t0 = Date.now(); let n = 0, bad = 0; export const check = (m, ok, d) => { n++; if (!ok) bad++; console.log(ok ? "PASS" : "FAIL", `${Math.round((Date.now() - t0) / 1000)}s`, m, ok ? "" : (JSON.stringify(d) ?? "")); };
const users = [], browsers = [];
export async function account(name) {
  const email = `pp-${name}-${Date.now()}@example.com`, password = crypto.randomUUID();
  const id = (await retry(() => admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { display_name: name } }))).data.user.id; users.push(id);
  const jar = new Map(), c = createServerClient(E.SUPABASE_URL, E.SUPABASE_PUBLISHABLE_KEY, { cookies: { getAll: () => [...jar].map(([name, value]) => ({ name, value })), setAll: (x) => x.forEach((k) => jar.set(k.name, k.value)) } });
  await retry(() => c.auth.signInWithPassword({ email, password })); await sleep(300);
  return { id, email, jar, db: c, cookie: () => [...jar].map(([k, v]) => `${k}=${v}`).join("; ") };
}
export async function browser(user, out) {
  const port = 9600 + Math.floor(Math.random() * 390);
  const e = spawn("C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), "pp-"))}`, "--no-first-run", "--hide-scrollbars", "--mute-audio", "about:blank"], { stdio: "ignore" }); browsers.push(e);
  let t; for (let i = 0; i < 80 && !t; i++) { await sleep(200); try { t = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === "page"); } catch {} }
  const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise((r) => ws.addEventListener("open", r)); let id = 0; const P = new Map(), errors = [];
  ws.addEventListener("message", (v) => { const m = JSON.parse(v.data); if (P.has(m.id)) { P.get(m.id)(m); P.delete(m.id); } if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails.exception?.description?.slice(0, 200)); });
  const send = (method, params = {}) => new Promise((r, no) => { const late = setTimeout(() => no(new Error(`no answer: ${method} ${(params.expression ?? params.url ?? "").slice(0, 90)}`)), 25000); P.set(++id, (m) => { clearTimeout(late); r(m.result ?? m); }); ws.send(JSON.stringify({ id, method, params })); });
  const ev = async (x) => (await send("Runtime.evaluate", { expression: x, returnByValue: true, awaitPromise: true, userGesture: true })).result?.value;
  const until = async (x, ms = 15000) => { for (let i = 0; i < ms / 200; i++) { if (await ev(x)) return true; await sleep(200); } return false; };
  await send("Page.enable"); await send("Network.enable"); await send("Runtime.enable");
  if (user) for (const [k, v] of user.jar) await send("Network.setCookie", { name: k, value: v, url: B });
  const size = (w, h) => send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: w < 900 });
  // The service worker makes its own requests: take its connection away too.
  const workerOffline = async () => { const w = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((x) => x.type === "service_worker"); const s = new WebSocket(w.webSocketDebuggerUrl); await new Promise((r) => s.addEventListener("open", r));
    const ask = (id, method, params = {}) => new Promise((r) => { s.addEventListener("message", (v) => JSON.parse(v.data).id === id && r()); s.send(JSON.stringify({ id, method, params })); }); await ask(1, "Network.enable"); await ask(2, "Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }); };
  return { send, ev, until, errors, size, workerOffline,
    go: async (p, w, h) => { if (w) await size(w, h); await send("Page.navigate", { url: B + p }); await until("document.readyState==='complete'"); await until("!document.querySelector('.account-skeleton')"); await sleep(600); },
    shot: async (k) => out && writeFileSync(`${out}/${k}.png`, Buffer.from((await send("Page.captureScreenshot", { format: "png" })).data, "base64")) };
}
export async function finish(work) {
  try { await work(); } catch (x) { bad++; console.log("FAIL stopped", x?.stack ?? x); }
  finally { for (const e of browsers) e.kill(); for (const u of users) check("test account deleted", !(await retry(() => admin.auth.admin.deleteUser(u))).error); }
  console.log(`${n - bad}/${n} passed`); process.exit(bad ? 1 : 0);
}
