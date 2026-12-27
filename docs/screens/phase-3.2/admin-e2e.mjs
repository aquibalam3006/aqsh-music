// Phase 3.2: end-to-end test of the admin CMS against the real Supabase project.
//
//   node docs/screens/phase-3.2/admin-e2e.mjs [baseUrl]     (default http://localhost:3123)
//
// Needs `next start` (or dev) running, and SUPABASE_URL / SUPABASE_PUBLISHABLE_KEY /
// SUPABASE_SECRET_KEY in .env.local. Drives headless Edge through the real UI: the
// browser only ever uses the admin's own session; the secret key is used here just to
// create/delete the two temporary users and to double-check the database afterwards.
// Everything created is named "e2e-<run>" and removed at the end, even on failure.
import { createClient } from "@supabase/supabase-js";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import zlib from "node:zlib";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");
const BASE = (process.argv[2] ?? "http://localhost:3123").replace(/\/$/, "");
const SB_URL = process.env.SUPABASE_URL;
const PUB = process.env.SUPABASE_PUBLISHABLE_KEY ?? process.env.SUPABASE_ANON_KEY;
const SECRET = process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY;
const shots = resolve("docs/screens/phase-3.2");
mkdirSync(shots, { recursive: true });

const run = Date.now().toString(36);
const opts = { auth: { persistSession: false, autoRefreshToken: false } };
const service = createClient(SB_URL, SECRET, opts);
const visitor = createClient(SB_URL, PUB, opts);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let failures = 0;
const results = [];
const check = (name, ok, detail = "") => {
  if (!ok) failures++;
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${String(detail).slice(0, 160)})` : ""}`);
};

// ---- fixtures: tiny real media files -------------------------------------------------
const tmp = mkdtempSync(join(tmpdir(), "aqsh-e2e-"));
function wav(seconds = 2) {
  const samples = 8000 * seconds, buf = Buffer.alloc(44 + samples * 2);
  buf.write("RIFF", 0); buf.writeUInt32LE(36 + samples * 2, 4); buf.write("WAVE", 8); buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22); buf.writeUInt32LE(8000, 24);
  buf.writeUInt32LE(16000, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write("data", 36); buf.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i++) buf.writeInt16LE(Math.round(Math.sin(i / 6) * 3000), 44 + i * 2);
  return buf;
}
// 2×2 dusty-pink PNG, built properly (signature, IHDR, IDAT, IEND with CRCs)
function png() {
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(2, 0); ihdr.writeUInt32BE(2, 4); ihdr[8] = 8; ihdr[9] = 2;
  const row = [0, 0xc9, 0x9a, 0xa0, 0xc9, 0x9a, 0xa0];
  const raw = Buffer.from([...row, ...row]);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
const PNG = png();
const files = { wav: join(tmp, "e2e-tone.wav"), png: join(tmp, "e2e-cover.png"), txt: join(tmp, "notes.txt") };
writeFileSync(files.wav, wav());
writeFileSync(files.png, PNG);
writeFileSync(files.txt, "not an image");

// ---- temporary users ------------------------------------------------------------------
const password = () => randomBytes(18).toString("base64url");
const adminUser = { email: `e2e-admin-${run}@example.com`, password: password() };
const plainUser = { email: `e2e-user-${run}@example.com`, password: password() };
const userIds = [];
async function makeUser(u, role) {
  const { data, error } = await service.auth.admin.createUser({ email: u.email, password: u.password, email_confirm: true, app_metadata: role ? { role } : {} });
  if (error) throw error;
  userIds.push(data.user.id);
  return data.user.id;
}

// ---- browser (CDP) ---------------------------------------------------------------------
const port = 9352;
const edge = spawn("C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", ["--headless=new", `--remote-debugging-port=${port}`,
  `--user-data-dir=${mkdtempSync(join(tmpdir(), "e2e-edge-"))}`, "--no-first-run", "--hide-scrollbars", "--force-color-profile=srgb", "about:blank"]);
let target;
for (let i = 0; i < 50 && !target; i++) { await sleep(200); try { target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === "page"); } catch {} }
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r));
let mid = 0; const pending = new Map(); const pageErrors = [];
ws.addEventListener("message", (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); if (m.error) rej(new Error(JSON.stringify(m.error))); else res(m.result); return; }
  if (m.method === "Runtime.exceptionThrown") pageErrors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
  if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") pageErrors.push(m.params.args.map((a) => a.value ?? a.description).join(" ").slice(0, 300));
});
const send = (method, params = {}) => new Promise((res, rej) => { const i = ++mid; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
const evaluate = async (fn, ...args) => {
  const r = await send("Runtime.evaluate", { expression: `(${fn})(...${JSON.stringify(args)})`, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 500));
  return r.result.value;
};
await send("Page.enable"); await send("Runtime.enable"); await send("DOM.enable");
await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });

