// Removes what an interrupted playlist-test.mjs run left behind (its listeners, songs, files, artist).
//   node docs/screens/phase-4.4/cleanup.mjs
import { createClient } from "@supabase/supabase-js";
process.loadEnvFile(".env.local");
const s = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } });
const { data: u } = await s.auth.admin.listUsers({ perPage: 1000 });
const users = u.users.filter((x) => /^(playlist-test-|q44-)/.test(x.email ?? ""));
for (const x of users) await s.auth.admin.deleteUser(x.id);
const { data: songs } = await s.from("songs").select("id, slug").like("slug", "playlist-%");
for (const song of songs ?? []) {
  const { data } = await s.storage.from("audio").list(`songs/${song.id}`);
  const files = (data ?? []).filter((o) => o.id !== null).map((o) => `songs/${song.id}/${o.name}`);
  if (files.length) await s.storage.from("audio").remove(files);
  await s.from("songs").delete().eq("id", song.id);
}
const { data: artists } = await s.from("artists").select("id").like("slug", "playlist-artist-%");
for (const a of artists ?? []) await s.from("artists").delete().eq("id", a.id);
console.log(JSON.stringify({ users: users.length, songs: songs?.length ?? 0, artists: artists?.length ?? 0 }));
