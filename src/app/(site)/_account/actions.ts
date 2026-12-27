"use server";

import { createClient, type AuthError } from "@supabase/supabase-js";
import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  checkDisplayName,
  checkEmail,
  checkEmailCode,
  checkNewPassword,
  safeNext,
  type FieldErrors,
} from "@/lib/account-validation";
import { checkUsername } from "@/lib/profile-validation";
import { claimUsername, getAccount, hasRecoverySession, siteOrigin, usernameFree } from "@/server/accounts";
import { sessionClient } from "@/server/auth";
import { publishableKey, SupabaseConfigError, supabaseUrl } from "@/server/env";
import type { AuthFormState } from "./form-state";

/*
 * Listener account actions. Each validates its input here (the forms' HTML
 * rules are only a convenience) and talks to Supabase Auth through the
 * visitor's own cookie session. Messages never reveal whether an email has an
 * account: sign-up, reset and resend answer the same either way, and sign-in
 * gives one message for a wrong email or a wrong password.
 */

const bad = (message: string, extra: Partial<AuthFormState> = {}): AuthFormState => ({ status: "error", message, at: Date.now(), ...extra });
const ok = (message: string, extra: Partial<AuthFormState> = {}): AuthFormState => ({ status: "ok", message, at: Date.now(), ...extra });
const invalid = (fieldErrors: FieldErrors, values?: Record<string, string>) =>
  bad("Check the highlighted fields.", { fieldErrors, values });

const RATE_LIMITED = "Too many attempts. Wait a few minutes, then try again.";

/** Supabase Auth errors → messages for people. Unknown ones are logged and reported generically. */
function authMessage(error: AuthError, context: string): string {
  switch (error.code) {
    case "over_request_rate_limit":
    case "over_email_send_rate_limit":
    case "over_sms_send_rate_limit":
      return RATE_LIMITED;
    case "weak_password":
      return "That password is too easy to guess. Use a longer one, mixing words, numbers or symbols.";
    case "same_password":
      return "That's your current password. Choose a new one.";
    case "email_address_invalid":
      return "That email address can't be used. Try another one.";
    case "email_address_not_authorized":
    case "email_provider_disabled":
      return "We can't send email to that address right now, so accounts can't be created with it yet.";
    case "otp_disabled":
    case "signup_disabled":
      return "New accounts can't be created right now.";
    case "session_not_found":
    case "session_expired":
    case "refresh_token_not_found":
      return "Your session has ended. Sign in again.";
  }
  if (error.status === 429) return RATE_LIMITED;
  console.error(`[account] ${context}:`, error.code ?? error.status, error.message);
  return "Something went wrong on our side. Try again in a moment.";
}

/** Expected configuration problems become a message; anything else is logged. */
function failed(error: unknown, context: string): AuthFormState {
  if (error instanceof SupabaseConfigError) return bad("Accounts aren't available: the site isn't connected to its database.");
  console.error(`[account] ${context}:`, error);
  return bad("Something went wrong on our side. Try again in a moment.");
}

/**
 * Two kinds of limit. Per visitor (IP): say so. Per account ("an email was sent to this address
 * moments ago"): only accounts that exist hit it, so answering differently would reveal which
 * emails have accounts. Treat it like success: the owner already has a fresh email.
 */
const emailLimited = (e: AuthError) => e.code === "over_email_send_rate_limit";
const requestLimited = (e: AuthError) => !emailLimited(e) && (e.code === "over_request_rate_limit" || e.status === 429);

const confirmUrl = async (next: string) => `${await siteOrigin()}/auth/confirm?next=${encodeURIComponent(next)}`;

// ---------------------------------------------------------------------------
// Sign up
// ---------------------------------------------------------------------------

export async function signUp(_prev: AuthFormState, fd: FormData): Promise<AuthFormState> {
  const values = {
    displayName: String(fd.get("displayName") ?? ""),
    username: String(fd.get("username") ?? "").trim(),
    email: String(fd.get("email") ?? "").trim(),
  };
  const password = String(fd.get("password") ?? "");
  const confirm = String(fd.get("confirm") ?? "");
  const next = safeNext(fd.get("next"));

  const errors: FieldErrors = {};
  const email = checkEmail(values.email);
  if ("error" in email) errors.email = email.error;
  const name = checkDisplayName(values.displayName);
  if ("error" in name) errors.displayName = name.error;
  else if (!name.name) errors.displayName = "Enter your name.";
  const user = checkUsername(values.username);
  if ("error" in user) errors.username = user.error;
  else if (!user.username) errors.username = "Choose a username.";
  const pw = checkNewPassword(password, "email" in email ? email.email : undefined);
  if (pw) errors.password = pw;
  else if (confirm !== password) errors.confirm = "The two passwords don't match.";
  if (Object.keys(errors).length || "error" in email || "error" in name || "error" in user || !user.username) return invalid(errors, values);

  let signedIn = false;
  try {
    if (!(await usernameFree(user.username))) return invalid({ username: "That username is taken. Try another one." }, values);
    const db = await sessionClient();
    const { data, error } = await db.auth.signUp({
      email: email.email,
      password,
      options: { emailRedirectTo: await confirmUrl(next), data: { display_name: name.name ?? "", username: user.username } },
    });
    if (error) {
      const message = authMessage(error, "sign up");
      return bad(message, { values, fieldErrors: error.code === "weak_password" ? { password: message } : error.code === "email_address_invalid" ? { email: message } : undefined });
    }
    // With email confirmation off, Supabase signs the new user in straight away.
    signedIn = Boolean(data.session);
    if (data.session && data.user) await claimUsername(db, data.user);
  } catch (error) {
    return failed(error, "sign up");
  }
  if (signedIn) redirect(next);
  // Same answer for a new address and one that already has an account.
  return ok(`We sent a code to ${email.email}. Enter it to finish creating your account.`, {
    code: "check-email",
    values: { email: email.email },
  });
}