// Page-side helpers, available after every navigation.
await send("Page.addScriptToEvaluateOnNewDocument", { source: `
window.__t = {
  panel(heading) {
    return [...document.querySelectorAll(".admin-panel, dialog[open]")].find((p) => (p.querySelector("h2")?.textContent ?? "").trim().startsWith(heading)) ?? null;
  },
  fill(sel, value, root) {
    const el = (root ?? document).querySelector(sel);
    if (!el) throw new Error("no field " + sel);
    const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value").set.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  },
  button(text, root) {
    return [...(root ?? document).querySelectorAll("button, a.admin-btn")].find((b) => b.textContent.trim() === text) ?? null;
  },
  msg(root) {
    const m = (root ?? document).querySelector(".admin-msg.ok, .admin-msg.error");
    return m ? (m.classList.contains("error") ? "error: " : "ok: ") + m.textContent.trim() : "";
  },
};` });

async function go(path) {
  await send("Page.navigate", { url: BASE + path });
  await waitFor(() => document.readyState === "complete" && !!window.__t);
  await waitFor(() => { return [...document.querySelectorAll("form, button, input, select, textarea")].every((el) => Object.keys(el).some((k) => k.startsWith("__reactFiber"))); }, undefined, 6000); // wait for hydration
  await sleep(150);
}
async function waitFor(fn, arg, timeout = 20000) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    try { last = await evaluate(fn, ...(arg === undefined ? [] : Array.isArray(arg) ? arg : [arg])); if (last) return last; } catch { /* navigation in progress */ }
    await sleep(120);
  }
  return null;
}
const path = () => evaluate(() => location.pathname + location.search);
const shot = async (name) => {
  const { data } = await send("Page.captureScreenshot", { format: "png" });
  writeFileSync(join(shots, `${name}.png`), Buffer.from(data, "base64"));
};
async function setFile(selector, file) {
  // React may re-render between the lookup and the call: retry with a fresh document.
  for (let attempt = 1; ; attempt++) {
    try {
      const { root } = await send("DOM.getDocument", { depth: 1 });
      const { nodeId } = await send("DOM.querySelector", { nodeId: root.nodeId, selector });
      if (!nodeId) throw new Error("no file input " + selector);
      await send("DOM.setFileInputFiles", { nodeId, files: [file] });
      return;
    } catch (e) {
      if (attempt >= 5) throw e;
      await sleep(300);
    }
  }
}
/** Click a button (optionally inside the panel with this heading) and wait for that panel's message to change. */
async function act(heading, button, { timeout = 20000 } = {}) {
  const before = await evaluate((h) => window.__t.msg(h ? window.__t.panel(h) : document), heading);
  const clicked = await evaluate((h, b) => {
    const root = h ? window.__t.panel(h) : document;
    const el = window.__t.button(b, root ?? undefined);
    if (!el || el.disabled) return el ? "disabled" : "missing";
    el.click();
    return "ok";
  }, heading, button);
  if (clicked !== "ok") return `(button ${button}: ${clicked})`;
  return (await waitFor((h, prev) => {
    const m = window.__t.msg(h ? window.__t.panel(h) : document);
    return m && m !== prev ? m : null;
  }, [heading, before], timeout).then((x) => x)) ?? "(no message)";
}
// waitFor passes one arg; act passes a pair.
const actMsg = (heading, button, o) => act(heading, button, o);

