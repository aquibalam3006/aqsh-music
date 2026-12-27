// Signing up with an emailed code, then signing in with the password, in a real browser against the real Supabase project. No email is sent:
// a relay (:3128) answers the "send an email" calls itself, and the codes come from the admin API.
// Runs its own `next start` (:3127). Creates and deletes test users.
import http from "node:http";
import { execSync, spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";
process.loadEnvFile(".env.local");
const E = process.env, REAL = E.SUPABASE_URL.replace(/\/$/, ""), PUB = E.SUPABASE_PUBLISHABLE_KEY ?? E.SUPABASE_ANON_KEY, BASE = "http://localhost:3127";
const o = { auth: { persistSession: false, autoRefreshToken: false } }, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), run = Date.now().toString(36);
const svc = createClient(REAL, E.SUPABASE_SECRET_KEY ?? E.SUPABASE_SERVICE_ROLE_KEY, o);
let pass = 0, fail = 0; const check = (n, ok, d = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"}  ${n}${d === "" ? "" : `  (${JSON.stringify(d).slice(0, 240)})`}`); };
const codes = {}, sent = []; let keepFirst = false;
const emailOf = (t) => `otp-${t}-${run}@example.com`;
const relay = http.createServer(async (q, s) => {
  const b = []; for await (const c of q) b.push(c); const body = Buffer.concat(b), path = q.url.split("?")[0];
  const json = (st, v) => { s.writeHead(st, { "content-type": "application/json" }); s.end(JSON.stringify(v)); };
  if (path === "/auth/v1/otp") {
    sent.push(JSON.parse(body)); return json(200, {});
  }
  if (path === "/auth/v1/signup") {
    const v = JSON.parse(body); const { data, error } = await svc.auth.admin.generateLink(keepFirst ? { type: "magiclink", email: v.email } : { type: "signup", email: v.email, password: v.password, options: { data: v.data } }); if (error) return json(500, { msg: error.message });
    codes[v.email] = data.properties.email_otp; return json(200, data.user);
  }
  const h = { ...q.headers }; for (const k of ["host", "connection", "content-length", "accept-encoding"]) delete h[k];
  try { const r = await fetch(REAL + q.url, { method: q.method, headers: h, body: ["GET", "HEAD"].includes(q.method) ? undefined : body }); const x = Buffer.from(await r.arrayBuffer()); s.writeHead(r.status, Object.fromEntries([...r.headers].filter(([k]) => !["content-encoding", "content-length", "transfer-encoding", "connection"].includes(k)))); s.end(x); } catch { s.writeHead(502); s.end(); }
}).listen(3128, "127.0.0.1");
const next = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-p", "3127"], { env: { ...E, SUPABASE_URL: "http://127.0.0.1:3128" }, stdio: "ignore" });
const port = 9800 + Math.floor(Math.random() * 90);
const edge = spawn("C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), "otp-"))}`, "--no-first-run", "about:blank"], { stdio: "ignore" });
try {
  let t; for (let i = 0; i < 80 && !t; i++) { await sleep(200); try { t = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((x) => x.type === "page"); } catch {} }
  for (let i = 0; i < 60; i++) { try { await fetch(BASE); break; } catch { await sleep(300); } }
  const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise((r) => ws.addEventListener("open", r)); let id = 0; const wait = new Map();
  ws.addEventListener("message", (e) => { const m = JSON.parse(e.data); wait.get(m.id)?.(m.result ?? {}); wait.delete(m.id); });
  const send = (method, params = {}) => new Promise((res) => { wait.set(++id, res); ws.send(JSON.stringify({ id, method, params })); });
  const ev = async (fn, ...a) => (await send("Runtime.evaluate", { expression: `(${fn})(...${JSON.stringify(a)})`, returnByValue: true, awaitPromise: true })).result?.value;
  const until = async (fn, a, ms = 15000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) { const v = await ev(fn, a); if (v) return v; } return null; };
  const press = (text) => until((x) => { const b = [...document.querySelectorAll("main button")].find((e) => e.textContent.trim() === x && !e.disabled && Object.keys(e).some((k) => k.startsWith("__reactProps"))); b?.click(); return !!b; }, text);
  const fill = (v) => until((o2) => { const all = Object.keys(o2).map((n) => document.querySelector(`main form input[name="${n}"]:not([type=hidden])`)); if (all.some((e) => !e)) return false; all.forEach((e, i) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(e, Object.values(o2)[i]); e.dispatchEvent(new Event("input", { bubbles: true })); }); return true; }, v);
  const go = async (p) => { await send("Page.navigate", { url: BASE + p }); await sleep(600); await until(() => document.readyState === "complete"); };
  const at = (p) => until((x) => location.pathname === x, p), err = (re) => until((r) => [...document.querySelectorAll(".field-error, .account-msg")].map((e) => e.textContent).find((x) => new RegExp(r, "i").test(x)), re);
  const signOut = () => send("Network.clearBrowserCookies"), mail = () => until(() => document.querySelector("[data-email]")?.textContent);
  const codeField = () => until(() => !!document.querySelector("input[name=code]")), typeCode = async (c, button = "Confirm") => { await fill({ code: c }); await press(button); };
  const login = async (email, password) => { await signOut(); await go("/login"); await fill({ email, password }); await press("Sign in"); };
  const profile = async (email) => { const u = (await svc.auth.admin.listUsers({ perPage: 1000 })).data.users.find((x) => x.email === email); return u && (await svc.from("profiles").select("username, display_name").eq("id", u.id).single()).data; };
  const pwWorks = async (email, password) => !(await createClient(REAL, PUB, o).auth.signInWithPassword({ email, password })).error;
  await send("Page.enable"); await send("Network.enable");
  const A = { displayName: "Asha R", username: `Asha_${run}`, email: emailOf("new"), password: "Signup-pass-2041", confirm: "Signup-pass-2041" };

  await go("/signup"); await fill({ email: A.email, password: A.password, confirm: A.password }); await press("Create account");
  check("sign-up: name and username are required", !!(await err("Enter your name")) && !!(await err("Choose a username")));
  await fill({ ...A, username: "a b" }); await press("Create account"); check("a username with a space is refused", !!(await err("at least 3|only letters")));
  await fill(A); await press("Create account"); check("a code is asked for", !!(await codeField()));
  check("the code field is ready for phone autofill", await ev(() => { const i = document.querySelector("input[name=code]"); return i.autocomplete === "one-time-code" && i.inputMode === "numeric"; }));
  await typeCode("12ab"); check("letters are refused", !!(await err("only digits")));
  await typeCode("0".repeat(codes[A.email].length)); check("a wrong code is refused, still signed out", !!(await err("wrong or has expired")) && (await ev(() => location.pathname)) === "/signup");
  const first = codes[A.email]; await typeCode(`${first.slice(0, 3)} ${first.slice(3)}`);
  check("the right code (typed with a space) finishes the account", !!(await at("/account")) && !!(await until(() => /Welcome to AQSH/.test(document.querySelector("main").innerText))));
  const pa = await profile(A.email); check("the profile shows the name and username they chose", pa?.username === A.username.toLowerCase() && pa.display_name === "Asha R" && (await until((n) => document.querySelector("h1")?.innerText.includes("Asha R") && document.querySelector("[data-username]")?.innerText.includes(n), A.username.toLowerCase())), pa);
  const again = await createClient(REAL, PUB, o).auth.verifyOtp({ email: A.email, token: first, type: "email" }); check("a used code doesn't work again", !!again.error, again.error?.code);

  await signOut(); await go("/login"); check("sign-in asks for email and password only, no code", await until(() => !!document.querySelector("input[name=password]") && !document.querySelector("input[name=code]") && !/code/i.test(document.querySelector("main").innerText)));
  await login(A.email, A.password); check("signs in with the password", !!(await at("/account"))); await go("/account/settings"); check("still signed in after a reload", (await mail()) === A.email);

  await signOut(); await go("/signup"); await fill({ ...A, email: emailOf("other") }); await press("Create account"); check("a username somebody has is refused", !!(await err("username is taken")));

  // Signed up, left without the code, and came back to sign in.
  const B2 = { displayName: "Bela", username: `bela_${run}`, email: emailOf("later"), password: "Later-pass-2041", confirm: "Later-pass-2041" };
  await go("/signup"); await fill(B2); await press("Create account"); await codeField();
  await login(B2.email, B2.password); check("not confirmed yet: signing in asks for the code", !!(await codeField()), await ev(() => location.pathname + " " + document.querySelector("main").innerText.slice(0, 200))); await typeCode(codes[B2.email]);
  const inB = !!(await at("/account")), pb = await profile(B2.email); check("…which finishes the account, username included", inB && pb?.username === B2.username, pb);

  // Someone signed up with an address that isn't theirs; the owner then creates the account.
  const V = { displayName: "Owner", username: `owner_${run}`, email: emailOf("victim"), password: "Owners-pass-2041", confirm: "Owners-pass-2041" }, theirs = "Somebody-elses-41";
  const g = await svc.auth.admin.generateLink({ type: "signup", email: V.email, password: theirs, options: { data: { username: `thief_${run}` } } }); if (g.error) throw g.error; keepFirst = true;
  await signOut(); await go("/signup"); await fill(V); await press("Create account"); await codeField(); await typeCode(codes[V.email]); await at("/account");
  const pv = await profile(V.email); check("the owner's password and username count, not the earlier person's", (await pwWorks(V.email, V.password)) && !(await pwWorks(V.email, theirs)) && pv?.username === V.username, pv);
  check("no sign-in code emails are requested any more", sent.length === 0, sent.length);
  await send("Browser.close");
} catch (e) { check("ran to completion", false, String(e.stack)); } finally {
  edge.kill(); const { data } = await svc.auth.admin.listUsers({ perPage: 1000 }); for (const u of data.users.filter((x) => x.email?.startsWith("otp-") && x.email.endsWith(`-${run}@example.com`))) await svc.auth.admin.deleteUser(u.id);
  try { execSync(`taskkill /F /T /PID ${next.pid}`, { stdio: "ignore" }); } catch {} relay.close();
}
console.log(`\n${pass}/${pass + fail} passed`); process.exit(fail ? 1 : 0);
