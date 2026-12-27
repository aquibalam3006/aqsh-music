# Phase 5.5: Final QA and production readiness

**Verdict (2026-12-26): the site is ready for a staging deploy, not for a public launch.** The code passes its tests. A public launch waits on the owner's setup under "Before going live", and on testing search against the real YouTube API.

Everything ran against `next build` + `next start` on localhost, with the real Supabase project and headless Edge.

## Feature report

| # | Area | Result | Evidence |
|---|---|---|---|
| 1–3 | Landing layout, fog and dusty pink theme, floating composition | Pass | Pixel-identical to the approved captures (0 differing bytes, desktop and mobile) |
| 4–8 | Entrance, floating, parallax, hover, scroll and drag | Pass | `phase-5.5/motion-test.mjs` 10/10, about 125 fps |
| 9 | Music player | Pass | 3.4: 71/71 (a), 3.5: 58/58 |
| 10–11 | Admin, song upload, audio storage | Pass | 3.2: 67/67, 3.3: all checks passed |
| 12b | Sign-in with an emailed code | Pass | `phase-5.5/otp-test.mjs` 12/12 with codes from the admin API. On 2026-12-27, with Gmail SMTP set up, the owner received a real code and signed in. Real delivery of the confirm-signup and reset-password emails is not confirmed yet |
| 12 | Sign-up, sign-in, sessions | Pass | 4.1: 85/85. Real emails were not sent |
| 13 | Profile and preferences | Pass | 4.2: 98/98 (b) |
| 14 | Spotify and YouTube search | Spotify pass, **YouTube untested** | 4.3 against stand-in servers, and the real Spotify API: search, artwork and playback in Spotify's player. YouTube has no key yet |
| 15 | Playlists | Pass | 4.4: 81/81 (a) |
| 16 | 20-song threshold | Pass | 5.1: 25/25 (b) |
| 17 | Personalized hero | Pass | 5.2: 35/35, 5.3: 45/45 |
| 18 | Responsive | Pass | 72 page and screen combinations, 320 to 1920 px: no overflow, worst layout shift 0.0015 |
| 19 | Security and access control | Pass | `phase-5.5/security-test.mjs` 34/34, `outage-test.mjs` 5/5, `npm audit` 0 vulnerabilities |
| 20 | Performance and accessibility | Pass with limits | See below |
| – | All of it together | Pass | 4.5: 46/46 |

Suites without a mark ran on the final build. (a) ran before the security headers and the outage fix. (b) ran after the headers, before the outage fix. The integration suite, which covers accounts, search, playlists and the player together, was repeated on the final build.

## Fixed in this phase

1. **Player: an old error stayed on screen.** After a loading error, hovering over Play reloaded the song without clearing the message. This came from Phase 5.4. Only pressing Play retries now.
2. **Accounts: a brief Supabase failure sent signed-in listeners to the sign-in page.** The check is now retried twice, then the page offers "Try again". The session is kept.
3. **No security headers.** Added protection against framing and content sniffing, plus referrer, permissions and HTTPS-only policies. `X-Powered-By` is gone.

Some older tests were also corrected, because they expected full-size image addresses, didn't wait for the page to be ready, or signed the test browser out.

## Remaining issues

- **One unexplained test result.** In two runs of the profile suite, the browser reopened for listener A showed listener B's account. It has not come back: 390 mixed requests, 12 browser restarts and the later full run, which now checks this directly, showed no mix-up. No cause was found in the site's code, but none was proven in the test either. Watch for it on staging.
- **Unstable connection during testing.** Node's connections from this computer to Supabase sometimes dropped (`fetch failed`, a TLS error) while other requests got through. Some suites had to be repeated. Check the server log on staging for the same error.
- **Slowest page load.** Largest content appeared after up to 5.5 s, with the browser cache off and another suite running. Measure again on the real host.
- **Accessibility.** Control sizes, keyboard focus on player controls and reduced motion were checked. Screen readers and colour contrast were not.
- **Header links** are 20–23 px tall on desktop; 24 px would change the design.
- **Default hero artwork** is placeholder art whose Play is visual only. Real songs play from the player and the personalized hero.
- **Search limits and caches** live in one server's memory. With several servers, each would count separately.
- **Browsers.** Only Edge (Chromium) was tested, not Safari, Firefox or real phones.

## Before going live (owner)

1. Add `YOUTUBE_API_KEY`, then run the 4.3 suite again.
2. Set up email as described in `docs/setup-email.md`, and test the code, sign-up and password-reset emails.
3. Set `SITE_URL`, and add the domain to Supabase's redirect allow-list.
4. Create the admin account: `npm run admin:create -- <email>`. Done for the owner on 2026-12-26, with a short password: change it before launch.
5. Upload the real songs. The catalogue is empty.
6. Deploy to staging over HTTPS, and check it on a real iPhone and Android phone.
