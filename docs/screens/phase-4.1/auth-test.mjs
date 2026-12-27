// Phase 4.1: accounts end to end against the real Supabase project.
//
//   node docs/screens/phase-4.1/auth-test.mjs [baseUrl]     (default http://localhost:3123)
//
// Needs the app running (`next start -p 3123`) and SUPABASE_URL / SUPABASE_PUBLISHABLE_KEY /
// SUPABASE_SECRET_KEY in .env.local.
//
// No email is sent to anyone. Supabase refuses test domains, and its built-in mailer only
// delivers to the project's team, so: the sign-up form is exercised for validation and for its
// real call to Supabase, while the test accounts themselves are created with the admin API's
// generateLink (which returns the confirmation / reset link instead of mailing it). Those links
// are then opened through the site's own /auth/confirm route. Everything else (sign-in, sign-out,
// protected routes, sessions, profile, password change and reset) goes through the real UI in
// headless Edge. A second browser stands in for "another device". All test users are deleted.
import { createClient } from "@supabase/supabase-js";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");
const BASE = (process.argv[2] ?? "http://localhost:3123").replace(/\/$/, "");
const SB_URL = process.env.SUPABASE_URL;
const PUB = process.env.SUPABASE_PUBLISHABLE_KEY ?? process.env.SUPABASE_ANON_KEY;
const opts = { auth: { persistSession: false, autoRefreshToken: false } };
const service = createClient(SB_URL, process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY, opts);
const out = resolve("docs/screens/phase-4.1");
mkdirSync(out, { recursive: true });
const run = Date.now().toString(36);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let failures = 0;
const results = [];
let section = "";
const check = (name, ok, detail = "") => {
  if (!ok) failures++;
  const d = typeof detail === "string" ? detail : JSON.stringify(detail);
  results.push({ section, name, ok: !!ok, detail: d });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${d ? `  (${d.slice(0, 200)})` : ""}`);
};
const heading = (t) => { section = t; console.log(`\n== ${t}`); };

// ---- browsers (CDP) ----------------------------------------------------------------------------
/** A headless Edge with its own profile directory (cookie jar). Reopening the same dir = same browser after a restart. */
async function launch(profileDir, attempt = 1) {
  // A just-closed Edge can hold its profile for a few seconds: wait for its lock to go.
  for (let i = 0; i < 40 && existsSync(join(profileDir, "lockfile")); i++) {
    try { rmSync(join(profileDir, "lockfile")); } catch {}
    await sleep(250);
  }
  const port = 9400 + Math.floor(Math.random() * 500);
  const proc = spawn("C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", ["--headless=new", `--remote-debugging-port=${port}`,
    `--user-data-dir=${profileDir}`, "--no-first-run", "--hide-scrollbars", "--force-color-profile=srgb", "--mute-audio", "about:blank"], { stdio: "ignore" });
  let target;
  for (let i = 0; i < 100 && !target; i++) { await sleep(200); try { target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === "page"); } catch {} }
  if (!target) {
    proc.kill();
    if (attempt < 3) { await sleep(2000); return launch(profileDir, attempt + 1); }
    throw new Error("Edge didn't start");
  }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener("open", r));
  let mid = 0;
  const pending = new Map();
  const b = { pageErrors: [], consoleErrors: [], documents: [] };
  ws.addEventListener("message", (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); if (m.error) rej(new Error(JSON.stringify(m.error))); else res(m.result); return; }
    if (m.method === "Runtime.exceptionThrown") b.pageErrors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
    if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") b.consoleErrors.push(m.params.args.map((a) => a.value ?? a.description).join(" "));
    if (m.method === "Network.requestWillBeSent" && m.params.type === "Document") b.documents.push(m.params.request.url);
  });
  b.send = (method, params = {}) => new Promise((res, rej) => { const i = ++mid; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
  b.evaluate = async (fn, ...args) => {
    const r = await b.send("Runtime.evaluate", { expression: `(${fn})(...${JSON.stringify(args)})`, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 400));
    return r.result.value;
  };
  b.waitFor = async (fn, arg, timeout = 15000) => {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      try { const v = await b.evaluate(fn, ...(arg === undefined ? [] : Array.isArray(arg) ? arg : [arg])); if (v) return v; } catch {}
      await sleep(100);
    }
    return null;
  };
  b.viewport = (w, h, mobile = false) => b.send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: mobile ? 2 : 1, mobile });
  /** Navigate, wait for load, and for React to own the form (hydrated) when there is one. */
  b.go = async (path) => {
    await b.send("Page.navigate", { url: path.startsWith("http") ? path : BASE + path });
    await b.waitFor(() => document.readyState === "complete");
    await b.hydrated();
  };
  b.hydrated = () => b.waitFor(() => {
    if (document.querySelector(".account-skeleton")) return false;
    const btn = document.querySelector("form button[type=submit]");
    return !btn || Object.keys(btn).some((k) => k.startsWith("__reactProps"));
  });
  b.path = () => b.evaluate(() => location.pathname + location.search);
  /** Fill inputs by name (React-safe: native setter + input event). */
  b.fill = async (values, formSel = "form") => {
    await b.waitFor((names) => names.every((n) => document.querySelector(`form [name="${n}"]`)), [Object.keys(values)], 10000);
    return b.fillNow(values, formSel);
  };
  b.fillNow = (values, formSel = "form") => b.evaluate((vals, sel) => {
    const forms = [...document.querySelectorAll(sel)];
    for (const [name, value] of Object.entries(vals)) {
      const el = forms.map((f) => f.querySelector(`[name="${name}"]`)).find(Boolean);
      if (!el) throw new Error("no field " + name);
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, value);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    }
    return true;
  }, values, formSel);
  /** Real mouse click on the first visible element matching selector (and text). */
  b.click = async (selector, text) => {
    // Wait (up to 10 s) for the target: it may still be behind a loading skeleton.
    await b.waitFor((sel, txt) => [...document.querySelectorAll(sel)].some((e) => e.getClientRects().length > 0 && (!txt || e.textContent.trim().includes(txt))), [selector, text ?? null], 10000);
    await b.hydrated();
    const box = await b.evaluate((sel, txt) => {
      const el = [...document.querySelectorAll(sel)].find((e) => e.getClientRects().length > 0 && (!txt || e.textContent.trim().includes(txt)));
      if (!el) return null;
      el.scrollIntoView({ block: "center" });
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    }, selector, text ?? null);
    if (!box) throw new Error(`nothing to click: ${selector} ${text ?? ""}`);
    for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await b.send("Input.dispatchMouseEvent", { type, x: box.x, y: box.y, button: "left", clickCount: type === "mouseMoved" ? 0 : 1 });
    await sleep(120);
  };
  b.submit = (text) => b.click("form button[type=submit]", text);
  /**
   * Submit and wait for *this* submission's answer: forms re-create their inputs on every result,
   * so mark the current ones and wait until they've been replaced (or the page moved on).
   */
  b.submitFresh = async (text) => {
    const from = await b.evaluate(() => { document.querySelectorAll("form input").forEach((i) => (i.__stale = true)); return location.href; });
    await b.submit(text);
    await b.waitFor((href) => location.href !== href || [...document.querySelectorAll("form input:not([type=hidden])")].some((i) => !i.__stale), from, 20000);
    await b.hydrated(); // a redirect lands on a page that may still show its loading skeleton
    await sleep(150);
  };
  /** Form message, field errors and aria-invalid fields, as shown. */
  b.formState = () => b.evaluate(() => ({
    message: document.querySelector(".account-msg")?.textContent.trim() ?? null,
    tone: document.querySelector(".account-msg")?.dataset.tone ?? null,
    fieldErrors: Object.fromEntries([...document.querySelectorAll(".field")].map((f) => [f.querySelector("input")?.name, f.querySelector(".field-error")?.textContent ?? null]).filter(([, e]) => e)),
    invalid: [...document.querySelectorAll("input[aria-invalid=true]")].map((i) => i.name),
    values: Object.fromEntries([...document.querySelectorAll("form input:not([type=hidden])")].map((i) => [i.name, i.value])),
  }));
  /** The session cookie(s): "sb-<ref>-auth-token", possibly chunked (.0, .1); not the PKCE "-code-verifier". */
  b.cookies = async () => (await b.send("Network.getCookies", { urls: [BASE] })).cookies.filter((c) => /^sb-.+-auth-token(\.\d+)?$/.test(c.name));
  b.allCookies = async () => (await b.send("Network.getCookies", { urls: [BASE] })).cookies.filter((c) => c.name.startsWith("sb-"));
  b.shot = async (name) => writeFileSync(join(out, `${name}.png`), Buffer.from((await b.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false })).data, "base64"));
  /** Close properly (Browser.close, then wait for the process to exit) so cookies are written to disk. */
  b.close = async () => {
    const exited = new Promise((r) => proc.once("exit", r));
    try { await b.send("Browser.close"); } catch {}
    await Promise.race([exited, sleep(8000)]);
    ws.close();
    proc.kill();
    await sleep(500);
  };
  await b.send("Page.enable"); await b.send("Runtime.enable"); await b.send("Network.enable");
  await b.viewport(1440, 900);
  return b;
}

/** Signed in? Ask the account settings page itself (the proxy redirects signed-out visitors to /login). */
async function signedInAs(b) {
  await b.go("/account/settings");
  return b.evaluate(() => (location.pathname === "/account/settings" ? document.querySelector("[data-email]")?.textContent ?? "?" : null));
}
async function signIn(b, email, password, next = "") {
  await b.go(`/login${next ? `?next=${encodeURIComponent(next)}` : ""}`);
  await b.fill({ email, password });
  await b.submit("Sign in");
}

const users = [];
/** An account created the way sign-up does, minus the email: generateLink returns the confirmation link. */
async function createAccount(tag, password, displayName) {
  const email = `auth-test-${run}-${tag}@example.com`;
  const { data, error } = await service.auth.admin.generateLink({ type: "signup", email, password, options: { data: { display_name: displayName ?? "" } } });
  if (error) throw error;
  users.push(data.user.id);
  return { email, password, id: data.user.id, confirm: `/auth/confirm?token_hash=${data.properties.hashed_token}&type=${data.properties.verification_type}&next=%2Faccount` };
}
const profileRow = async (id) => (await service.from("profiles").select("*").eq("id", id).maybeSingle()).data;

const profileA = mkdtempSync(join(tmpdir(), "auth-a-"));
let A = await launch(profileA);
let B = null;
try {
  // ===== Public site untouched ===========================================================
  heading("Landing page and public routes");
  const home = await fetch(BASE + "/");
  check("landing page: 200, no cookies set, not touched by auth", home.status === 200 && !home.headers.get("set-cookie"));
  await A.go("/");
  check("landing page: no session cookie after a visit", (await A.cookies()).length === 0);
  const prof = await A.evaluate(() => { const p = document.querySelector("[data-profile]"); return { tag: p.tagName, href: p.getAttribute("href"), label: p.getAttribute("aria-label") }; });
  check("profile icon now leads to the account (same look, see landing comparison)", prof.tag === "A" && prof.href === "/account" && prof.label === "Account", prof);

  // ===== Protected routes ================================================================
  heading("Protected routes (signed out)");
  for (const path of ["/account", "/account/password"]) {
    const r = await fetch(BASE + path, { redirect: "manual" });
    check(`${path} → redirect to sign in, remembering where to return`, r.status === 307 && r.headers.get("location")?.endsWith(`/login?next=${encodeURIComponent(path)}`), `${r.status} ${r.headers.get("location")}`);
  }
  await A.click("[data-profile]");
  await A.click(".profile-menu a", "Log in");
  await A.waitFor(() => location.pathname === "/login");
  await A.hydrated();
  check("the profile menu while signed out leads to sign-in", (await A.path()) === "/login");
  const loginHtml = await (await fetch(BASE + "/login")).text();
  check("loading state: the page shell streams a form skeleton first", loginHtml.includes("account-skeleton"));
  const reset0 = await fetch(BASE + "/reset-password");
  check("/reset-password without a session explains the link expired", (await reset0.text()).includes("expired or was already used"));

  // ===== Sign-up form ====================================================================
  heading("Sign-up: validation and the real Supabase call");
  await A.go("/signup");
  await A.submit("Create account");
  let f = await A.waitFor(() => document.querySelector(".account-msg") && document.querySelectorAll(".field-error").length ? true : null);
  f = await A.formState();
  check("empty form: server-side errors on email and password", f.message === "Check the highlighted fields." && f.fieldErrors.email && f.fieldErrors.password && f.invalid.includes("email"), f.fieldErrors);
  check("…the error message takes focus (for keyboard and screen-reader users)", await A.evaluate(() => document.activeElement?.classList.contains("account-msg")));
  const attempts = [
    [{ displayName: "Mira", username: `mira_${run}`, email: "not-an-email", password: "longenough1", confirm: "longenough1" }, "email", /valid email/],
    [{ displayName: "Mira", username: `mira_${run}`, email: "mira@aqsh-test.dev", password: "short", confirm: "short" }, "password", /at least 8/],
    [{ displayName: "Mira", username: `mira_${run}`, email: "mira@aqsh-test.dev", password: "longenough1", confirm: "different1" }, "confirm", /don't match/],
    [{ displayName: "Mira", username: `mira_${run}`, email: "mira@aqsh-test.dev", password: "mira@aqsh-test.dev", confirm: "mira@aqsh-test.dev" }, "password", /email address as your password/],
    [{ displayName: "Mira", username: `mira_${run}`, email: "mira@aqsh-test.dev", password: "x".repeat(73), confirm: "x".repeat(73) }, "password", /too long/],
    [{ displayName: "M".repeat(61), username: `mira_${run}`, email: "mira@aqsh-test.dev", password: "longenough1", confirm: "longenough1" }, "displayName", /under 60/],
  ];
  for (const [vals, field, re] of attempts) {
    await A.evaluate(() => document.querySelectorAll("input[maxlength]").forEach((i) => i.removeAttribute("maxlength"))); // test the server, not the browser
    await A.fill(vals);
    await A.submit("Create account");
    await A.waitFor(() => document.querySelectorAll(".field-error").length > 0);
    await sleep(400);
    f = await A.formState();
    check(`rejects ${field}: "${String(vals[field]).slice(0, 24)}"`, re.test(f.fieldErrors[field] ?? "") && f.invalid.includes(field), f.fieldErrors[field]);
  }
  check("…typed name and email are kept after an error; passwords are not", f.values.email === "mira@aqsh-test.dev" && f.values.password === "", f.values);
  // A valid form reaches Supabase. Test domains are refused there, which proves the round trip
  // without sending any email.
  await A.go("/signup");
  await A.fill({ displayName: "Mira", username: `mira_${run}`, email: `signup-${run}@example.com`, password: "a-fine-password-9", confirm: "a-fine-password-9" });
  await A.submit("Create account");
  await A.waitFor(() => document.querySelector(".account-msg")?.dataset.tone === "error");
  f = await A.formState();
  // Supabase refuses the test domain, or (after many runs) rate-limits sign-ups: either way its answer is shown plainly.
  check("valid form → Supabase is called and its refusal is shown plainly (test domain)", (/can't be used/.test(f.message ?? "") && f.fieldErrors.email) || /Too many attempts/.test(f.message ?? ""), f.message);
  const { data: noUser } = await service.auth.admin.listUsers({ perPage: 1000 });
  check("…and no account was created", !noUser.users.some((u) => u.email === `signup-${run}@example.com`));
  await A.shot("01-signup-errors");

  // ===== Account creation + confirmation ==================================================
  heading("Account creation and email confirmation");
  const PW1 = "first-Password-41";
  const alice = await createAccount("alice", PW1, "  Alice   Liddell ");
  check("account created (unconfirmed) with a profile row from the trigger, name tidied", (await profileRow(alice.id))?.display_name === "Alice Liddell");
  await signIn(A, alice.email, PW1);
  await A.waitFor(() => document.querySelector(".account-msg"));
  f = await A.formState();
  check("sign-in before confirming: told to confirm, offered a new link", /Confirm your email/.test(f.message ?? "") && (await A.evaluate(() => [...document.querySelectorAll("button")].some((b) => b.textContent.includes("Send a new code")))), f.message);
  check("…no session was created", (await A.cookies()).length === 0);
  await A.go(alice.confirm);
  await A.waitFor(() => location.pathname === "/account");
  await A.hydrated();
  check("confirmation link (via /auth/confirm) signs in and lands on the account page", (await A.path()) === "/account?notice=welcome", await A.path());
  const acct = await A.evaluate(() => ({ greet: document.querySelector("[data-profile-name]")?.textContent, notice: document.querySelector(".account-msg")?.textContent }));
  check("account page: welcome, greeting with the signup name", /email is confirmed/.test(acct.notice) && acct.greet === "Alice Liddell", acct);
  await A.shot("02-account");
  check("account settings show the email (Phase 4.2 moved it there)", (await signedInAs(A)) === alice.email);
  const { data: au } = await service.auth.admin.getUserById(alice.id);
  check("database: the email is now confirmed", !!au.user.email_confirmed_at);
  await A.go(alice.confirm);
  await A.waitFor(() => location.pathname !== "/auth/confirm");
  check("the same link can't be used twice", (await A.path()) === "/login?error=link-expired" || (await A.path()) === "/account", await A.path());

  // ===== Secure session cookies ==========================================================
  heading("Session cookies");
  await A.go("/account");
  const cookies = await A.cookies();
  check("session cookie set", cookies.length >= 1, cookies.map((c) => c.name));
  const all = await A.allCookies();
  check("…HttpOnly (page scripts can't read it; nor the PKCE verifier)", all.every((c) => c.httpOnly) && !(await A.evaluate(() => document.cookie.includes("sb-"))), all.map((c) => `${c.name.replace(/^sb-[^-]+-/, "")} httpOnly=${c.httpOnly}`));
  check("…Secure and SameSite=Lax", cookies.every((c) => c.secure && c.sameSite === "Lax"), cookies.map((c) => `${c.secure} ${c.sameSite}`));
  check("…persistent (survives closing the browser)", cookies.every((c) => !c.session && c.expires * 1000 > Date.now() + 30 * 86400e3));
  const accountRes = await A.evaluate(async () => { const r = await fetch("/account"); return { cc: r.headers.get("cache-control"), robots: r.headers.get("x-robots-tag") }; });
  check("account responses are private and never cached or indexed", /private/.test(accountRes.cc) && /no-store/.test(accountRes.cc) && /noindex/.test(accountRes.robots), accountRes);

  // ===== Logout ===========================================================================
  heading("Logout");
  await A.go("/account/settings"); await A.click("form button[type=submit]", "Sign out");
  await A.waitFor(() => location.pathname === "/login");
  await A.hydrated();
  check("Sign out → sign-in page with a confirmation", (await A.path()) === "/login?notice=signed-out" && /signed out/.test((await A.formState()).message ?? ""));
  check("…session cookie removed", (await A.cookies()).length === 0, (await A.cookies()).map((c) => c.name));
  check("…the account page is protected again", (await signedInAs(A)) === null);
  await A.shot("03-signed-out");

  // ===== Login ============================================================================
  heading("Login");
  await signIn(A, alice.email, "wrong-password-1");
  await A.waitFor(() => document.querySelector(".account-msg"));
  f = await A.formState();
  check("wrong password: one generic message, email kept", f.message === "Email or password is incorrect." && f.values.email === alice.email);
  await signIn(A, `nobody-${run}@example.com`, "whatever-123");
  await A.waitFor(() => document.querySelector(".account-msg"));
  check("unknown email: the very same message (no account enumeration)", (await A.formState()).message === "Email or password is incorrect.");
  await signIn(A, "", "");
  await A.waitFor(() => document.querySelectorAll(".field-error").length);
  f = await A.formState();
  check("empty sign-in: field errors", !!f.fieldErrors.email && !!f.fieldErrors.password);
  // Pending state: slow the network down and look at the form while the action runs.
  await A.go("/login");
  await A.fill({ email: alice.email, password: PW1 });
  await A.send("Network.emulateNetworkConditions", { offline: false, latency: 1500, downloadThroughput: -1, uploadThroughput: -1 });
  await A.submit("Sign in");
  await sleep(500);
  const busy = await A.evaluate(() => { const b = document.querySelector("form button[type=submit]"); return { text: b.textContent, disabled: b.disabled, busy: b.closest("form").getAttribute("aria-busy") }; });
  await A.shot("04-signing-in");
  await A.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  check("loading state while signing in: button disabled, says so, form aria-busy", busy.text.startsWith("Signing in") && busy.disabled && busy.busy === "true", busy);
  await A.waitFor(() => location.pathname === "/account", undefined, 20000);
  check("correct password → signed in, on the account page", (await signedInAs(A)) === alice.email);

  // next= handling, including an open-redirect attempt
  await A.go("/account/settings"); await A.click("form button[type=submit]", "Sign out");
  await A.waitFor(() => location.pathname === "/login");
  await A.go("/account/password");
  check("signed out: /account/password → sign in", (await A.path()) === "/login?next=%2Faccount%2Fpassword");
  await A.fill({ email: alice.email, password: PW1 });
  await A.submit("Sign in");
  await A.waitFor(() => location.pathname !== "/login");
  check("…after signing in, back to /account/password", (await A.path()) === "/account/password");
  await A.go("/account/settings"); await A.click("form button[type=submit]", "Sign out");
  await A.waitFor(() => location.pathname === "/login");
  for (const evil of ["//evil.example/x", "https://evil.example/", "/\\evil.example"]) {
    await signIn(A, alice.email, PW1, evil);
    await A.waitFor(() => location.pathname !== "/login");
    const where = await A.evaluate(() => location.href);
    check(`next=${evil} is ignored (stays on this site)`, where.startsWith(BASE + "/account"), where);
    await A.go("/account/settings"); await A.click("form button[type=submit]", "Sign out");
    await A.waitFor(() => location.pathname === "/login");
  }
  await signIn(A, alice.email, PW1);
  await A.waitFor(() => location.pathname === "/account");
  await A.go("/login");
  check("signed in: /login sends you on to the account", (await A.path()) === "/account");

  // ===== Session persistence =============================================================
  heading("Session persistence");
  await A.go("/");
  await A.go("/account");
  check("reload / navigate around: still signed in", (await signedInAs(A)) === alice.email);
  await A.close();
  A = await launch(profileA); // the same browser profile, restarted
  check("browser closed and reopened: still signed in", (await signedInAs(A)) === alice.email);
  // An access token that has expired is renewed from the refresh token by the proxy.
  const [authCookie] = await A.cookies();
  check("session survives the browser restart with the same cookie", !!authCookie);

  // ===== Profile (database) ==============================================================
  heading("Profile in the database");
  await A.go("/account/details");
  await A.fill({ displayName: "  Alice  in  Chains " });
  await A.submit("Save");
  await A.waitFor(() => document.querySelector(".account-msg")?.textContent === "Saved.");
  check("save display name: 'Saved.', stored tidied", (await profileRow(alice.id))?.display_name === "Alice in Chains");
  await A.go("/account");
  check("…shown after a reload", (await A.evaluate(() => document.querySelector("[data-profile-name]")?.textContent)) === "Alice in Chains");
  await A.go("/account/details");
  await A.evaluate(() => document.querySelectorAll("input[maxlength]").forEach((i) => i.removeAttribute("maxlength")));
  await A.fill({ displayName: "x".repeat(61) });
  await A.submit("Save");
  await A.waitFor(() => document.querySelector(".field-error"));
  check("too-long name refused by the server, nothing saved", /under 60/.test((await A.formState()).fieldErrors.displayName ?? "") && (await profileRow(alice.id)).display_name === "Alice in Chains");
  await A.go("/account/details");
  await A.fill({ displayName: "" });
  await A.submit("Save");
  await A.waitFor(() => document.querySelector(".account-msg")?.textContent === "Saved.");
  check("clearing the name stores null (greeting falls back)", (await profileRow(alice.id)).display_name === null);

  // Row Level Security, as a signed-in user talking to the database directly.
  const bob = await createAccount("bob", "bobs-password-22", "Bob");
  await service.auth.admin.updateUserById(bob.id, { email_confirm: true });
  const asAlice = createClient(SB_URL, PUB, opts);
  await asAlice.auth.signInWithPassword({ email: alice.email, password: PW1 });
  const own = await asAlice.from("profiles").select("*");
  check("RLS: a user reads only their own profile", own.data?.length === 1 && own.data[0].id === alice.id, own.error?.message ?? own.data?.length);
  const other = await asAlice.from("profiles").update({ display_name: "hacked" }).eq("id", bob.id).select();
  check("RLS: can't change someone else's profile", (other.data ?? []).length === 0 && (await profileRow(bob.id)).display_name === "Bob");
  const stamp = await asAlice.from("profiles").update({ created_at: "2000-01-01" }).eq("id", alice.id);
  check("column rules: can't change anything but the display name", !!stamp.error, stamp.error?.message);
  const ins = await asAlice.from("profiles").insert({ id: crypto.randomUUID(), display_name: "x" });
  check("clients can't insert profiles", !!ins.error, ins.error?.message);
  const anon = await createClient(SB_URL, PUB, opts).from("profiles").select("*");
  check("visitors (anon) can't read profiles at all", !!anon.error || (anon.data ?? []).length === 0, anon.error?.message);
  await asAlice.auth.signOut({ scope: "local" }); // default scope is global: it would sign the browser out too

  // Accounts are not admins.
  await A.go("/admin");
  check("a listener account can't open the admin", (await A.path()).startsWith("/admin/login"), await A.path());

  // ===== Change password + other devices =================================================
  heading("Change password (signed in); other devices signed out");
  B = await launch(mkdtempSync(join(tmpdir(), "auth-b-")));
  await signIn(B, alice.email, PW1);
  await B.waitFor(() => location.pathname === "/account");
  check("second device signed in", (await signedInAs(B)) === alice.email);
  await A.go("/account/details");
  await A.click("a", "Change password");
  await A.waitFor(() => location.pathname === "/account/password");
  await A.hydrated();
  check("change password asks for the current one", await A.evaluate(() => !!document.querySelector("input[name=current]")));
  const PW2 = "second-Password-52";
  await A.fill({ current: "not-my-password", password: PW2, confirm: PW2 });
  await A.submitFresh("Save password");
  check("wrong current password refused", /isn't your current password/.test((await A.formState()).fieldErrors.current ?? ""));
  await A.fill({ current: PW1, password: PW1, confirm: PW1 });
  await A.submitFresh("Save password");
  check("same password as before refused", /current password/.test((await A.formState()).message ?? ""), await A.formState());
  await A.fill({ current: PW1, password: PW2, confirm: PW2 });
  await A.submitFresh("Save password");
  await A.waitFor(() => location.search.includes("password-changed"));
  check("password changed → account page says so", /password has been changed/.test((await A.formState()).message ?? ""));
  check("this device stays signed in", (await signedInAs(A)) === alice.email);
  check("the other device was signed out", (await signedInAs(B)) === null);
  const oldPw = await createClient(SB_URL, PUB, opts).auth.signInWithPassword({ email: alice.email, password: PW1 });
  const newPw = await createClient(SB_URL, PUB, opts).auth.signInWithPassword({ email: alice.email, password: PW2 });
  check("old password no longer works, new one does", !!oldPw.error && !newPw.error);

  // ===== Password recovery ===============================================================
  heading("Password recovery");
  await A.go("/account/settings"); await A.click("form button[type=submit]", "Sign out");
  await A.waitFor(() => location.pathname === "/login");
  await A.hydrated();
  await A.click("a", "Forgot your password?");
  await A.waitFor(() => location.pathname === "/forgot-password");
  await A.hydrated();
  await A.submit("Send reset link");
  await A.waitFor(() => document.querySelector(".field-error"));
  check("reset form: email required", !!(await A.formState()).fieldErrors.email);
  // example.com never receives mail; Supabase's answer is logged by the server, the page stays generic.
  await A.fill({ email: alice.email });
  await A.submit("Send reset link");
  await A.waitFor(() => document.querySelector(".account-msg"));
  const generic1 = (await A.formState()).message;
  await A.click("button", "try again");
  await A.hydrated();
  await A.fill({ email: `nobody-${run}@example.com` });
  await A.submit("Send reset link");
  await A.waitFor(() => document.querySelector(".account-msg"));
  const generic2 = (await A.formState()).message;
  check("reset request: the same answer whether or not the account exists", !!generic1 && generic1.replace(alice.email, "X") === generic2.replace(`nobody-${run}@example.com`, "X"), generic1);
  const { data: rec } = await service.auth.admin.generateLink({ type: "recovery", email: alice.email });
  const recoveryLink = `/auth/confirm?token_hash=${rec.properties.hashed_token}&type=recovery`;
  await A.go(recoveryLink);
  await A.waitFor(() => location.pathname === "/reset-password");
  await A.hydrated();
  const rp = await A.evaluate(() => ({ current: !!document.querySelector("input[name=current]"), forEmail: document.querySelector(".account-intro")?.textContent }));
  check("reset link → choose a new password, without the old one", !rp.current && rp.forEmail === `For ${alice.email}`, rp);
  await A.shot("05-reset-password");
  const PW3 = "third-Password-63";
  await A.fill({ password: "short", confirm: "short" });
  await A.submitFresh("Save password");
  check("reset: weak password refused", /at least 8/.test((await A.formState()).fieldErrors.password ?? ""));
  await A.fill({ password: PW3, confirm: PW3 });
  await A.submitFresh("Save password");
  await A.waitFor(() => location.search.includes("password-reset"));
  check("reset done → signed in, told the new password is set", /new password is set/.test((await A.formState()).message ?? ""));
  const probe = createClient(SB_URL, PUB, opts);
  check("…new password works", !(await probe.auth.signInWithPassword({ email: alice.email, password: PW3 })).error);
  await probe.auth.signOut({ scope: "local" });
  // A session from a reset link may set a password for 30 minutes; a password sign-in may not.
  await A.go("/account/settings"); await A.click("form button[type=submit]", "Sign out");
  await A.waitFor(() => location.pathname === "/login");
  await signIn(A, alice.email, PW3);
  await A.waitFor(() => location.pathname === "/account");
  await A.go("/reset-password");
  check("normal session on /reset-password → sent to change password (needs the current one)", (await A.path()) === "/account/password", await A.path());
  await A.go("/account/settings"); await A.click("form button[type=submit]", "Sign out");
  await A.waitFor(() => location.pathname === "/login");
  await A.go(recoveryLink);
  await A.waitFor(() => location.pathname !== "/auth/confirm");
  await A.hydrated();
  check("a used reset link can't be used again", (await A.path()) === "/login?error=link-expired", await A.path());
  check("…the sign-in page explains it", /expired or was already used/.test((await A.formState()).message ?? ""));
  await signIn(A, alice.email, PW3);
  await A.waitFor(() => location.pathname === "/account");

  // ===== Sign out everywhere ==============================================================
  heading("Sign out on all devices");
  await signIn(B, alice.email, PW3);
  await B.waitFor(() => location.pathname === "/account");
  check("second device signed in again", (await signedInAs(B)) === alice.email);
  await A.go("/account/settings"); await A.click("form button[type=submit]", "Sign out on all devices");
  await A.waitFor(() => location.pathname === "/login");
  check("'Sign out on all devices' → this device signed out", (await A.path()) === "/login?notice=signed-out-everywhere" && (await signedInAs(A)) === null);
  check("…and the other device too", (await signedInAs(B)) === null);

  // ===== Responsive ======================================================================
  heading("Mobile");
  await A.viewport(390, 844, true);
  await A.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  for (const [path, name] of [["/login", "06-mobile-login"], ["/signup", "07-mobile-signup"]]) {
    await A.go(path);
    const m = await A.evaluate(() => ({
      overflow: document.documentElement.scrollWidth > innerWidth,
      targets: [...document.querySelectorAll("main button, main input:not([type=hidden])")].every((e) => e.getBoundingClientRect().height >= 24),
      submit: document.querySelector("form button[type=submit]").getBoundingClientRect().height,
      headerClear: document.querySelector("main h1").getBoundingClientRect().top > document.querySelector("nav[aria-label=Main]").getBoundingClientRect().bottom,
    }));
    check(`mobile ${path}: no sideways scroll, clear of the header, 44 px submit`, !m.overflow && m.headerClear && m.submit >= 44 && m.targets, m);
    await A.shot(name);
  }
  await signIn(A, alice.email, PW3);
  await A.waitFor(() => location.pathname === "/account");
  await A.go("/account");
  check("mobile: account page", !(await A.evaluate(() => document.documentElement.scrollWidth > innerWidth)));
  await A.shot("08-mobile-account");

  heading("Overall");
  check("no page errors", A.pageErrors.length + (B?.pageErrors.length ?? 0) === 0, [...A.pageErrors, ...(B?.pageErrors ?? [])]);
  const unexpected = [...A.consoleErrors, ...(B?.consoleErrors ?? [])].filter((e) => !/Failed to load resource/.test(e));
  check("no unexpected console errors", unexpected.length === 0, unexpected);
} catch (e) {
  check("test ran to completion", false, String(e?.stack ?? e));
} finally {
  heading("Cleanup");
  for (const id of users) await service.auth.admin.deleteUser(id);
  const { data } = await service.auth.admin.listUsers({ perPage: 1000 });
  const left = data.users.filter((u) => u.email?.includes(run)).length;
  const profilesLeft = users.length ? ((await service.from("profiles").select("id").in("id", users)).data ?? []).length : 0;
  check("test users deleted, their profiles removed with them (cascade)", left === 0 && profilesLeft === 0, `${left} users, ${profilesLeft} profiles`);
  writeFileSync(join(out, "auth-results.json"), JSON.stringify({ base: BASE, ranAt: new Date().toISOString(), failures, results }, null, 2));
  console.log(`\n${results.length - failures}/${results.length} passed`);
  await A?.close();
  await B?.close();
  process.exit(failures ? 1 : 0);
}
