// Create an admin account for /admin, or promote an existing account to admin.
//
//   npm run admin:create -- you@example.com            asks for a password (new accounts only)
//   npm run admin:create -- you@example.com --revoke   removes admin rights
//
// Admin rights live in the user's app_metadata.role, which only the secret key can set:
// users cannot grant it to themselves. Reads SUPABASE_URL and SUPABASE_SECRET_KEY from .env.local.
// The password can also come from the ADMIN_PASSWORD environment variable (for scripts).
import { createClient } from "@supabase/supabase-js";
import { existsSync } from "node:fs";
import { createInterface } from "node:readline";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");
const env = (...names) => names.map((n) => process.env[n]?.trim()).find(Boolean);
const URL_ = env("SUPABASE_URL");
const SECRET_KEY = env("SUPABASE_SECRET_KEY", "SUPABASE_SERVICE_ROLE_KEY");
const [email, flag] = process.argv.slice(2);

if (!URL_ || !SECRET_KEY) {
  console.error("Missing SUPABASE_URL or SUPABASE_SECRET_KEY in .env.local.");
  process.exit(2);
}
if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
  console.error("Usage: npm run admin:create -- you@example.com [--revoke]");
  process.exit(2);
}
const revoke = flag === "--revoke";

/** Read a line without echoing it (falls back to plain input when stdin is not a terminal). */
function askHidden(question) {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    const write = rl._writeToOutput?.bind(rl);
    rl._writeToOutput = (s) => (s.startsWith(question) ? write?.(s) : write?.(""));
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write("\n");
      resolve(answer);
    });
  });
}

const admin = createClient(URL_, SECRET_KEY, { auth: { persistSession: false, autoRefreshToken: false } });

async function findUser(address) {
  const target = address.toLowerCase();
  for (let page = 1; ; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw error;
    const hit = data.users.find((u) => u.email?.toLowerCase() === target);
    if (hit || data.users.length < 200) return hit ?? null;
  }
}

try {
  const existing = await findUser(email);
  if (existing) {
    const app_metadata = { ...existing.app_metadata, role: revoke ? null : "admin" };
    const { error } = await admin.auth.admin.updateUserById(existing.id, { app_metadata });
    if (error) throw error;
    console.log(revoke ? `Removed admin rights from ${email}.` : `${email} is now an admin.`);
  } else if (revoke) {
    console.log(`No account for ${email}; nothing to revoke.`);
  } else {
    let password = process.env.ADMIN_PASSWORD ?? (await askHidden("Password for the new admin (12+ characters): "));
    if (password.length < 12) {
      console.error("Use at least 12 characters.");
      process.exit(1);
    }
    const { error } = await admin.auth.admin.createUser({ email, password, email_confirm: true, app_metadata: { role: "admin" } });
    password = "";
    if (error) throw error;
    console.log(`Created admin ${email}. Sign in at /admin/login.`);
  }
  console.log("If the account is signed in already, sign out and back in to pick up the change.");
} catch (e) {
  console.error(`Failed: ${e.message ?? e}`);
  process.exit(1);
}
