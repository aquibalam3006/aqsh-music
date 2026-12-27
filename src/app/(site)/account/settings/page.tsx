import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { AccountShell, FormSkeleton } from "@/components/account/AccountShell";
import { SignOutForms } from "@/components/account/AccountForms";
import { PlaybackPrefsForm } from "@/components/account/ProfileForms";
import { requireAccount } from "@/server/accounts";

export const metadata: Metadata = { title: "Settings", robots: { index: false } };

/** How the site behaves for this listener, and their session. The account itself is under Account. */
async function Settings() {
  const { account } = await requireAccount("/account/settings");
  return (
    <>
      <section className="account-section" id="playback" aria-labelledby="playback-h">
        <h2 id="playback-h" className="account-section-title">
          Playback
        </h2>
        <PlaybackPrefsForm prefs={account.prefs} />
      </section>

      <section className="account-section" aria-labelledby="more-h">
        <h2 id="more-h" className="account-section-title">
          More
        </h2>
        <dl className="account-dl">
          <dt>Your taste</dt>
          <dd>
            <Link href="/account/preferences" className="account-link">
              Favourite artists, genres and moods
            </Link>
          </dd>
          <dt>Visibility</dt>
          <dd>
            <Link href="/account/details" className="account-link">
              {account.isPublic ? "Your profile is public" : "Your profile is private"}
            </Link>
          </dd>
          <dt>App</dt>
          <dd>
            <Link href="/download" className="account-link">
              Install AQSH on this device
            </Link>
          </dd>
        </dl>
      </section>

      <section className="account-section" aria-labelledby="session-h">
        <h2 id="session-h" className="account-section-title">
          Session
        </h2>
        <p className="account-intro">
          Signed in as <span data-email="">{account.email}</span>
        </p>
        <SignOutForms />
      </section>
    </>
  );
}

export default function SettingsPage() {
  return (
    <AccountShell title="Settings" wide className="account-cards">
      <Suspense fallback={<FormSkeleton fields={4} />}>
        <Settings />
      </Suspense>
    </AccountShell>
  );
}
