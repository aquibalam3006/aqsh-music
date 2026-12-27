// Phase 5.5: security sweep. Needs a running server (default :3123) and .env.local.
//   node docs/screens/phase-5.5/security-test.mjs [baseUrl]
// Read-only apart from writes that must be refused; creates no records.
import { createClient } from "@supabase/supabase-js";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
if (existsSync(".env.local")) process.loadEnvFile(".env.local");
const BASE = (process.argv[2] ?? "http://localhost:3123").replace(/\/$/, "");
const E = process.env, SECRET = E.SUPABASE_SECRET_KEY ?? E.SUPABASE_SERVICE_ROLE_KEY;
let pass = 0, fail = 0;
const check = (n, ok, d = "") => { ok ? pass++ : fail++; console.log(`${ok ? "PASS" : "FAIL"}  ${n}${d ? `  (${typeof d === "string" ? d : JSON.stringify(d)})`.slice(0, 260) : ""}`); };
const get = (p, o = {}) => fetch(BASE + p, { redirect: "manual", ...o });

for (const p of ["/admin", "/admin/songs", "/admin/songs/new", "/admin/artists", "/admin/albums"]) { const r = await get(p); check(`signed out ${p} → admin sign-in`, r.status === 307 && r.headers.get("location")?.includes("/admin/login"), `${r.status}`); }
for (const p of ["/account", "/account/preferences", "/account/library", "/account/playlists", "/account/discover", "/account/settings"]) { const r = await get(p); check(`signed out ${p} → sign-in`, r.status === 307 && r.headers.get("location")?.includes("/login"), `${r.status}`); }
const lib = await (await get("/api/me/library")).json(); check("/api/me/library reveals nothing signed out", lib.signedIn === false && lib.savedIds.length === 0);
const heroRes = await get("/api/me/hero"); const hero = await heroRes.text(); check("/api/me/hero gives no personal hero signed out", !/"songId"|"tiles":\[\{/.test(hero), `${heroRes.status} ${hero.slice(0, 100)}`);
for (const [n, c] of [["forged", "sb-x-auth-token=base64-eyJhIjoxfQ"], ["garbage", "sb-" + new URL(E.SUPABASE_URL).hostname.split(".")[0] + "-auth-token=base64-!!!!"]]) { const r = await get("/account/settings", { headers: { cookie: c } }); check(`${n} session cookie → sign-in, not an error`, r.status === 307, `${r.status}`); }
{ const r = await get("/api/songs/00000000-0000-0000-0000-000000000000/playback"); check("playback of an unknown song: 404", r.status === 404, `${r.status}`); const r2 = await get("/api/songs/not-an-id/playback"); check("playback with a malformed id: 4xx, not 500", r2.status >= 400 && r2.status < 500, `${r2.status}`); }
for (const q of ["//evil.example", "https://evil.example", "/\\evil.example"]) { const r = await get(`/auth/confirm?token_hash=x&type=email&next=${encodeURIComponent(q)}`); check(`auth/confirm never redirects off-site (${q})`, !/^(https?:)?[\\/]{2}(?!localhost)/.test(r.headers.get("location") ?? ""), r.headers.get("location") ?? `${r.status}`); }

const anon = createClient(E.SUPABASE_URL, E.SUPABASE_PUBLISHABLE_KEY ?? E.SUPABASE_ANON_KEY, { auth: { persistSession: false } });
for (const t of ["profiles", "saved_songs", "playlists", "playlist_songs", "favourite_artists", "favourite_genres", "favourite_moods"]) { const { data, error } = await anon.from(t).select("*").limit(1); check(`anonymous can't read ${t}`, !!error || data.length === 0, error?.code ?? "0 rows"); }
for (const [t, row] of [["artists", { slug: "sec-x", name: "x" }], ["playlists", { name: "x" }]]) { const { error } = await anon.from(t).insert(row); check(`anonymous can't write ${t}`, !!error, error?.code); }
{ const { error } = await anon.storage.from("audio").upload("songs/x/y.mp3", new Blob(["x"]), { contentType: "audio/mpeg" }); check("anonymous can't upload audio", !!error); }
{ const svc = createClient(E.SUPABASE_URL, SECRET, { auth: { persistSession: false } }); const { data } = await svc.storage.listBuckets(); check("audio bucket is private", data?.find((b) => b.id === "audio")?.public === false, data?.map((b) => `${b.id}:${b.public ? "public" : "private"}`).join(" ")); }

const files = []; const walk = (d) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else if (/\.(js|css|map|json|txt|html)$/.test(f)) files.push(p); } }; walk(".next/static");
const secrets = Object.entries(E).filter(([k, v]) => /SECRET|SERVICE_ROLE|DB_URL|YOUTUBE_API_KEY/.test(k) && /SUPABASE|SPOTIFY|YOUTUBE/.test(k) && v?.length > 8);
const leaks = files.filter((f) => { const s = readFileSync(f, "utf8"); return secrets.some(([, v]) => s.includes(v)); });
check(`no server secret in ${files.length} browser bundle files`, leaks.length === 0 && secrets.length > 0, `${secrets.length} secrets checked`);
{ const r = await get("/"); const h = Object.fromEntries(["x-frame-options", "content-security-policy", "x-content-type-options", "referrer-policy", "strict-transport-security", "permissions-policy", "x-powered-by"].map((k) => [k, r.headers.get(k)])); check("security headers: no sniffing, no framing, referrer policy", h["x-content-type-options"] === "nosniff" && (h["x-frame-options"] || /frame-ancestors/.test(h["content-security-policy"] ?? "")) && !!h["referrer-policy"], h); check("no X-Powered-By", !h["x-powered-by"]); }
console.log(`\n${pass}/${pass + fail} passed`); process.exit(fail ? 1 : 0);