// ---------------------------------------------------------------------------
// Sign in / out
// ---------------------------------------------------------------------------

export async function signIn(_prev: AuthFormState, fd: FormData): Promise<AuthFormState> {
  const values = { email: String(fd.get("email") ?? "").trim() };
  const password = String(fd.get("password") ?? "");
  const next = safeNext(fd.get("next"));
  const email = checkEmail(values.email);
  const errors: FieldErrors = {};
  if ("error" in email) errors.email = email.error;
  if (!password) errors.password = "Enter your password.";
  if (Object.keys(errors).length || "error" in email) return invalid(errors, values);

  try {
    const db = await sessionClient();
    const { error } = await db.auth.signInWithPassword({ email: email.email, password });
    if (error) {
      if (error.code === "email_not_confirmed") {
        return bad("Confirm your email address first: enter the code we emailed you.", { code: "unconfirmed", values: { email: email.email } });
      }
      if (error.code === "invalid_credentials" || error.status === 400) return bad("Email or password is incorrect.", { values });
      return bad(authMessage(error, "sign in"), { values });
    }
  } catch (error) {
    return failed(error, "sign in");
  }
  redirect(next);
}

/**
 * The code from the confirmation email, which finishes creating an account. It comes with what was
 * typed when signing up: Supabase keeps the *first* sign-up's password for an unconfirmed address,
 * which may be an earlier attempt's, or somebody else's who doesn't own the address. Entering the
 * code proves who owns it, so their password is the one that counts from here on.
 */
export async function verifyEmailCode(_prev: AuthFormState, fd: FormData): Promise<AuthFormState> {
  let next = safeNext(fd.get("next"));
  const email = checkEmail(fd.get("email"));
  if ("error" in email) return bad(email.error);
  const code = checkEmailCode(fd.get("code"));
  if ("error" in code) return invalid({ code: code.error });
  try {
    const db = await sessionClient();
    const { data, error } = await db.auth.verifyOtp({ email: email.email, token: code.code, type: "email" });
    if (error || !data.user) {
      if (!error || error.code === "otp_expired" || error.status === 403) return invalid({ code: "That code is wrong or has expired. Check it, or ask for a new one." });
      return bad(authMessage(error, "verify code"));
    }
    const typed = String(fd.get("password") ?? "");
    const password = checkNewPassword(typed, email.email) ? randomBytes(32).toString("base64url") : typed;
    const set = await db.auth.updateUser({ password });
    if (set.error && set.error.code !== "same_password") {
      await db.auth.signOut({ scope: "local" }).catch(() => {});
      return bad(authMessage(set.error, "verify code, set password"));
    }
    const got = await claimUsername(db, data.user, { username: fd.get("username"), displayName: fd.get("displayName") });
    if (!got) next = "/account/details?notice=username-taken";
    else if (next === "/account") next = "/account?notice=welcome";
  } catch (error) {
    return failed(error, "verify code");
  }
  redirect(next);
}

export async function signOut(fd: FormData): Promise<void> {
  // "everywhere" ends every session of this account (other browsers and devices too).
  const scope = fd.get("scope") === "global" ? "global" : "local";
  try {
    const db = await sessionClient();
    await db.auth.signOut({ scope });
  } catch (error) {
    console.error("[account] sign out:", error);
  }
  redirect(`/login?notice=${scope === "global" ? "signed-out-everywhere" : "signed-out"}`);
}

// ---------------------------------------------------------------------------
// Email links: resend confirmation, password reset
// ---------------------------------------------------------------------------

