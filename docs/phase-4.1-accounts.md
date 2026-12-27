# Phase 4.1: User accounts

**Status:** done on 2026-12-24. Tested against the real Supabase project on the production build.

| Check | Result |
|---|---|
| Account test (`docs/screens/phase-4.1/auth-test.mjs`) | **84/84** |
| Landing page before/after (`docs/screens/phase-4.1/landing-capture.mjs`) | **pixel-identical** at 1440×900 and 390×844; same text, layout and headers; still sets no cookies |
| Phase 3.5 playback test, re-run | 58/58 |
| `tsc`, `eslint`, `next build` | clean; `/` is still partially prerendered |
| Page errors, console errors, server log | none (apart from expected "link expired" notices from the tests) |
| Leftover test users or profiles | none |

## What was built

The project already used **Supabase Auth** for /admin, so accounts use the same system and the same cookie sessions.

| Page | What it does |
|---|---|
| `/signup` | Name (optional), email, password, repeated password. Sends a confirmation email; the account is active once confirmed. |
| `/login` | Email and password. Returns to the page you came from (`?next=`). |
| `/account` (protected) | Greeting, edit display name, email, member since, last sign-in, change password, sign out, sign out on all devices. |
| `/account/password` (protected) | Change password: needs the current one; signs out other devices. |
| `/forgot-password` | Requests a reset link. The answer is the same whether or not the email has an account. |
| `/reset-password` | Opened from the reset email: choose a new password without the old one (for 30 min); signs out other devices. |
| `/auth/confirm` | Where email links land (sign-up confirmation, reset). Handles Supabase's default links (`?code=`) and custom-template links (`?token_hash=&type=`). |

- The header's profile icon now links to `/account`. Signed-out visitors are sent to sign in, then brought back. It looks exactly as before.
- All account pages live inside the site layout, so the header and music player stay, and **music keeps playing** while signing in.
- The design matches the site: charcoal, one typeface at one size, hairline fields, dusty pink only for focus, errors and hover.

## Requirements

| # | Requirement | How it was verified |
|---|---|---|
| 1 | Signup | Every validation rule (empty, bad email, short or long password, mismatch, password = email, name too long) is checked **on the server** and shown next to its field. A valid form reaches Supabase and its answer is shown. Account creation, the profile row and email confirmation through `/auth/confirm` were tested end to end. |
| 2 | Login | Correct password → account page. A wrong password and an unknown email give the **same** message. An unconfirmed account is told to confirm and offered a new link. Signed-in visitors are forwarded from `/login`. |
| 3 | Logout | The cookie is removed and the account page is protected again. "Sign out on all devices" signs out a second browser too. |
| 4 | Session management | Sessions persist across reloads and a **full browser restart**. A password change or reset signs out other devices. A **used or expired email link is refused**. |
| 5 | Protected routes | `/account` and `/account/password` redirect signed-out visitors to `/login?next=…` (HTTP 307) and come back after sign-in. Ordinary accounts can't open `/admin`. |
| 6 | Password recovery | Reset request → email link → new password (weak ones refused) → signed in. The old link can't be reused. A normal session can't use the reset page to skip the current password. |
| 7 | Validation | Shared rules (`src/lib/account-validation.ts`): email format, 8–72 bytes for passwords, not the email, display name ≤ 60 characters with no control characters. **Redirect targets are checked:** `next=//evil…`, `https://evil…` and `/\evil…` all stay on the site. |
| 8 | Secure sessions | See below. |
| 9 | Error and loading states | Errors are plain sentences, focused for keyboard and screen-reader users, with typed values kept (never passwords). While a form submits, its button is disabled and says "Signing in…" and the form is marked busy. Pages stream a hairline skeleton while loading. Link problems explain themselves. |
| 10 | Database | A new `profiles` table (display name), created for every account by a trigger and deleted with it. Row Level Security: users read only their own row and can change only their display name; other users' rows, inserts and other columns are refused; anonymous visitors can't read it. All checked directly against the database. |

