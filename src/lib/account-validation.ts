/**
 * Account form rules, shared by the Server Actions (the authority) and the
 * forms (as HTML attributes, for instant feedback). Supabase Auth enforces
 * its own rules again (e.g. the project's minimum password length).
 */

export const PASSWORD_MIN = 8;
/** bcrypt, used by Supabase Auth, ignores bytes past 72: refuse rather than silently truncate. */
export const PASSWORD_MAX_BYTES = 72;
export const DISPLAY_NAME_MAX = 60;
export const EMAIL_MAX = 254;

export type FieldErrors = Partial<
  Record<"email" | "password" | "confirm" | "displayName" | "current" | "username" | "avatar" | "name" | "understood" | "code", string>
>;

const EMAIL = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/;

export function checkEmail(raw: unknown): { email: string } | { error: string } {
  const email = String(raw ?? "").trim().toLowerCase();
  if (!email) return { error: "Enter your email address." };
  if (email.length > EMAIL_MAX || !EMAIL.test(email)) return { error: "Enter a valid email address, like name@example.com." };
  return { email };
}

/** The code from a sign-in or confirmation email: 6 digits, or up to 10 if the project is set so. Spaces are fine. */
export function checkEmailCode(raw: unknown): { code: string } | { error: string } {
  const code = String(raw ?? "").replace(/[\s-]/g, "");
  if (!code) return { error: "Enter the code from the email." };
  if (!/^\d{6,10}$/.test(code)) return { error: "The code is only digits, 6 or more. Check the email again." };
  return { code };
}

/** Rules for a new password: length, not blank, not the email. */
export function checkNewPassword(password: string, email?: string): string | null {
  if (!password) return "Choose a password.";
  if (password.trim().length === 0) return "A password can't be only spaces.";
  if (password.length < PASSWORD_MIN) return `Use at least ${PASSWORD_MIN} characters.`;
  if (new TextEncoder().encode(password).length > PASSWORD_MAX_BYTES) return "That password is too long. Use at most 72 characters.";
  if (email && password.trim().toLowerCase() === email.toLowerCase()) return "Don't use your email address as your password.";
  return null;
}

/** Trimmed, inner whitespace collapsed; null when blank. */
export function checkDisplayName(raw: unknown): { name: string | null } | { error: string } {
  const name = String(raw ?? "").replace(/\s+/g, " ").trim();
  if (!name) return { name: null };
  if (/[\u0000-\u001f\u007f]/.test(name)) return { error: "Use letters, numbers and ordinary punctuation." };
  if (name.length > DISPLAY_NAME_MAX) return { error: `Keep it under ${DISPLAY_NAME_MAX} characters.` };
  return { name };
}

/**
 * Where to go after signing in. Only same-site paths: "/x" but never "//host"
 * or "/\host" (open-redirect tricks), and never back to an auth page.
 */
export function safeNext(raw: unknown, fallback = "/account"): string {
  const next = typeof raw === "string" ? raw.trim() : "";
  if (!next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\") || /[\u0000-\u001f]/.test(next)) return fallback;
  const path = next.split(/[?#]/)[0];
  if (["/login", "/signup", "/forgot-password", "/reset-password"].includes(path) || path.startsWith("/auth/")) return fallback;
  return next;
}
