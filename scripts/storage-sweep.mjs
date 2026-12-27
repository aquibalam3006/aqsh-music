// Find (and optionally delete) orphaned media: Storage objects that no catalogue row references.
//
//   npm run storage:sweep                    report only (nothing is deleted)
//   npm run storage:sweep -- --delete        delete what the report lists
//   npm run storage:sweep -- --min-age=6     only objects older than 6 hours (default 24)
//
// The app already cleans up after itself (failed checks, replacements, deletions, a record's
// folder is swept on every new upload). This catches what it can't: an upload abandoned
// mid-way (closed tab) for a song that never gets another upload. The age limit leaves
// uploads that are still in progress alone. Reads SUPABASE_URL / SUPABASE_SECRET_KEY from .env.local.
import { createClient } from "@supabase/supabase-js";
import { existsSync } from "node:fs";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");
const URL_ = process.env.SUPABASE_URL?.trim();
const SECRET = (process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY)?.trim();
if (!URL_ || !SECRET) {
  console.error("Missing SUPABASE_URL or SUPABASE_SECRET_KEY in .env.local.");
  process.exit(2);
}
const args = process.argv.slice(2);
const remove = args.includes("--delete");
const minAgeHours = Number(args.find((a) => a.startsWith("--min-age="))?.split("=")[1] ?? 24);
if (!(minAgeHours >= 0)) {
  console.error("--min-age must be a number of hours.");
  process.exit(2);
}

const db = createClient(URL_, SECRET, { auth: { persistSession: false, autoRefreshToken: false } });

/** Every object in a bucket (folders are walked; Storage lists one level at a time). */
async function listAll(bucket, prefix = "") {
  const out = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await db.storage.from(bucket).list(prefix, { limit: 1000, offset });
    if (error) throw new Error(`list ${bucket}/${prefix}: ${error.message}`);
    for (const item of data) {
      const path = prefix ? `${prefix}/${item.name}` : item.name;
      if (item.id === null) out.push(...(await listAll(bucket, path)));
      else out.push({ path, created: item.created_at, size: item.metadata?.size ?? 0 });
    }
    if (data.length < 1000) return out;
  }
}

async function referenced() {
  const refs = { audio: new Set(), artwork: new Set() };
  const pages = async (table, columns) => {
    const rows = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await db.from(table).select(columns).range(from, from + 999);
      if (error) throw new Error(`read ${table}: ${error.message}`);
      rows.push(...data);
      if (data.length < 1000) return rows;
    }
  };
  for (const s of await pages("songs", "audio_path, artwork_path")) {
    if (s.audio_path) refs.audio.add(s.audio_path);
    if (s.artwork_path) refs.artwork.add(s.artwork_path);
  }
  for (const a of await pages("albums", "artwork_path")) if (a.artwork_path) refs.artwork.add(a.artwork_path);
  for (const a of await pages("artists", "image_path")) if (a.image_path) refs.artwork.add(a.image_path);
  return refs;
}

try {
  const refs = await referenced();
  const cutoff = Date.now() - minAgeHours * 3600e3;
  let total = 0;
  for (const bucket of ["audio", "artwork"]) {
    const objects = await listAll(bucket);
    const orphans = objects.filter((o) => !refs[bucket].has(o.path) && Date.parse(o.created) < cutoff);
    const young = objects.filter((o) => !refs[bucket].has(o.path) && Date.parse(o.created) >= cutoff).length;
    console.log(`${bucket}: ${objects.length} objects, ${objects.length - orphans.length - young} referenced, ${orphans.length} orphaned${young ? `, ${young} newer than ${minAgeHours} h (left alone)` : ""}`);
    for (const o of orphans) console.log(`  ${o.path}  (${(o.size / 1024).toFixed(0)} KB, ${o.created})`);
    if (remove && orphans.length) {
      for (let i = 0; i < orphans.length; i += 100) {
        const { error } = await db.storage.from(bucket).remove(orphans.slice(i, i + 100).map((o) => o.path));
        if (error) throw new Error(`remove from ${bucket}: ${error.message}`);
      }
      console.log(`  deleted ${orphans.length}`);
    }
    total += orphans.length;
  }
  if (!remove && total) console.log("\nNothing deleted. Run again with --delete to remove the orphans listed.");
  if (!total) console.log("\nNo orphaned media.");
} catch (e) {
  console.error(`Failed: ${e.message}`);
  process.exit(1);
}
