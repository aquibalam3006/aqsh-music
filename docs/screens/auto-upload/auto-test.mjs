// Automatic upload, end to end with the real database, LRCLIB and MusicBrainz. Needs `next start -p 3123`, ffmpeg and
// .env.local. Songs are silent stand-ins with real names and lengths. Everything it creates (and only that) is deleted.
//   node docs/screens/auto-upload/auto-test.mjs [screenshot folder]
import { createClient } from "@supabase/supabase-js"; import { createServerClient } from "@supabase/ssr";
import { execFileSync, spawn } from "node:child_process"; import { mkdtempSync, writeFileSync } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path";
process.loadEnvFile(".env.local"); const E = process.env, out = process.argv[2], B = "http://localhost:3123", sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let bad = 0, n = 0; const check = (name, ok, d) => { n++; if (!ok) bad++; console.log(ok ? "PASS" : "FAIL", name, ok ? "" : JSON.stringify(d)?.slice(0, 500)); };
const retry = async (f) => { let r; for (let i = 0; i < 5; i++) { try { r = await f(); if (!r.error || (r.error.status >= 400 && r.error.status < 500) || r.error.code) return r; } catch (e) { r = { error: e }; } await sleep(700); } throw r.error; };
const db = createClient(E.SUPABASE_URL, E.SUPABASE_SECRET_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const all = async (t) => (await retry(() => db.from(t).select("*"))).data;
const before = {}; for (const t of ["songs", "albums", "artists"]) before[t] = await all(t);
const isNew = (t) => (r) => !before[t].some((b) => b.id === r.id);

const dir = mkdtempSync(join(tmpdir(), "auto-")), tag = Date.now().toString(36);
const make = (name, secs, extra = []) => { const f = join(dir, name); execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-f", "lavfi", "-i", "anullsrc=r=22050:cl=mono", ...extra, "-t", String(secs), "-b:a", "16k", f]); return f; };
const cover = join(dir, "c.jpg"); execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-f", "lavfi", "-i", "color=0x885566:s=600x600", "-frames:v", "1", cover]);
const files = [
  make("Daft Punk - Get Lucky (Official Audio) 320kbps.mp3", 369),
  make("Kesariya - Arijit Singh (PagalWorld.com).mp3", 268),
  make(`tagged-${tag}.mp3`, 20, ["-i", cover, "-map", "0:a", "-map", "1:v", "-c:v", "copy", "-disposition:v", "attached_pic", "-id3v2_version", "3", "-metadata", `title=Auto Test ${tag} (feat. Guest ${tag})`, "-metadata", `artist=Maker ${tag}`, "-metadata", `album=Record ${tag}`, "-metadata", "track=3", "-metadata", "genre=Hip-Hop", "-metadata", "date=2025-03-04", "-metadata", "lyrics=first line of my own words"]),
  make(`zq demo ${tag}.mp3`, 12),
];
writeFileSync(join(dir, "notes.txt"), "x"); files.push(join(dir, "notes.txt"));

const email = `auto-test-${tag}@example.com`, password = crypto.randomUUID();
const user = (await retry(() => db.auth.admin.createUser({ email, password, email_confirm: true, app_metadata: { role: "admin" } }))).data.user;
let edge;
try {
  const jar = new Map(); const c = createServerClient(E.SUPABASE_URL, E.SUPABASE_PUBLISHABLE_KEY, { cookies: { getAll: () => [...jar].map(([name, value]) => ({ name, value })), setAll: (x) => x.forEach((k) => jar.set(k.name, k.value)) } });
  await retry(() => c.auth.signInWithPassword({ email, password })); await sleep(300);
  const port = 9800 + Math.floor(Math.random() * 90);
  edge = spawn("C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${mkdtempSync(join(tmpdir(), "auto-edge-"))}`, "--no-first-run", "--hide-scrollbars", "about:blank"]);
  let t; for (let i = 0; i < 80 && !t; i++) { await sleep(200); try { t = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === "page"); } catch {} }
  const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise((r) => ws.addEventListener("open", r)); let id = 0; const P = new Map();
  ws.addEventListener("message", (v) => { const m = JSON.parse(v.data); if (P.has(m.id)) { P.get(m.id)(m.result); P.delete(m.id); } });
  const send = (method, params = {}) => new Promise((r) => { P.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
  const ev = async (e) => (await send("Runtime.evaluate", { expression: e, returnByValue: true, awaitPromise: true })).result.value;
  const until = async (e, ms) => { for (let i = 0; i < ms / 300; i++) { if (await ev(e)) return true; await sleep(300); } return false; };
  const shot = async (name) => out && writeFileSync(join(out, name), Buffer.from((await send("Page.captureScreenshot", { format: "png" })).data, "base64"));
  await send("Page.enable"); await send("DOM.enable"); await send("Network.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  for (const [k, v] of jar) await send("Network.setCookie", { name: k, value: v, url: B });
  const pick = async (list) => { const { root } = await send("DOM.getDocument"); const { nodeId } = await send("DOM.querySelector", { nodeId: root.nodeId, selector: ".smart-drop input" }); await send("DOM.setFileInputFiles", { nodeId, files: list }); };
  await send("Page.navigate", { url: B + "/admin/songs/new" });
  await until("!!document.querySelector('.smart-drop input') && !!document.querySelector('[name=title]')", 20000); await sleep(800);
  await pick(files);
  check("every file finishes", await until(`document.querySelectorAll('.smart-rows li').length===${files.length} && [...document.querySelectorAll('.smart-rows li')].every(l=>['done','error'].includes(l.dataset.state))`, 150000));
  const rows = await ev("[...document.querySelectorAll('.smart-rows li')].map(l=>({s:l.dataset.state,t:l.innerText}))"); await shot("auto-upload.png");
  console.log(rows.map((r) => `  [${r.s}] ${r.t.replace(/\n+/g, " | ")}`).join("\n"));
  const songs = (await all("songs")).filter(isNew("songs")), artists = await all("artists"), albums = await all("albums"), credits = await all("song_artists");
  const by = (s) => artists.find((a) => a.id === s?.artist_id)?.name, find = (re) => songs.find((s) => re.test(s.title));
  const lucky = find(/^get lucky$/i), kes = find(/^kesariya$/i), own = find(new RegExp(`^Auto Test ${tag}$`, "i")), demo = find(new RegExp(`zq demo ${tag}`, "i"));
  check("four songs made, all drafts, all with audio and length", songs.length === 4 && songs.every((s) => s.status === "draft" && s.audio_path && s.duration_ms), songs);
  check("file name only: Get Lucky is by Daft Punk", by(lucky) === "Daft Punk", by(lucky));
  check("…with lyrics", (lucky?.lyrics ?? "").length > 200);
  check("…with a release date or cover", !!(lucky?.release_date || lucky?.artwork_path), lucky && { d: lucky.release_date, a: lucky.artwork_path });
  check("title-first file name: Kesariya is by Arijit Singh, not the other way round", /Arijit Singh/.test(by(kes) ?? ""), { t: kes?.title, by: by(kes) });
  check("tags win: artist, album, track, date, lyrics, cover", by(own) === `Maker ${tag}` && albums.find((a) => a.id === own.album_id)?.title === `Record ${tag}` && own.track_number === 3 && own.release_date === "2025-03-04" && /my own words/.test(own.lyrics) && !!own.artwork_path, own);
  check("(feat. …) becomes a credit", artists.find((a) => a.id === credits.find((c) => c.song_id === own?.id)?.artist_id)?.name === `Guest ${tag}`);
  check("nothing known: credited to AQSH and flagged to check", by(demo) === "AQSH" && /name the artist/.test(rows[3].t), { by: by(demo), t: rows[3].t });
  check("a file that isn't audio is refused", rows[4].s === "error");
  // Again, publishing this time: the duplicate is refused.
  await ev("document.querySelector('[name=autoPublish]').click()"); await pick([files[2], make(`Maker ${tag} - Second ${tag}.mp3`, 12, ["-metadata", `artist=Maker ${tag}`, "-metadata", `title=Second ${tag}`])]);
  await until("document.querySelectorAll('.smart-rows li').length===7 && [...document.querySelectorAll('.smart-rows li')].every(l=>['done','error'].includes(l.dataset.state))", 60000);
  const last = await ev("[...document.querySelectorAll('.smart-rows li')].slice(-2).map(l=>l.innerText)");
  check("the same song twice is refused", /already in the library/.test(last[0]), last); check("publish straight away works", /Published/.test(last[1]), last);
  // Fill-in on a saved song.
  await retry(() => db.from("songs").update({ lyrics: null, description: "kept" }).eq("id", lucky.id));
  await send("Page.navigate", { url: `${B}/admin/songs/${lucky.id}` });
  await until("[...document.querySelectorAll('button')].some(b=>/Fill in automatically/.test(b.textContent))", 20000); await sleep(800);
  await ev("[...document.querySelectorAll('button')].find(b=>/Fill in automatically/.test(b.textContent)).click()");
  await until("/Filled in: /.test(document.body.innerText)", 60000); await sleep(1000);
  const after = (await all("songs")).find((s) => s.id === lucky.id);
  check("Fill in automatically restores the lyrics, keeps what was entered", (after.lyrics ?? "").length > 200 && after.description === "kept" && after.title === lucky.title);
  check("…and the form shows them", (await ev("document.querySelector('[name=lyrics]').value.length")) > 200); await shot("auto-fill.png");
  ws.close();
} catch (e) { bad++; console.log("FAIL stopped:", e?.message ?? e); } finally {
  edge?.kill();
  const songs = (await all("songs")).filter(isNew("songs"));
  // Only what this run made: its own names, checked against the list from before.
  const mine = songs.filter((s) => s.title.includes(tag) || /^(get lucky|kesariya)$/i.test(s.title));
  for (const s of mine) { await retry(() => db.from("songs").delete().eq("id", s.id)); for (const b of ["audio", "artwork"]) { const l = await retry(() => db.storage.from(b).list(`songs/${s.id}`)); if (l.data.length) await retry(() => db.storage.from(b).remove(l.data.map((o) => `songs/${s.id}/${o.name}`))); } }
  const left = await all("songs");
  for (const a of (await all("albums")).filter(isNew("albums"))) if (!left.some((s) => s.album_id === a.id)) await retry(() => db.from("albums").delete().eq("id", a.id));
  const la = await all("albums"), lc = await all("song_artists");
  for (const a of (await all("artists")).filter(isNew("artists"))) if (![...left, ...la, ...lc].some((x) => x.artist_id === a.id)) await retry(() => db.from("artists").delete().eq("id", a.id));
  await retry(() => db.auth.admin.deleteUser(user.id));
  for (const t of ["songs", "albums", "artists"]) { const now = await all(t); check(`${t}: exactly as before`, JSON.stringify(now.map((x) => x.id).sort()) === JSON.stringify(before[t].map((x) => x.id).sort()), now.filter(isNew(t)).map((x) => x.title ?? x.name)); }
}
console.log(`${n - bad}/${n} passed`); process.exit(bad ? 1 : 0);