export async function resendConfirmation(_prev: AuthFormState, fd: FormData): Promise<AuthFormState> {
  const email = checkEmail(fd.get("email"));
  if ("error" in email) return bad(email.error);
  try {
    const db = await sessionClient();
    const { error } = await db.auth.resend({ type: "signup", email: email.email, options: { emailRedirectTo: await confirmUrl("/account") } });
    if (error && requestLimited(error)) return bad(RATE_LIMITED);
    if (error && !emailLimited(error)) authMessage(error, "resend confirmation"); // logged; the answer stays the same
  } catch (error) {
    return failed(error, "resend confirmation");
  }
  return ok(`If ${email.email} is waiting for confirmation, a new code is on its way.`, { code: "sent" });
}

export async function requestPasswordReset(_prev: AuthFormState, fd: FormData): Promise<AuthFormState> {
  const values = { email: String(fd.get("email") ?? "").trim() };
  const email = checkEmail(values.email);
  if ("error" in email) return invalid({ email: email.error }, values);
  try {
    const db = await sessionClient();
    const { error } = await db.auth.resetPasswordForEmail(email.email, { redirectTo: await confirmUrl("/reset-password") });
    if (error && requestLimited(error)) return bad(RATE_LIMITED, { values });
    if (error && !emailLimited(error)) authMessage(error, "password reset"); // logged; the answer stays the same
  } catch (error) {
    return failed(error, "password reset");
  }
  return ok(`If an account uses ${email.email}, we've sent it a link to choose a new password. It works once and expires in an hour.`, {
    code: "sent",
    values: { email: email.email },
  });
}

// ---------------------------------------------------------------------------
// Signed-in: password and profile
// ---------------------------------------------------------------------------

/**
 * Set a new password. Coming from a reset email (a recovery session), the new
 * password is enough; otherwise the current one is checked first, so an
 * unattended signed-in browser can't be used to take the account over.
 * Afterwards, every other session of the account is signed out.
 */
export async function updatePassword(_prev: AuthFormState, fd: FormData): Promise<AuthFormState> {
  const password = String(fd.get("password") ?? "");
  const confirm = String(fd.get("confirm") ?? "");
  const current = String(fd.get("current") ?? "");
  let target = "/account?notice=password-changed";
  try {
    const session = await getAccount();
    if (!session) return bad("Your session has ended. Request a new reset link, or sign in again.");
    const { account, db } = session;
    const recovering = await hasRecoverySession(db);

    const errors: FieldErrors = {};
    if (!recovering && !current) errors.current = "Enter your current password.";
    const pw = checkNewPassword(password, account.email);
    if (pw) errors.password = pw;
    else if (confirm !== password) errors.confirm = "The two passwords don't match.";
    if (Object.keys(errors).length) return invalid(errors);

    if (!recovering) {
      // Check the current password without touching this browser's session cookies.
      const probe = createClient(supabaseUrl(), publishableKey(), { auth: { persistSession: false, autoRefreshToken: false } });
      const check = await probe.auth.signInWithPassword({ email: account.email, password: current });
      if (check.error) {
        if (check.error.code === "invalid_credentials") return invalid({ current: "That isn't your current password." });
        return bad(authMessage(check.error, "check current password"));
      }
      await probe.auth.signOut({ scope: "local" }).catch(() => {});
    }

    const { error } = await db.auth.updateUser({ password });
    if (error) {
      const message = authMessage(error, "update password");
      return bad(message, { fieldErrors: error.code === "weak_password" || error.code === "same_password" ? { password: message } : undefined });
    }
    await db.auth.signOut({ scope: "others" }).catch(() => {});
    if (recovering) target = "/account?notice=password-reset";
  } catch (error) {
    return failed(error, "update password");
  }
  redirect(target);
}

export async function updateProfile(_prev: AuthFormState, fd: FormData): Promise<AuthFormState> {
  const values = { displayName: String(fd.get("displayName") ?? ""), username: String(fd.get("username") ?? "") };
  const name = checkDisplayName(values.displayName);
  const user = checkUsername(values.username);
  const errors: FieldErrors = {};
  if ("error" in name) errors.displayName = name.error;
  if ("error" in user) errors.username = user.error;
  if ("error" in name || "error" in user) return invalid(errors, values);
  try {
    const session = await getAccount();
    if (!session) return bad("Your session has ended. Sign in again.", { code: "signed-out" });
    // Runs as the user: Row Level Security only lets them change their own profile.
    const { error } = await session.db
      .from("profiles")
      // A public profile is reached by its username: without one it goes private.
      .update({ display_name: name.name, username: user.username, ...(user.username ? {} : { is_public: false }) })
      .eq("id", session.account.id);
    if (error) {
      // 23505: unique violation. The only unique column a listener can set is the username.
      if (error.code === "23505") return invalid({ username: "That username is taken. Try another one." }, values);
      console.error("[account] update profile:", error.message);
      return bad("Your profile couldn't be saved. Try again in a moment.", { values });
    }
  } catch (error) {
    return failed(error, "update profile");
  }
  revalidatePath("/account", "layout");
  return ok("Saved.", { values: { displayName: name.name ?? "", username: user.username ?? "" } });
}
