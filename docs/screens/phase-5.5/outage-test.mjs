// Phase 5.5: when Supabase's account service can't be reached, a signed-in listener sees "try again",
// not the sign-in page, and isn't signed out. Runs its own `next start` (:3127) behind a relay (:3128)
// to the real project that can be told to fail. Creates and deletes one user.
import http from "node:http";
import { spawn, execSync } from "node:child_process";
import { createClient } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";
process.loadEnvFile(".env.local");
const E = process.env, REAL = E.SUPABASE_URL.replace(/\/$/, ""), PUB = E.SUPABASE_PUBLISHABLE_KEY ?? E.SUPABASE_ANON_KEY, RELAY = "http://127.0.0.1:3128", BASE = "http://localhost:3127";
const o = { auth: { persistSession: false, autoRefreshToken: false } }, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0; const check = (n, ok, d = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"}  ${n}${d !== "" ? `  (${String(d).slice(0, 220)})` : ""}`); };
let mode = "ok", hits = 0;
const relay = http.createServer(async (q, s) => {
  const body = []; for await (const c of q) body.push(c);
  if (q.url.startsWith("/auth/v1/user") && mode !== "ok") { hits++; const once = mode === "once"; if (once) mode = "ok"; s.writeHead(503, { "content-type": "application/json" }); return s.end('{"msg":"down"}'); }
  const h = { ...q.headers }; for (const k of ["host", "connection", "content-length", "accept-encoding"]) delete h[k];
  try { const r = await fetch(REAL + q.url, { method: q.method, headers: h, body: ["GET", "HEAD"].includes(q.method) ? undefined : Buffer.concat(body) }); const b = Buffer.from(await r.arrayBuffer()); const rh = Object.fromEntries([...r.headers].filter(([k]) => !["content-encoding", "content-length", "transfer-encoding", "connection"].includes(k))); s.writeHead(r.status, rh); s.end(b); } catch { s.writeHead(502); s.end(); }
}).listen(3128, "127.0.0.1");
const svc = createClient(REAL, E.SUPABASE_SECRET_KEY ?? E.SUPABASE_SERVICE_ROLE_KEY, o);
const email = `outage-${Date.now().toString(36)}@example.com`, password = "Outage-pass-41x"; let id;
const next = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-p", "3127"], { env: { ...E, SUPABASE_URL: RELAY }, stdio: "ignore" });
try {
  for (let i = 0; i < 60; i++) { try { await fetch(BASE); break; } catch { await sleep(300); } }
  const { data, error } = await svc.auth.admin.createUser({ email, password, email_confirm: true }); if (error) throw error; id = data.user.id;
  const jar = new Map(); const c = createServerClient(RELAY, PUB, { cookies: { getAll: () => [], setAll: (l) => l.forEach((x) => jar.set(x.name, x.value)) } });
  const si = await c.auth.signInWithPassword({ email, password }); if (si.error) throw si.error; await sleep(200);
  const page = async () => { const r = await fetch(`${BASE}/account/settings`, { redirect: "manual", headers: { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; ") } }); const t = await r.text(); return { status: r.status, login: r.status === 307 || /NEXT_REDIRECT[^"]*login|url=\/login/.test(t), mine: t.includes(email), cleared: (r.headers.getSetCookie?.() ?? []).some((x) => /auth-token/.test(x)) }; };
  const show = JSON.stringify; let p = await page();
  check("normal: the settings page", p.status === 200 && p.mine, show(p));
  mode = "once"; p = await page(); check("one failed check: retried, the page loads as usual", p.mine && !p.login, show(p));
  mode = "down"; hits = 0; p = await page(); check("service down: not sent to sign-in, session cookie kept, nothing private shown", hits > 0 && !p.login && !p.cleared && !p.mine, show({ ...p, hits }));
  mode = "ok"; p = await page(); check("service back: still signed in", p.status === 200 && p.mine, show(p));
  await svc.auth.admin.deleteUser(id); id = null; p = await page(); check("a deleted account is still refused", p.login && !p.mine, show(p));
} finally { if (id) await svc.auth.admin.deleteUser(id); try { execSync(`taskkill /F /T /PID ${next.pid}`, { stdio: "ignore" }); } catch {} relay.close(); }
console.log(`\n${pass}/${pass + fail} passed`); process.exit(fail ? 1 : 0);