// Open a delete dialog; retries the click until the page has hydrated and the dialog is open.
async function openDelete(label) {
  for (let i = 0; i < 25; i++) {
    const open = await evaluate((l) => {
      if (document.querySelector("dialog[open]")) return true;
      window.__t.button(l)?.click();
      return !!document.querySelector("dialog[open]");
    }, label);
    if (open) return true;
    await sleep(200);
  }
  throw new Error("dialog did not open: " + label);
}

// Values read back from the database (secret key, bypasses RLS) to confirm what the UI says.
const dbSong = async (slug) => (await service.from("songs").select("*, song_genres(genres(slug)), song_moods(moods(slug)), song_artists(role)").eq("slug", slug).maybeSingle()).data;

const created = { artistIds: [], albumIds: [], songIds: [] };

try {
  await makeUser(adminUser, "admin");
  await makeUser(plainUser, null);

  // ===== 1. Authentication & authorization =================================================
  await go("/admin");
  check("signed-out visit to /admin redirects to the login page", (await path()).startsWith("/admin/login"), await path());
  await go("/admin/songs/new");
  check("signed-out visit to a deep admin page redirects too", (await path()).startsWith("/admin/login"));
  const res = await fetch(`${BASE}/admin/login`);
  check("admin pages are noindex and not cached", res.headers.get("x-robots-tag")?.includes("noindex") && res.headers.get("cache-control")?.includes("no-store"),
    `${res.headers.get("x-robots-tag")} / ${res.headers.get("cache-control")}`);

  const login = async (email, pw) => {
    await go("/admin/login");
    await waitFor(() => !!document.querySelector("input[name=email]"));
    await evaluate((e, p) => { window.__t.fill("input[name=email]", e); window.__t.fill("input[name=password]", p); }, email, pw);
    await evaluate(() => window.__t.button("Sign in").click());
    return waitFor(() => (location.pathname === "/admin" ? "redirected" : window.__t.msg()), undefined, 20000);
  };
  let r = await login(adminUser.email, "wrong-password-123");
  check("wrong password shows an error", /incorrect/i.test(r), r);
  await shot("01-login-error");
  r = await login(plainUser.email, plainUser.password);
  check("a signed-in non-admin is refused", /isn.t an admin/i.test(r), r);
  await go("/admin");
  check("…and is not left signed in", (await path()).startsWith("/admin/login"));
  {
    // Even with a valid session, a non-admin can't write: the database refuses (RLS).
    const u = createClient(SB_URL, PUB, opts);
    await u.auth.signInWithPassword(plainUser);
    const { error } = await u.from("artists").insert({ slug: `e2e-${run}-hack`, name: "x" });
    check("non-admin session cannot write to the catalogue (RLS)", !!error, error?.message);
    const up = await u.storage.from("artwork").upload(`e2e-${run}/x.png`, PNG, { contentType: "image/png" });
    check("non-admin session cannot upload artwork (storage policy)", !!up.error, up.error?.message);
    await u.auth.signOut();
  }
  r = await login(adminUser.email, adminUser.password);
  check("admin signs in and lands on the library", r === "redirected", r);
  await waitFor(() => !!document.querySelector(".admin-stats, .admin-empty, .admin-msg"));
  const email = await waitFor(() => document.querySelector(".admin-identity")?.textContent ?? "");
  check("sidebar shows who is signed in", email.includes(adminUser.email));

  // ===== 2. Artists ==========================================================================
  await go("/admin/artists");
  await waitFor(() => !!window.__t.panel("Add artist"));
  r = await actMsg("Add artist", "Add artist");
  check("artist form: empty name is rejected with a field error", r.startsWith("error") && (await evaluate(() => !!document.querySelector("#name-error"))), r);
  const artistName = `E2E Artist ${run}`;
  await evaluate((n) => window.__t.fill("input[name=name]", n, window.__t.panel("Add artist")), artistName);
  await evaluate(() => window.__t.button("Add artist", window.__t.panel("Add artist")).click());
  const artistPath = await waitFor(() => (/^\/admin\/artists\/[0-9a-f-]{36}/.test(location.pathname) ? location.pathname : null));
  const artistId = artistPath?.split("/").pop();
  if (artistId) created.artistIds.push(artistId);
  check("create artist → redirected to its page", !!artistId, artistPath);
  check("artist row exists in the database", !!(await service.from("artists").select("id").eq("id", artistId).maybeSingle()).data);

  // second artist for credits + duplicate-slug test
  await go("/admin/artists");
  await waitFor(() => !!window.__t.panel("Add artist"));
  await evaluate((n) => { const p = window.__t.panel("Add artist"); window.__t.fill("input[name=name]", n, p); window.__t.fill("input[name=slug]", n.toLowerCase().replace(/ /g, "-"), p); }, artistName);
  r = await actMsg("Add artist", "Add artist");
  check("duplicate artist slug shows a friendly error", r.startsWith("error") && !/23505|duplicate key/i.test(r), r);
  await evaluate((n) => window.__t.fill("input[name=name]", n, window.__t.panel("Add artist")), `E2E Producer ${run}`);
  await evaluate((s) => window.__t.fill("input[name=slug]", s, window.__t.panel("Add artist")), `e2e-producer-${run}`);
  await evaluate(() => window.__t.button("Add artist", window.__t.panel("Add artist")).click());
  const producerPath = await waitFor(() => (/^\/admin\/artists\/[0-9a-f-]{36}/.test(location.pathname) ? location.pathname : null));
  const producerId = producerPath?.split("/").pop();
  if (producerId) created.artistIds.push(producerId);

  await go(artistPath);
  await waitFor(() => !!window.__t.panel("Artist details"));
  await evaluate(() => window.__t.fill("textarea[name=bio]", "Edited by the e2e test.", window.__t.panel("Artist details")));
  r = await actMsg("Artist details", "Save artist");
  check("edit artist bio → saved message", r.startsWith("ok"), r);
  check("artist bio updated in the database", (await service.from("artists").select("bio").eq("id", artistId).single()).data?.bio === "Edited by the e2e test.");
  await setFile("input[name=artwork]", files.png);
  await waitFor(() => !window.__t.button("Upload", window.__t.panel("Artist photo"))?.disabled);
  r = await actMsg("Artist photo", "Upload");
  check("upload artist photo", r.startsWith("ok"), r);
  const artistImg = (await service.from("artists").select("image_path").eq("id", artistId).single()).data?.image_path;
  check("artist photo path stored", !!artistImg, artistImg);

  // ===== 3. Albums ===========================================================================
  await go("/admin/albums");
  await waitFor(() => !!window.__t.panel("Add album"));
  await evaluate((t, a) => { const p = window.__t.panel("Add album"); window.__t.fill("input[name=title]", t, p); window.__t.fill("select[name=artistId]", a, p); window.__t.fill("select[name=kind]", "ep", p); }, `E2E Album ${run}`, artistId);
  await evaluate(() => window.__t.button("Add album", window.__t.panel("Add album")).click());
  const albumPath = await waitFor(() => (/^\/admin\/albums\/[0-9a-f-]{36}/.test(location.pathname) ? location.pathname : null));
  const albumId = albumPath?.split("/").pop();
  if (albumId) created.albumIds.push(albumId);
  check("create album → redirected to its page", !!albumId);
  await waitFor(() => { const i = window.__t.panel("Album artwork")?.querySelector("input[name=artwork]"); return !!i && Object.keys(i).some((k) => k.startsWith("__reactProps")); });
  await setFile("input[name=artwork]", files.txt);
  const localErr = await waitFor(() => window.__t.panel("Album artwork")?.querySelector(".admin-msg.error")?.textContent);
  check("artwork upload error: non-image is rejected with a message", /JPEG|PNG|image/i.test(localErr ?? ""), localErr);
  await setFile("input[name=artwork]", files.png);
  await waitFor(() => !window.__t.button("Upload", window.__t.panel("Album artwork"))?.disabled);
  r = await actMsg("Album artwork", "Upload");
  check("upload album artwork", r.startsWith("ok"), r);
  const albumRow = (await service.from("albums").select("artwork_path, artwork_width, artwork_height").eq("id", albumId).single()).data;
  check("album artwork path + dimensions stored", !!albumRow?.artwork_path && albumRow.artwork_width === 2, JSON.stringify(albumRow));
  r = await actMsg("Publishing", "Publish album");
  check("publish album", r.startsWith("ok") && (await service.from("albums").select("status").eq("id", albumId).single()).data?.status === "published", r);

  // ===== 4. Songs ============================================================================
  await go("/admin/songs/new");
  await waitFor(() => !!document.querySelector("input[name=title]"));
  const title = `E2E Song ${run}`;
  const slug = `e2e-song-${run}`;
  await evaluate((t, a, al) => {
    window.__t.fill("input[name=title]", t);
    window.__t.fill("select[name=artistId]", a);
    window.__t.fill("select[name=albumId]", al);
    window.__t.fill("input[name=trackNumber]", "1");
    window.__t.fill("input[name=duration]", "abc");
  }, title, artistId, albumId);
  r = await actMsg(null, "Create draft");
  check("song form: invalid duration shows a field error, typed values kept", r.startsWith("error") && (await evaluate(() => !!document.querySelector("#duration-error") && document.querySelector("input[name=title]").value.startsWith("E2E"))), r + " " + (await evaluate(() => [...document.querySelectorAll(".admin-field .error")].map((e) => e.id + "=" + e.textContent).join("; ") + " title=" + document.querySelector("input[name=title]")?.value + " dur=" + document.querySelector("input[name=duration]")?.value)));
  await shot("02-song-validation");
  await evaluate(() => {
    window.__t.fill("input[name=duration]", "");
    window.__t.fill("input[name=bpm]", "92");
    for (const v of ["electronic", "ambient"]) document.querySelector(`input[name=genres][value=${v}]`)?.click();
    document.querySelector("input[name=moods]")?.click();
    window.__t.button("Add credit").click();
  });
  await waitFor(() => !!document.querySelector("select[name=creditArtist]"));
  await evaluate((p) => { window.__t.fill("select[name=creditArtist]", p); window.__t.fill("select[name=creditRole]", "producer"); }, producerId);
  await evaluate(() => window.__t.button("Create draft").click());
  const songPath = await waitFor(() => (/^\/admin\/songs\/[0-9a-f-]{36}/.test(location.pathname) ? location.pathname : null));
  const songId = songPath?.split("/").pop();
  if (songId) created.songIds.push(songId);
  check("create song → redirected to its page with a notice", !!songId && (await waitFor(() => /created as a draft/i.test(document.body.innerText))) !== null);
  let row = await dbSong(slug);
  check("song stored as a draft with its album, track and BPM", row?.status === "draft" && row.album_id === albumId && row.track_number === 1 && Number(row.bpm) === 92, row && `${row.status} ${row.track_number} ${row.bpm}`);
  const genreSlugs = (row?.song_genres ?? []).map((g) => g.genres.slug).sort();
  check("genres assigned", genreSlugs.join(",") === "ambient,electronic", genreSlugs.join(","));
  check("mood assigned", (row?.song_moods ?? []).length === 1);
  check("producer credit stored", row?.song_artists?.[0]?.role === "producer");

  await waitFor(() => !!window.__t.panel("Details"));
  await evaluate((t) => { window.__t.fill("input[name=title]", t); window.__t.fill("input[name=isrc]", "GBXYZ2600001"); }, `${title} (edit)`);
  r = await actMsg("Details", "Save details");
  check("edit song metadata → saved message stays visible", r.startsWith("ok"), r);
  row = await dbSong(slug);
  check("edited title + ISRC in the database", row?.title === `${title} (edit)` && row.isrc === "GBXYZ2600001", row?.title);

  const pubDisabled = await evaluate(() => window.__t.button("Publish now", window.__t.panel("Publishing"))?.disabled);
  check("publish is disabled until audio exists", pubDisabled === true);

  await setFile("input[name=artwork]", files.png);
  await waitFor(() => !window.__t.button("Upload", window.__t.panel("Song artwork"))?.disabled);
  r = await actMsg("Song artwork", "Upload");
  check("upload song artwork", r.startsWith("ok"), r);

  await setFile('input[type=file][accept="audio/*"]', files.txt);
  r = await waitFor(() => window.__t.panel("Audio")?.querySelector(".admin-msg.error")?.textContent);
  check("audio upload error: non-audio file is rejected with a message", /supported audio/i.test(r ?? ""), r);
  await setFile('input[type=file][accept="audio/*"]', files.wav);
  r = await waitFor(() => window.__t.panel("Audio")?.querySelector(".admin-msg.ok, .admin-msg.error")?.textContent, undefined, 40000);
  check("upload audio (signed URL straight to private storage)", /Uploaded/.test(r ?? ""), r);
  await waitFor(() => !!document.querySelector(".admin audio"));
  row = await dbSong(slug);
  check("audio path, type, size and duration stored", !!row?.audio_path && row.audio_mime_type === "audio/wav" && row.audio_size_bytes > 30000 && Math.abs((row.duration_ms ?? 0) - 2000) < 100,
    row && `${row.audio_mime_type} ${row.audio_size_bytes}B ${row.duration_ms}ms`);
  const dur = await evaluate(() => document.querySelector("input[name=duration]")?.value);
  check("song form shows the duration from the upload", dur === "0:02", dur);
  await shot("03-song-editor");

  r = await actMsg("Publishing", "Publish now");
  check("publish song", r.startsWith("ok"), r);
  check("visitor (publishable key) now sees the song", !!(await visitor.from("songs").select("id").eq("slug", slug).maybeSingle()).data);

  await waitFor(() => !!window.__t.panel("Featured"));
  await evaluate(() => window.__t.panel("Featured").querySelector("input[name=featured]").click());
  await waitFor(() => !!document.querySelector("input[name=featuredOrder]"));
  await evaluate(() => window.__t.fill("input[name=featuredOrder]", "abc"));
  r = await actMsg("Featured", "Save");
  check("featured order validation error", r.startsWith("error"), r);
  await evaluate(() => window.__t.fill("input[name=featuredOrder]", "1"));
  r = await actMsg("Featured", "Save");
  row = await dbSong(slug);
  check("set featured with order 1", r.startsWith("ok") && row?.is_featured === true && row.featured_order === 1, r);

  r = await actMsg("Publishing", "Unpublish");
  check("unpublish song", r.startsWith("ok") && (await dbSong(slug))?.status === "draft", r);
  check("visitor no longer sees it", !(await visitor.from("songs").select("id").eq("slug", slug).maybeSingle()).data);

  await evaluate(() => window.__t.panel("Publishing").querySelector("input[value=schedule]").click());
  await waitFor(() => !!window.__t.panel("Publishing").querySelector("input[type=datetime-local]"));
  await evaluate(() => {
    const d = new Date(Date.now() + 3 * 864e5); d.setSeconds(0, 0);
    const local = new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 16);
    window.__t.fill("input[type=datetime-local]", local, window.__t.panel("Publishing"));
  });
  r = await actMsg("Publishing", "Schedule release");
  row = await dbSong(slug);
  check("schedule release 3 days ahead", r.startsWith("ok") && row?.status === "published" && new Date(row.published_at) > new Date(), r);
  check("scheduled song stays hidden from visitors", !(await visitor.from("songs").select("id").eq("slug", slug).maybeSingle()).data);
  await waitFor(() => /Scheduled/i.test(window.__t.panel("Publishing")?.innerText ?? ""));
  r = await actMsg("Publishing", "Cancel schedule (back to draft)");
  check("cancel a scheduled release", r.startsWith("ok") && (await dbSong(slug))?.status === "draft", r);
  await evaluate(() => window.__t.panel("Publishing").querySelector("input[value=now]").click());
  r = await actMsg("Publishing", "Publish now");
  check("publish again", (await dbSong(slug))?.status === "published", r);

  // ===== 5. Library: search, filter, star =====================================================
  await go(`/admin?q=${encodeURIComponent(`E2E Song ${run}`)}`);
  await waitFor(() => !!document.querySelector(".admin-table, .admin-empty"));
  let rows = await evaluate(() => [...document.querySelectorAll(".admin-table tbody tr")].map((tr) => tr.querySelector(".title a")?.textContent));
  check("search by title finds the song", rows.length === 1 && rows[0].includes(run), rows.join(" | "));
  await go(`/admin?q=${run}&status=draft`);
  await waitFor(() => !!document.querySelector(".admin-table, .admin-empty"));
  check("status filter (draft) excludes the published song", await evaluate(() => !!document.querySelector(".admin-empty")));
  await go(`/admin?q=${run}&status=published&genre=ambient&featured=1`);
  await waitFor(() => !!document.querySelector(".admin-table, .admin-empty"));
  rows = await evaluate(() => document.querySelectorAll(".admin-table tbody tr").length);
  check("combined filters (published + ambient + featured) find it", rows === 1, rows);
  await go(`/admin?q=${run}&genre=jazz`);
  await waitFor(() => !!document.querySelector(".admin-table, .admin-empty"));
  check("genre filter (jazz) excludes it", await evaluate(() => !!document.querySelector(".admin-empty")));
  await go(`/admin?artist=${artistId}`);
  await waitFor(() => !!document.querySelector(".admin-table, .admin-empty"));
  check("artist filter finds it", (await evaluate(() => document.querySelectorAll(".admin-table tbody tr").length)) === 1);
  await go(`/admin?q=${run}`);
  await waitFor(() => !!document.querySelector(".admin-star"));
  await shot("04-library");
  await evaluate(() => document.querySelector(".admin-star").click());
  await waitFor(() => document.querySelector(".admin-star")?.getAttribute("aria-pressed") === "false");
  check("library star un-features the song", (await dbSong(slug))?.is_featured === false);
  await go(`/admin?q=${encodeURIComponent("a,b(c)%_")}`);
  await waitFor(() => !!document.querySelector(".admin-table, .admin-empty, .admin-msg.error"));
  check("search with PostgREST syntax characters doesn't break", !(await evaluate(() => !!document.querySelector(".admin-msg.error"))));

  // ===== 6. Delete with confirmation ===========================================================
  await go(`/admin/albums/${albumId}`);
  await waitFor(() => !!window.__t.button("Delete album…"));
  // deleting the artist first must fail: it still has an album + song
  await go(`/admin/artists/${artistId}`);
  await waitFor(() => !!window.__t.button("Delete artist…"));
  await openDelete("Delete artist…");
  await evaluate((s) => window.__t.fill("dialog[open] input[name=confirm]", s), `e2e-artist-${run}`);
  r = await act("Delete", "Delete permanently");
  check("deleting an artist that still has songs is refused with a message", /still has songs/i.test(r), r);
  await evaluate(() => window.__t.button("Cancel", document.querySelector("dialog[open]")).click());

  await go(songPath);
  await waitFor(() => !!window.__t.button("Delete song…"));
  await openDelete("Delete song…");
  await waitFor(() => !!document.querySelector("dialog[open]"));
  await evaluate(() => window.__t.fill("dialog[open] input[name=confirm]", "wrong-slug"));
  const blocked = await evaluate(() => window.__t.button("Delete permanently", document.querySelector("dialog[open]")).disabled);
  check("delete stays disabled until the slug is typed", blocked === true);
  await shot("05-delete-dialog");
  const songMedia = await dbSong(slug);
  await evaluate((s) => window.__t.fill("dialog[open] input[name=confirm]", s), slug);
  await evaluate(() => window.__t.button("Delete permanently", document.querySelector("dialog[open]")).click());
  const afterDelete = await waitFor(() => (location.pathname === "/admin" && location.search.includes("deleted") ? location.search : null));
  check("delete song → back to the library with a notice", !!afterDelete && (await waitFor(() => /Deleted “/.test(document.body.innerText))) !== null);
  check("song row gone", !(await dbSong(slug)));
  {
    const a = await service.storage.from("audio").list(songMedia.audio_path.split("/").slice(0, -1).join("/"));
    const name = songMedia.audio_path.split("/").pop();
    check("song's audio file removed from storage", !(a.data ?? []).some((f) => f.name === name));
    // Checked in the bucket itself: the public URL can still be served from the CDN cache for a while.
    const w = await service.storage.from("artwork").list(songMedia.artwork_path.split("/").slice(0, -1).join("/"));
    const art = songMedia.artwork_path.split("/").pop();
    check("song's artwork removed from storage", !(w.data ?? []).some((f) => f.name === art), w.error?.message);
    if (songId) created.songIds = created.songIds.filter((x) => x !== songId);
  }

  await go(`/admin/albums/${albumId}`);
  await waitFor(() => !!window.__t.button("Delete album…"));
  await openDelete("Delete album…");
  await evaluate((s) => window.__t.fill("dialog[open] input[name=confirm]", s), `e2e-album-${run}`);
  await evaluate(() => window.__t.button("Delete permanently", document.querySelector("dialog[open]")).click());
  check("delete album", !!(await waitFor(() => (location.pathname === "/admin/albums" ? 1 : null))) && !(await service.from("albums").select("id").eq("id", albumId).maybeSingle()).data);
  for (const [id, s] of [[artistId, `e2e-artist-${run}`], [producerId, `e2e-producer-${run}`]]) {
    await go(`/admin/artists/${id}`);
    await waitFor(() => !!window.__t.button("Delete artist…"));
    await openDelete("Delete artist…");
    await evaluate((x) => window.__t.fill("dialog[open] input[name=confirm]", x), s);
    await evaluate(() => window.__t.button("Delete permanently", document.querySelector("dialog[open]")).click());
    await waitFor(() => (location.pathname === "/admin/artists" ? 1 : null));
  }
  const left = await service.from("artists").select("id").in("id", [artistId, producerId]);
  check("delete both artists (after their album and song)", left.data?.length === 0);

  // ===== 7. Sign out; public site untouched ====================================================
  await go("/admin");
  await waitFor(() => !!window.__t.button("Sign out"));
  await evaluate(() => window.__t.button("Sign out").click());
  check("sign out returns to the login page", !!(await waitFor(() => location.pathname === "/admin/login")));
  await go("/admin");
  check("after sign-out the admin is locked again", (await path()).startsWith("/admin/login"));
  await go("/");
  const pub = await evaluate(() => ({ admin: !!document.querySelector(".admin"), header: !!document.querySelector("header"), title: document.title }));
  check("public landing page renders without any admin UI", !pub.admin && pub.header, JSON.stringify(pub));
  await shot("06-public-home");
  check("no uncaught page errors", pageErrors.filter((e) => !/favicon|Failed to load resource/.test(e)).length === 0, pageErrors.join(" | "));
} catch (e) {
  check("test run completed without crashing", false, e.stack ?? e.message);
} finally {
  // Cleanup: anything named e2e-<run>, its media, and the two users.
  const songs = (await service.from("songs").select("id, audio_path, artwork_path").like("slug", `%${run}%`)).data ?? [];
  await service.from("songs").delete().in("id", songs.map((s) => s.id));
  const albums = (await service.from("albums").select("id, artwork_path").like("slug", `%${run}%`)).data ?? [];
  await service.from("albums").delete().in("id", albums.map((a) => a.id));
  const artists = (await service.from("artists").select("id, image_path").like("slug", `%${run}%`)).data ?? [];
  await service.from("artists").delete().in("id", artists.map((a) => a.id));
  const art = [...songs.map((s) => s.artwork_path), ...albums.map((a) => a.artwork_path), ...artists.map((a) => a.image_path)].filter(Boolean);
  const aud = songs.map((s) => s.audio_path).filter(Boolean);
  if (art.length) await service.storage.from("artwork").remove(art);
  if (aud.length) await service.storage.from("audio").remove(aud);
  for (const id of userIds) await service.auth.admin.deleteUser(id);
  const leftovers = (await service.from("artists").select("id").like("slug", `%${run}%`)).data?.length ?? 0;
  check("cleanup: no test records or users left", leftovers === 0 && userIds.length === 2);
  ws.close();
  edge.kill();
  writeFileSync(join(shots, "e2e-results.json"), JSON.stringify({ run, base: BASE, failures, results }, null, 2));
  console.log(failures ? `\n${failures} check(s) failed.` : "\nAll checks passed.");
  process.exit(failures ? 1 : 0);
}