### Session security
- **Cookies** are `HttpOnly` (unreadable by page scripts), `Secure` in production and `SameSite=Lax`. They are persistent, rotated by the proxy on account and admin pages, and the account pages are `private, no-store, noindex`. Before this phase the admin's cookies were readable by scripts (`@supabase/ssr` defaults); that is fixed for admin too.
- **Sign-outs take effect immediately.** Testing showed that signing out elsewhere leaves the other device's access token valid for up to an hour. A small database function (`session_is_active`, second migration) now lets the proxy, pages and actions refuse a revoked session at once, and the proxy clears its cookies.
- **No account enumeration.** The same answers come back for unknown and existing emails on sign-in, sign-up, resend and reset. Testing found one leak: the reset form said "too many attempts" only for accounts that exist (Supabase's per-account email limit). It now answers generically.
- Server Actions get Next's built-in origin check. Supabase's own rate limits apply.

## Database changes (applied with your approval)

- `20261223000100_profiles.sql`: the `profiles` table, trigger, RLS and column grants. Existing accounts got a profile.
- `20261224000100_session_check.sql`: the read-only `session_is_active()` function, callable by signed-in users only.

## Before going live: email

Your Supabase project requires email confirmation, and its built-in email service **only delivers to your project's team members, at a very low rate**. Real visitors couldn't receive confirmation or reset emails until you change one of these:

1. **Set up custom SMTP** (recommended): Supabase Dashboard → Authentication → Emails → SMTP settings, using a provider such as Resend, Postmark or SES.
2. **Add your site's URL to the redirect allow-list**: Authentication → URL Configuration. Set the Site URL and add `https://<your-domain>/auth/confirm`. Also set `SITE_URL=https://<your-domain>` in the deployment's environment. Locally, `http://localhost:3000/auth/confirm` is needed for links to work.
3. Optionally, switch the email templates to the `token_hash` form (`{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=signup`). Then links also work when opened in a different browser.

The site already handles every outcome: confirmations, expired links, links opened in another browser, rate limits, and refused addresses.

## How it was tested (no emails sent)

As agreed:
- No email was sent to anyone.
- The sign-up form was tested for validation and its real call to Supabase, which refuses test domains.
- Test accounts got their confirmation and reset links from Supabase's admin API instead of email, and those links were opened through the site's own `/auth/confirm`.
- Everything else ran through the real UI in headless Edge with real mouse and keyboard input, including:
  - a second, separate browser as "another device";
  - a full browser restart for session persistence.
- All test users were deleted afterwards (profiles removed with them).

Run the tests again with:

```
npx next build && npx next start -p 3123
node docs/screens/phase-4.1/auth-test.mjs
node docs/screens/phase-4.1/landing-capture.mjs after   # compare with landing-before-*.png
```

Screenshots are in `docs/screens/phase-4.1/`: signup errors, account, signed out, signing in, reset password, and mobile sign-in, sign-up and account.

## Files

- **New, server:**
  - `src/server/accounts.ts`
  - `src/server/session-cookies.ts`
  - `src/lib/account-validation.ts`
  - `src/app/(site)/_account/actions.ts` and `form-state.ts`
  - `src/app/auth/confirm/route.ts`
- **New, pages:** `src/app/(site)/login`, `signup`, `forgot-password`, `reset-password`, `account`, `account/password`
- **New, components:** `src/components/account/AccountForms.tsx`, `AccountShell.tsx` and `account.css`
- **Changed:**
  - `src/proxy.ts`: account routes, hardened cookies, revoked-session check
  - `src/server/auth.ts`: hardened cookies, revoked-session check
  - `src/components/ui/ProfileButton.tsx`: now a link, same look

## Not in this phase

- No playlists or personalization.
- No social logins.
- No account deletion page (an admin can delete a user in Supabase, which also removes the profile).
- The header doesn't change when signed in: it stays static to keep the landing page unchanged.
