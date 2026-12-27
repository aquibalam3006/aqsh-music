import type { EmailOtpType } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { safeNext } from "@/lib/account-validation";
import { claimUsername } from "@/server/accounts";
import { sessionClient } from "@/server/auth";

/*
 * Where links in auth emails land (sign-up confirmation, password reset).
 *
 *   ?code=…                     Supabase's default email templates: Supabase has
 *                               verified the link and passes a one-time code
 *                               (PKCE), exchanged here for a session.
 *   ?token_hash=…&type=…        Custom templates (recommended for server-side
 *                               auth): the link is verified here.
 *   &next=/path                 Where to go afterwards (same-site paths only).
 *
 * Success sets the session cookies and redirects; a reset goes on to choose a
 * new password. Failure (expired, already used, opened in another browser)
 * goes to the sign-in page with an explanation.
 */

const TYPES: EmailOtpType[] = ["signup", "email", "recovery", "invite", "magiclink", "email_change"];
const noStore = { "Cache-Control": "private, no-store" };

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const code = params.get("code");
  const tokenHash = params.get("token_hash");
  const type = params.get("type") as EmailOtpType | null;
  let next = safeNext(params.get("next"), "/account");
  // A reset link always continues to the new-password page.
  if (type === "recovery") next = "/reset-password";
  if (next.startsWith("/reset-password")) next = "/reset-password";

  const to = (path: string) => {
    const res = NextResponse.redirect(new URL(path, request.nextUrl.origin));
    for (const [k, v] of Object.entries(noStore)) res.headers.set(k, v);
    return res;
  };

  // Supabase reports link problems (e.g. expired) in the query when it redirects here.
  if (params.get("error") || params.get("error_code")) return to("/login?error=link-expired");

  try {
    const db = await sessionClient();
    if (tokenHash && type && TYPES.includes(type)) {
      const { data, error } = await db.auth.verifyOtp({ type, token_hash: tokenHash });
      if (!error && data.user && type === "signup" && !(await claimUsername(db, data.user))) return to("/account/details?notice=username-taken");
      if (!error) return to(next === "/account" && type === "signup" ? "/account?notice=welcome" : next);
      console.warn("[auth/confirm] verifyOtp:", error.code ?? error.message);
      return to("/login?error=link-expired");
    }
    if (code) {
      const { error } = await db.auth.exchangeCodeForSession(code);
      if (!error) return to(next);
      // Typically: the link was opened in a different browser than the one that asked for it.
      // Supabase has already confirmed the address by then, so signing in works.
      console.warn("[auth/confirm] exchangeCode:", error.code ?? error.message);
      return to("/login?error=link-other-browser");
    }
  } catch (error) {
    console.error("[auth/confirm]", error);
  }
  return to("/login?error=link-expired");
}
