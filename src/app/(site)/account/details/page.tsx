import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { AccountShell, FormSkeleton, Notice } from "@/components/account/AccountShell";
import { ProfileForm } from "@/components/account/AccountForms";
import { AvatarForm, DeleteAccountForm } from "@/components/account/ProfileForms";
import { ProfileVisibility } from "@/components/profile/ProfileControls";
import { requireAccount } from "@/server/accounts";

export const metadata: Metadata = { title: "Account", robots: { index: false } };

const date = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }) : "—";

/** Everything about the account itself: picture, name, who can see it, sign-in details. */
async function Details({ searchParams }: { searchParams: PageProps<"/account/details">["searchParams"] }) {
  const [{ account }, { notice }] = await Promise.all([requireAccount("/account/details"), searchParams]);
  return (
    <>
      {notice === "username-taken" && !account.username && <Notice tone="error">Your account is ready, but someone just took that username. Choose another one below.</Notice>}
      <section className="account-section" aria-labelledby="picture-h">
        <h2 id="picture-h" className="account-section-title">
          Picture
        </h2>
        <AvatarForm url={account.avatarUrl} name={account.displayName ?? account.username ?? account.email} />
      </section>

      <section className="account-section" aria-labelledby="profile-h">
        <h2 id="profile-h" className="account-section-title">
          Name and username
        </h2>
        <ProfileForm displayName={account.displayName} username={account.username} />
      </section>

      <section className="account-section" aria-labelledby="visibility-h">
        <h2 id="visibility-h" className="account-section-title">
          Who can see you
        </h2>
        <ProfileVisibility isPublic={account.isPublic} username={account.username} />
      </section>

      <section className="account-section" aria-labelledby="details-h">
        <h2 id="details-h" className="account-section-title">
          Sign-in details
        </h2>
        <dl className="account-dl">
          <dt>Email</dt>
          <dd>{account.email}</dd>
          <dt>Password</dt>
          <dd>
            <Link href="/account/password" className="account-link">
              Change password
            </Link>
          </dd>
          <dt>Member since</dt>
          <dd>{date(account.createdAt)}</dd>
          <dt>Last sign-in</dt>
          <dd>{date(account.lastSignInAt)}</dd>
        </dl>
      </section>

      <section className="account-section" data-full="" aria-labelledby="delete-h">
        <h2 id="delete-h" className="account-section-title">
          Delete account
        </h2>
        <DeleteAccountForm />
      </section>
    </>
  );
}

export default function DetailsPage({ searchParams }: PageProps<"/account/details">) {
  return (
    <AccountShell title="Account" intro="Your picture, name, and how you sign in." wide className="account-cards">
      <Suspense fallback={<FormSkeleton fields={4} />}>
        <Details searchParams={searchParams} />
      </Suspense>
    </AccountShell>
  );
}
